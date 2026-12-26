import type {Receiver} from './receive';
import {publish} from './publish';
import * as fs from 'node:fs/promises';
import {join,dirname,relative,isAbsolute,resolve,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {gitCommand} from './git-command';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {HttpError} from './network';
import {request as httpsRequest} from 'node:https';
function apiRequest(url:string,signal:AbortSignal,options:{headers:Record<string,string>;method:string;body?:string}):Promise<{status:number;bytes:Buffer}>{
 return new Promise((resolve,reject)=>{
  const req=httpsRequest(url,{headers:{...options.headers,'User-Agent':'Paper-Loom'},method:options.method,signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])},response=>{
   const chunks:Buffer[]=[];let size=0;
   response.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>4*1024*1024)req.destroy(new Error('Git 서버 응답이 너무 큽니다.'));else chunks.push(chunk);});
   response.on('end',()=>resolve({status:response.statusCode||0,bytes:Buffer.concat(chunks)}));
   response.on('error',reject);
  });
  req.on('error',reject);req.end(options.body);
 });
}

export interface SyncOptions {mode:'github'|'gitlab'|'folder'; target:string; host:string; seconds:number; enabled:boolean; createIfMissing:boolean; visibility:'private'|'public';includeSettings?:boolean; githubCliOwner?:string;windowsGit?:boolean;twoWay?:boolean}
export const syncDefaults:SyncOptions={mode:'folder',target:'',host:'https://gitlab.com',seconds:5,enabled:false,createIfMissing:false,visibility:'private'};
export const obsidianPreferenceFiles=new Set([
 'app.json','appearance.json','hotkeys.json','core-plugins.json','community-plugins.json','graph.json','types.json',
]);

