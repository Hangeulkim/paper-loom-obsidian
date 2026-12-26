import * as fs from 'node:fs/promises';
import {constants,createReadStream} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {join,dirname} from 'node:path';
import {gitCommand} from './git-command';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readLibraryBackup,segments,type LibraryBackup} from './sync-restore';

export interface Receiver {
    vault:string;
    includeSettings?:boolean;
    folder:string;
    // Recheck in-memory edits both before publishing and before installation.
    guard:(paths:string[])=>void;
    persist:(backup:LibraryBackup)=>Promise<void>;
}
type Tree=Map<string,string>;
const marker='.paper-loom-sync.json';
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const conflict=(key:string)=>new Error('동기화 충돌 · 로컬 파일이 변경되었습니다 · '+key);
async function info(path:string){
    try{return await fs.lstat(path);}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
}
async function oid(path:string){
    const stat=await info(path);
    if(!stat)return;
    if(!stat.isFile()||!same(await fs.realpath(path),path))throw conflict(path);
    const hash=createHash('sha1').update('blob '+stat.size+'\0');
    for await(const data of createReadStream(path))hash.update(data);
    return hash.digest('hex');
}
async function checkParents(root:string,parts:string[],create=false){
    let path=root;
    for(const part of parts.slice(0,-1)){
        path=join(path,part);
        const stat=await info(path);
        if(!stat){
            if(!create)return;
            await fs.mkdir(path);
        }else if(!stat.isDirectory())throw conflict(path);
        if(!same(await fs.realpath(path),path))throw conflict(path);
    }
}
function validateReferences(value:unknown,folder:string){
    if(!value||typeof value!=='object')return;
    for(const [key,item] of Object.entries(value)){
        if(['__proto__','constructor','prototype','browserDownloadsPending'].includes(key))throw conflict(key);
        if(typeof item==='string'&&item&&/(path|folder|dir)$/i.test(key)){
            if(!item.startsWith(folder+'/'))throw conflict(key);
            segments(item);
        }else if(Array.isArray(item)&&/paths$/i.test(key)){
            for(const path of item)validateReferences({path},folder);
        }else validateReferences(item,folder);
    }
}

// Materialize only the incoming blobs. Unchanged PDFs are read from the local
// snapshot, never checked out on top of the user's vault.
export async function prepareReceive(dir:string,temp:string,local:Tree,next:Tree,receiver:Receiver,signal:AbortSignal){
    const keys=[...new Set([...local.keys(),...next.keys()])].filter(key=>
        key!==marker&&key!=='index/settings.json'&&local.get(key)!==next.get(key));
    if(!keys.length)return;
    dir=await fs.realpath(dir);
    const stage=await fs.mkdtemp(join(await fs.realpath(temp),'incoming-'));
    const paths=keys.filter(k=>k.startsWith('files/')).map(k=>k.slice(6));
    const folder=receiver.folder;
    const root=await fs.realpath(receiver.vault);
    const full=paths.map(path=>folder+'/'+path);
    const guard=()=>{signal.throwIfAborted();receiver.guard(full);};
    guard();
    const seen=new Set<string>();
    for(const key of next.keys()){
        if(key===marker)continue;
        segments(key);
        const normalized=key.normalize('NFC').toLowerCase();
        if(seen.has(normalized))throw conflict(key);
        seen.add(normalized);
    }
    for(const key of keys)segments(key);
    segments(folder);
    const changed=new Set([...keys,marker,'index/settings.json']);
    for(const key of changed){
        const id=next.get(key);
        if(!id)continue;
        const path=join(stage,key);
        const {stdout}=await promisify(execFile)(await gitCommand(),['-C',dir,'cat-file','blob',id],
            {encoding:'buffer',signal,windowsHide:true,timeout:120000,maxBuffer:128*1024*1024});
        await fs.mkdir(dirname(path),{recursive:true});
        await fs.writeFile(path,stdout,{flag:'wx'});
    }
    const manifest=JSON.parse(await fs.readFile(join(stage,marker),'utf8'));
    if(!manifest.files||Object.keys(manifest.files).length!==next.size-1||
        Object.keys(manifest.files).some(key=>key===marker||!next.has(key)))throw conflict(marker);
    const backup=await readLibraryBackup(stage,signal,key=>join(changed.has(key)?stage:dir,key));
    if(backup.folder!==folder)throw conflict('저장 폴더');
    validateReferences([backup.papers,backup.chats,backup.relations],folder);
    const changes=paths.map(path=>{
        const parts=segments(folder+'/'+path),key='files/'+path;
        return {key,parts,dest:join(root,...parts),src:join(stage,key),before:local.get(key),after:next.get(key)};
    });
    for(const item of changes){
        await checkParents(root,item.parts);
        if(await oid(item.dest)!==item.before)throw conflict(item.key);
    }
    guard();
    return async()=>{
        guard();
        const recovery=join(dirname(dir),'recovery',Date.now()+'-'+randomUUID());
        const installed:{dest:string;old?:string;written?:string}[]=[];
        try{
            if(changes.length)await fs.mkdir(recovery,{recursive:true});
            for(const item of changes){
                guard();
                await checkParents(root,item.parts,true);
                if(await oid(item.dest)!==item.before)throw conflict(item.key);
                const step:typeof installed[number]={dest:item.dest};
                installed.push(step);
                if(item.before){
                    const old=join(recovery,...item.parts);
                    await fs.mkdir(dirname(old),{recursive:true});
                    await fs.rename(item.dest,old);
                    step.old=old;
                    if(await oid(old)!==item.before)throw conflict(item.key);
                }
                if(item.after){
                    const tmp=join(dirname(item.dest),'.paper-loom-'+randomUUID());
                    try{
                        await fs.copyFile(item.src,tmp,constants.COPYFILE_EXCL);
                        await fs.link(tmp,item.dest);
                        step.written=item.after;
                    }finally{await fs.rm(tmp,{force:true});}
                }
            }
            guard();
            if(keys.some(k=>k.startsWith('index/')))await receiver.persist(backup);
            return keys.length;
        }catch(error){
            let incomplete=false;
            for(const step of installed.reverse()){
                try{
                    if(step.written){
                        if(await oid(step.dest)!==step.written)throw conflict(step.dest);
                        await fs.unlink(step.dest);
                    }
                    if(step.old)await fs.copyFile(step.old,step.dest,constants.COPYFILE_EXCL);
                }catch{incomplete=true;}
            }
            if(incomplete)throw Error('동기화 복구 사본을 확인하세요 · '+recovery);
            throw error;
        }
    };
}
