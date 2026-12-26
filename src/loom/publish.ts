import {prepareReceive,type Receiver} from './receive';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import * as fs from 'node:fs/promises';
import {gitCommand} from './git-command';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

type Git=(...args:string[])=>Promise<{stdout:string}>;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const object=(x:any)=>x!==null&&typeof x==='object'&&!Array.isArray(x);
function conflict(key:string):never{throw Error('동기화 충돌 · '+key+' · 로컬과 원격을 모두 보존했습니다.');}
export function combine(base:any,remote:any,local:any,key:string):any{
 if(equal(local,base)||equal(local,remote))return remote;
 if(equal(remote,base))return local;
 if([base,remote,local].every(object)){
  const out=Object.create(null);
  for(const name of new Set([...Object.keys(remote),...Object.keys(local),...Object.keys(base)]))
   out[name]=combine(base[name],remote[name],local[name],key+'/'+name);
  return out;
 }
 if([base,remote,local].every(Array.isArray)){
  if(/\/(paperOrder|chatOrder)$/.test(key)){
   const keep=(a:string[])=>a.filter(x=>base.includes(x)&&local.includes(x)&&remote.includes(x));
   const b=keep(base),r=keep(remote),l=keep(local);
   if(!equal(b,r)&&!equal(b,l)&&!equal(r,l))conflict(key);
   const first=equal(b,r)&&!equal(b,l)?local:remote;
   return [...new Set([...first,...remote,...local])].filter(x=>!base.includes(x)||(remote.includes(x)&&local.includes(x)));
  }
  if(/\/(relations|quickPrompts)$/.test(key)){
   const map=(a:any[])=>{
    const entries=a.map(x=>[x.id||JSON.stringify([x.from,x.to,x.kind]),x]);
    const value=Object.fromEntries(entries);
    if(Object.keys(value).length!==a.length)conflict(key);
    return value;
   };
   return Object.values(combine(map(base),map(remote),map(local),key+'/items')).filter(Boolean);
  }
  if(base.every((v:any,i:number)=>equal(v,remote[i])&&equal(v,local[i]))){
   const tail=local.slice(base.length),other=remote.slice(base.length);
   if(key.endsWith('/turns')||key.endsWith('/messages'))conflict(key);
   if([...other,...tail].every(x=>typeof x==='string'))return [...new Set([...remote,...tail])];
  }
 }
 return conflict(key);
}
type Tree=Map<string,string>;
const marker='.paper-loom-sync.json';
const library='index/library.json';
async function tree(git:Git,ref:string):Promise<Tree>{
 const entries=(await git('ls-tree','-rz',ref)).stdout.split('\0').filter(Boolean);
 const result:Tree=new Map();
 for(const entry of entries){
  const [mode,type,id]=entry.split('\t')[0].split(' '),key=entry.slice(entry.indexOf('\t')+1);
  if(!/^(index|files)\//.test(key)&&key!==marker)continue;
  if(mode!=='100644'||type!=='blob'||/[\r\n\t]/.test(key))conflict(key);
  result.set(key,id);
 }
 return result;
}
export async function publish(dir:string,url:string,git:Git,signal:AbortSignal,receiver?:Receiver){
 const ref='refs/paper-loom/local-base',branch='refs/heads/paper-loom';
 const rev=async(name:string)=>(await git('rev-parse','--verify',name)).stdout.trim();
 const has=async(name:string)=>{try{return await rev(name);}catch(e){if((e as any).code!==128)throw e;return '';}};
 const before=await has('HEAD');
 let base=await has(ref);
 if(!base&&before){base=before;await git('update-ref',ref,base);}
 await git('add','-A','--','index',marker);
 try{await fs.stat(join(dir,'files'));await git('add','-A','--','files');}catch(e){if((e as any).code!=='ENOENT')throw e;}
 const author=['-c','user.name=Paper Loom','-c','user.email=paper-loom@localhost'];
 if((await git('diff','--cached','--name-only')).stdout.trim())await git(...author,'commit','-qm','Sync Paper Loom changes');
 const local=await rev('HEAD');
 if(!(await git('ls-remote','--heads',url,branch)).stdout.trim()){
  if(base)conflict('원격 브랜치 삭제');
  await git('push',url,'HEAD:'+branch);await git('update-ref',ref,local);return;
 }
 if(!base)conflict('공통 백업 기록 없음');
 const temp=await fs.mkdtemp(join(dir,'.git','merge-'));
 const run=promisify(execFile);
 const index=async(...args:string[])=>(await run(await gitCommand(),['-C',dir,...args],{env:{...process.env,GIT_INDEX_FILE:join(temp,'index')},signal,windowsHide:true})).stdout.trim();
 const read=async(id:string)=>(await git('cat-file','blob',id)).stdout;
 const blob=async(text:string)=>{
  const path=join(temp,'value');await fs.writeFile(path,text);
  return (await git('hash-object','-w','--no-filters',path)).stdout.trim();
 };
 try{
  const [bt,lt]=await Promise.all([tree(git,base),tree(git,local)]);
  for(let attempt=0;attempt<3;attempt++){
   await git('fetch','--no-tags','--',url,branch);
   const remote=await rev('FETCH_HEAD'),rt=await tree(git,remote);
   if(!rt.has(marker)||!bt.has(marker))conflict(marker);
   if(receiver){
    try{await git('merge-base',base,remote);}
    catch(error){if((error as any).code===1)conflict('공통 백업 기록 없음');throw error;}
   }
   const manifest=JSON.parse(await read(rt.get(marker)!)),lm=JSON.parse(await read(lt.get(marker)!));
   if(manifest.version!==1||!manifest.files)conflict(marker);
   const files=manifest.files;
   await index('read-tree',remote);
   for(const key of new Set([...bt.keys(),...lt.keys()])){
    const b=bt.get(key),r=rt.get(key),l=lt.get(key);
    if(key===marker||l===b||l===r)continue;
    if(receiver&&!receiver.includeSettings&&key==='index/settings.json')continue;
    let id=l,stamp=lm.files[key]?.stamp;
    if(r!==b){
     if(!r||!b||!l)conflict(key);
     if(!/\.(json|md|txt|canvas)$/i.test(key))conflict(key);
     const texts=await Promise.all([b,r,l].map(read));
     if(texts.some(t=>t.includes('\uFFFD')||t.includes('\0')))conflict(key);
     let merged:string;
     if(key.endsWith('.json')||key.endsWith('.canvas')){
      const [a,c,d]=texts.map(x=>JSON.parse(x));merged=JSON.stringify(combine(a,c,d,key));
     }else{
      const paths=['base','remote','local'].map(x=>join(temp,x));
      await Promise.all(paths.map((p,i)=>fs.writeFile(p,texts[i])));
      try{merged=(await git('merge-file','-p',paths[1],paths[0],paths[2])).stdout;}catch{conflict(key);}
     }
     id=await blob(merged);
     stamp=key.startsWith('index/')?sha(merged):Buffer.byteLength(merged)+':'+Date.now();
    }
    if(!id){await index('update-index','--force-remove','--',key);delete files[key];}
    else{
     if(!stamp)conflict(key);
     await index('update-index','--add','--cacheinfo','100644',id,key);
     files[key]={stamp};
    }
   }
   const meta=JSON.parse(await read(await index('rev-parse',':'+library)));
   for(const [kind,order] of [['papers',meta.paperOrder],['chats',meta.chatOrder]] as const){
    if(order&&(new Set(order).size!==order.length||order.length!==Object.keys(files).filter(k=>k.startsWith('index/'+kind+'/')).length||order.some((x:string)=>!files['index/'+kind+'/'+sha(x)+'.json'])))conflict(library);
   }
   await index('update-index','--add','--cacheinfo','100644',await blob(JSON.stringify(manifest)),marker);
   const result=await index('write-tree');
   const apply=receiver?await prepareReceive(dir,temp,lt,await tree(git,result),receiver,signal):undefined;
   let tip=remote;
   if(result!==await rev(remote+'^{tree}')){
    const next=(await git(...author,'commit-tree',result,'-p',remote,'-m','Sync Paper Loom changes')).stdout.trim();
    try{await git('push',url,next+':'+branch);tip=next;}
    catch(error){if(attempt<2&&/rejected|fetch first|non-fast-forward|cannot lock ref/i.test(String(error)))continue;throw error;}
   }
   const received=await apply?.();
   // A pull advances the common ancestor only after the vault write succeeds.
   await git('update-ref',ref,receiver?tip:local);
   return received||0;
  }
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