export async function readObsidianPreferences(configDir:string,signal:AbortSignal) {
 const settings:Record<string,unknown>={};
 for(const name of obsidianPreferenceFiles){
  signal.throwIfAborted();
  const path=join(configDir,name);
  const stat=await fs.lstat(path).catch(error=>{
   if(error.code==='ENOENT')return undefined;
   throw error;
  });
  if(stat?.isFile())settings[name]=JSON.parse(await fs.readFile(path,{encoding:'utf8',signal}));
 }
 return settings;
}
const exec=promisify(execFile);
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const inside=(base:string,path:string)=>{const r=relative(base,path);return !r||(!r.startsWith('..')&&!isAbsolute(r));};
const message='전용 동기화 폴더가 다른 자료와 겹칩니다. 다른 위치를 선택하세요.';
async function exists(path:string){try{await fs.lstat(path);return true;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}}
async function atomic(path:string,write:(tmp:string)=>Promise<unknown>){
 await fs.mkdir(dirname(path),{recursive:true});const tmp=path+'.'+randomUUID()+'.tmp';
 try{await write(tmp);await fs.rename(tmp,path);}finally{await fs.rm(tmp,{force:true});}
}
export function useCli(o:SyncOptions){
 return o.mode==='github' && o.visibility==='private' && !o.createIfMissing && !!o.githubCliOwner && /^[a-z0-9-]+$/i.test(o.githubCliOwner);
}
export async function resolveSyncRemote(o:SyncOptions,token:string,signal:AbortSignal,request=apiRequest){
 if(!token && useCli(o)){
  if(!/^[a-z0-9_-][a-z0-9_.-]*$/i.test(o.target))throw new Error('저장소 이름을 확인하세요.');
  const name=o.githubCliOwner+'/'+o.target;
  if(process.platform==='win32'&&o.windowsGit){
   const git=await gitCommand();
   const auth=exec(git,['-c','credential.interactive=false','credential','fill'],{
    env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'},windowsHide:true,timeout:20000,signal
   });
   auth.child.stdin?.on('error',()=>{});
   auth.child.stdin?.end('protocol=https\nhost=github.com\n\n');
   const response=await auth.catch(()=>{throw Error('Windows Git에서 GitHub 로그인을 확인하세요.');});
   const password=response.stdout.match(/^password=(.+)$/m)?.[1]?.trim();
   if(!password)throw Error('GitHub 로그인 정보를 확인할 수 없습니다.');
   const check=await request('https://api.github.com/repos/'+name,signal,{method:'GET',headers:{Authorization:'Bearer '+password}});
   if(check.status!==200)throw Error('GitHub 비공개 저장소 접근 실패 · '+check.status);
   const repo=JSON.parse(check.bytes.toString());
   if(repo.full_name!==name||repo.private!==true||!repo.permissions?.push)throw Error('비공개 저장소와 쓰기 권한을 확인하세요.');
   return {url:'https://github.com/'+name+'.git',login:o.githubCliOwner!};
  }
  const result=await exec('gh',['api','--hostname','github.com','repos/'+name],{signal,timeout:30000,windowsHide:true});
  const repo=JSON.parse(result.stdout);
  if(repo.full_name!==name||repo.private!==true||!repo.permissions?.push)throw new Error('비공개 저장소와 쓰기 권한을 확인하세요.');
  return {url:'https://github.com/'+name+'.git',login:o.githubCliOwner!};
 }
 if(!token.trim())throw new Error('동기화용 접근 토큰을 등록하세요.');
 const github=o.mode==='github',name=o.target.trim();
 if(!/^[\w.-]+$/.test(name)||name==='.'||name==='..')throw new Error('개인 계정에 만들 저장소 이름을 입력하세요.');
 const host=github?'https://github.com':new URL(o.host).origin;
 if(!host.startsWith('https://'))throw new Error('GitLab HTTPS 주소를 입력하세요.');
 const api=github?'https://api.github.com':host+'/api/v4';
 const headers:Record<string,string>=github?{Authorization:'Bearer '+token}:{'PRIVATE-TOKEN':token};
 async function call(path:string,body?:object){
  const r=await request(api+path,signal,{headers:{...headers,'Content-Type':'application/json'} as Record<string,string>,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
  if(r.status<200||r.status>=300)throw new HttpError(r.status);return JSON.parse(r.bytes.toString());
 }
 const user=await call('/user'),owner=github?user.login:user.username;
 if(typeof owner!=='string'||!owner.trim())throw new Error('Git 계정을 확인할 수 없습니다.');
 const path=github?'/repos/'+encodeURIComponent(owner)+'/'+name:'/projects/'+encodeURIComponent(owner+'/'+name);
 let repo;
 try{repo=await call(path);}catch(e){if(!(e instanceof HttpError)||e.status!==404)throw e;
  if(!o.createIfMissing)throw new Error(`${owner}/${name} 저장소가 없거나 토큰으로 접근할 수 없습니다. Git 계정·저장소 이름·토큰 권한 또는 신규 생성 옵션을 확인하세요.`);
  try{repo=await call(github?'/user/repos':'/projects',github?{name,private:o.visibility==='private'}:{name,path:name,visibility:o.visibility});}
  catch(createError){
   if(github&&createError instanceof HttpError&&createError.status===403){
    throw new Error(`${owner} 계정에서 저장소를 생성할 수 없습니다. GitHub 토큰의 저장소 생성 권한을 확인하세요.`);
   }
   if(!(createError instanceof HttpError)||![400,409,422].includes(createError.status))throw createError;
   repo=await call(path);
  }
 }
 if(github?repo.private!==(o.visibility==='private'):repo.visibility!==o.visibility)throw new Error('기존 저장소 공개 범위가 선택한 값과 다릅니다. 저장소 설정을 확인하세요.');
 const url=new URL(github?repo.clone_url:repo.http_url_to_repo);
 if(url.origin!==host||url.username||url.password)throw new Error('저장소 주소가 설정한 호스트와 일치하지 않습니다.');
 return {url:url.href,login:github?owner:'oauth2'};
}
type Entry={stamp:string};
export async function syncSnapshot(source:string,dest:string,library:string,state:Record<string,unknown>,signal:AbortSignal){
 const src=await fs.realpath(source);
 const parent=await fs.realpath(dirname(dest));dest=join(parent,relative(dirname(dest),dest));
 if(inside(src,dest)||inside(dest,src))throw new Error(message);
 await fs.mkdir(dest,{recursive:true});if(await fs.realpath(dest)!==dest)throw new Error(message);
 const marker=join(dest,'.paper-loom-sync.json');
 let previous:Record<string,Entry>={};
 if(await exists(marker)){
  if(!(await fs.lstat(marker)).isFile())throw new Error(message);
  const data=JSON.parse(await fs.readFile(marker,'utf8'));if(data.library!==library||data.version!==1)throw new Error(message);previous=data.files;
 }else {
  if((await fs.readdir(dest)).length)throw new Error(message);
  await fs.writeFile(marker,JSON.stringify({version:1,library,files:{}}),{flag:'wx'});
 }
 const next:Record<string,Entry>={};let changed=0;
 async function put(key:string,stamp:string,write:(tmp:string)=>Promise<unknown>){
  signal.throwIfAborted();next[key]={stamp};if(previous[key]?.stamp===stamp)return;
  const out=join(dest,key);await fs.mkdir(dirname(out),{recursive:true});if(await fs.realpath(dirname(out))!==dirname(out))throw new Error(message);
  await atomic(out,write);changed++;
 }
 async function walk(dir:string){
  for(const e of await fs.readdir(dir,{withFileTypes:true})){
   signal.throwIfAborted();if(e.name.startsWith('.')||e.isSymbolicLink())continue;
   const path=join(dir,e.name);
   if(e.isDirectory())await walk(path);else if(e.isFile()){const stat=await fs.stat(path);
    await put('files/'+relative(src,path).split(sep).join('/'),stat.size+':'+stat.mtimeMs,tmp=>fs.copyFile(path,tmp));}
  }
 }
 async function jsonFile(key:string,value:unknown){const text=JSON.stringify(value);await put(key,digest(text),tmp=>fs.writeFile(tmp,text));}
 await walk(src);
 const {papers,chats,settings,...metadata}=state;
 for(const [name,items] of [['papers',papers],['chats',chats]] as const){
  if(Array.isArray(items))for(const item of items)await jsonFile('index/'+name+'/'+digest(item.id)+'.json',item);
 }
 await jsonFile('index/library.json',metadata);
 if(settings)await jsonFile('index/settings.json',settings);
 else if(previous['index/settings.json'])next['index/settings.json']=previous['index/settings.json'];
 for(const key of Object.keys(previous))if(!next[key]){
  signal.throwIfAborted();const path=resolve(dest,key);
  if(!inside(dest,path)||!(/^(files|index)\//.test(key)))throw new Error(message);
  if(await exists(path)){if(await fs.realpath(dirname(path))!==dirname(path))throw new Error(message);await fs.unlink(path);}changed++;
 }
 if(changed||!(await exists(marker)))await atomic(marker,tmp=>fs.writeFile(tmp,JSON.stringify({version:1,library,files:next})));
 return changed;
}
function snapshotGit(dir:string,url:string,login:string,token:string,signal:AbortSignal,timeout=180000){
 const auth='Basic '+Buffer.from(login+':'+token).toString('base64');
 const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_COUNT:'2',GIT_CONFIG_KEY_0:'http.'+url+'.extraHeader',GIT_CONFIG_VALUE_0:'Authorization: '+auth,GIT_CONFIG_KEY_1:'http.followRedirects',GIT_CONFIG_VALUE_1:'false'};
 const environment=token?env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'};
 return async (...args:string[])=>exec(await gitCommand(),['-C',dir,'-c','core.longpaths=true','-c','core.autocrlf=false','-c','http.followRedirects=false',...args],{env:environment,signal,timeout,maxBuffer:32*1024*1024,windowsHide:true});
}
export async function remoteChanged(dir:string,url:string,login:string,token:string,signal:AbortSignal){
 const git=snapshotGit(dir,url,login,token,signal,30000);
 const tip=(await git('ls-remote','--heads',url,'refs/heads/paper-loom')).stdout.split(/\s/)[0];
 return !tip||tip!==(await git('rev-parse','--verify','refs/paper-loom/local-base')).stdout.trim();
}
export async function pushSnapshot(dir:string,url:string,login:string,token:string,signal:AbortSignal,receiver?:Receiver){
 const git=snapshotGit(dir,url,login,token,signal);
 await git('init','-q');return publish(dir,url,git,signal,receiver);
}
export async function fetchSnapshot(dir:string,url:string,login:string,token:string,signal:AbortSignal){
 const git=snapshotGit(dir,url,login,token,signal,900000);
 await git('init','-q','--template=');
 await git('fetch','--depth=1','--no-tags','--',url,'refs/heads/paper-loom');
 await git('-c','core.autocrlf=false','-c','core.hooksPath='+join(dir,'.git','disabled-hooks'),
  'checkout','--quiet','--detach','FETCH_HEAD');
}
