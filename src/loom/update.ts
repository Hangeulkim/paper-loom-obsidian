import {createHash,randomUUID} from 'node:crypto';
import * as fs from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {Script} from 'node:vm';
import {unzipSync} from 'fflate';
import {http} from './network';

const repository='Hangeulkim/paper-loom-obsidian';
const latest='https://api.github.com/repos/'+repository+'/releases/latest';
const maxZip=24*1024*1024;
const required=['main.js','styles.css','LICENSE','THIRD_PARTY_LICENSES.md','resources/paper-download-main.cjs','manifest.json'];
const invalid='Paper Loom 업데이트 파일을 검증할 수 없습니다.';
const digest=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');
const versionPattern=/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
function version(value:unknown):string{
    if(typeof value!=='string'||!versionPattern.test(value))throw Error(invalid);
    return value;
}
function newer(a:string,b:string){
    const right=version(b).split('.').map(Number);
    for(const [i,n] of version(a).split('.').map(Number).entries())if(n!==right[i])return n>right[i];
    return false;
}
function allowed(key:string){
    return required.includes(key)||/^resources\/(cmaps|iccs|standard_fonts|wasm)\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,119}$/.test(key)
        &&!/[.]$/.test(key)&&!/^resources\/[^/]+\/(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(key);
}
function unpack(zip:Buffer,release:string){
    const seen=new Set<string>();
    let total=0;
    const files=unzipSync(zip,{filter:entry=>{
        const key=entry.name.slice('paper-loom/'.length);
        total+=entry.originalSize;
        if(!entry.name.startsWith('paper-loom/')||!allowed(key)||seen.has(key.toLowerCase())||
            !entry.originalSize||entry.originalSize>24*1024*1024||total>64*1024*1024||seen.size>=1200)throw Error(invalid);
        seen.add(key.toLowerCase());
        return true;
    }});
    const result=new Map(Object.entries(files).map(([key,data])=>[key.slice('paper-loom/'.length),Buffer.from(data)]));
    if(required.some(key=>!result.get(key)?.length)||[...result.values()].reduce((sum,b)=>sum+b.length,0)!==total)throw Error(invalid);
    for(const folder of ['cmaps','iccs','standard_fonts','wasm'])
        if(![...result.keys()].some(key=>key.startsWith('resources/'+folder+'/')))throw Error(invalid);
    const meta=JSON.parse(result.get('manifest.json')!.toString());
    if(meta.id!=='paper-loom'||meta.version!==release||meta.isDesktopOnly!==true)throw Error(invalid);
    // Compile for syntax validation only. No downloaded code runs during installation.
    for(const name of ['main.js','resources/paper-download-main.cjs'])
        new Script('(function(exports,require,module,__filename,__dirname){\n'+result.get(name)!.toString()+'\n})');
    return {files:result,minimum:version(meta.minAppVersion)};
}

async function stat(file:string){
    try{return await fs.lstat(file);}
    catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
}
async function check(root:string,key:string){
    if(!allowed(key))throw Error(invalid);
    const parts=key.split('/');
    let dir=root;
    for(const part of parts.slice(0,-1)){
        dir=join(dir,part);
        const s=await stat(dir);
        if(s&&!s.isDirectory())throw Error(invalid);
        if(!s)await fs.mkdir(dir);
    }
    const target=join(root,key),s=await stat(target);
    if(s&&!s.isFile())throw Error(invalid);
    return s?digest(await fs.readFile(target)):null;
}
interface Entry{key:string;before:string|null;after:string}
interface Journal{backup:string;entries:Entry[]}
const workName='.paper-loom-updates';
const journalName='pending.json';
async function workDir(root:string){
    const path=join(root,workName);
    const s=await stat(path);
    if(s&&!s.isDirectory())throw Error(invalid);
    if(!s)await fs.mkdir(path);
    return path;
}
async function rollback(root:string,work:string,journal:Journal){
    if(!/^previous-[0-9.]+-[a-f0-9-]{36}$/.test(journal.backup)||!Array.isArray(journal.entries))throw Error(invalid);
    const backup=join(work,journal.backup);
    if(!(await stat(backup))?.isDirectory())throw Error(invalid);
    for(const {key,before,after} of [...journal.entries].reverse()){
        const current=await check(root,key);
        if(current===before)continue;
        if(current!==after)throw Error('설치 중 파일이 변경되어 복구를 보류했습니다 · '+key);
        if(before===null){await fs.unlink(join(root,key));continue;}
        if(await check(backup,key)!==before)throw Error(invalid);
        const tmp=join(work,randomUUID());
        await fs.copyFile(join(backup,key),tmp);
        await fs.rename(tmp,join(root,key));
    }
    await fs.unlink(join(work,journalName));
}
export async function recoverUpdate(root:string){
    const work=join(root,workName);
    if(!(await stat(work))?.isDirectory())return false;
    const path=join(work,journalName);
    if(!(await stat(path))?.isFile())return false;
    await rollback(root,work,JSON.parse(await fs.readFile(path,'utf8')));
    return true;
}

async function install(root:string,current:string,files:Map<string,Buffer>,signal:AbortSignal){
    const work=await workDir(root);
    const journal:Journal={backup:'previous-'+version(current)+'-'+randomUUID(),entries:[]};
    const backup=join(work,journal.backup);
    const stage=await fs.mkdtemp(join(work,'stage-'));
    const pending=join(work,journalName);
    let started=false;
    const committed:Entry[]=[];
    try{
        if(await stat(pending))throw Error('이전 설치 복구가 필요합니다. Obsidian을 다시 시작하세요.');
        await fs.mkdir(backup);
        // Keep the loaded entry point and manifest intact until all resources are ready.
        const order=[...files.keys()].filter(k=>k!=='main.js'&&k!=='manifest.json').concat('main.js','manifest.json');
        for(const key of order){
            signal.throwIfAborted();
            const data=files.get(key)!,before=await check(root,key),after=digest(data);
            if(before!==null){
                await fs.mkdir(dirname(join(backup,key)),{recursive:true});
                await fs.copyFile(join(root,key),join(backup,key));
                if(digest(await fs.readFile(join(backup,key)))!==before)throw Error(invalid);
            }
            if(before===after)continue;
            await fs.mkdir(dirname(join(stage,key)),{recursive:true});
            await fs.writeFile(join(stage,key),data,{flag:'wx'});
            journal.entries.push({key,before,after});
        }
        const disk=JSON.parse(await fs.readFile(join(root,'manifest.json'),'utf8'));
        if(disk.id!=='paper-loom'||disk.version!==current)throw Error('설치된 버전이 변경되었습니다. Obsidian을 다시 시작하세요.');
        const record=join(stage,journalName);
        await fs.writeFile(record,JSON.stringify(journal));
        await fs.link(record,pending);
        started=true;
        for(const entry of journal.entries){
            const {key,before,after}=entry;
            signal.throwIfAborted();
            if(await check(root,key)!==before)throw Error('설치 중 파일이 변경되었습니다 · '+key);
            await fs.rename(join(stage,key),join(root,key));
            committed.push(entry);
            if(await check(root,key)!==after)throw Error(invalid);
        }
        await fs.unlink(pending);
    }catch(error){
        if(started)await rollback(root,work,{...journal,entries:committed});
        else await fs.rm(backup,{recursive:true,force:true});
        throw error;
    }finally{await fs.rm(stage,{recursive:true,force:true});}
}

export async function updatePlugin(root:string,current:string,compatible:(min:string)=>boolean,signal:AbortSignal,get=http){
    if(!(await fs.lstat(root)).isDirectory()||await check(root,'manifest.json')===null)throw Error(invalid);
    const disk=JSON.parse(await fs.readFile(join(root,'manifest.json'),'utf8'));
    if(disk.id!=='paper-loom')throw Error(invalid);
    if(version(disk.version)!==version(current))return {status:'restart',version:disk.version} as const;
    const info=await get(latest,signal,{limit:1024*1024,timeoutMs:20000});
    if(info.status!==200||info.finalUrl!==latest)throw Error('GitHub 릴리스 확인 실패 · '+info.status);
    const release=JSON.parse(info.bytes.toString());
    if(release.draft!==false||release.prerelease!==false)throw Error('정식 릴리스만 설치할 수 있습니다.');
    const tag=version(release.tag_name);
    if(!newer(tag,current))return {status:'latest',version:current} as const;
    const name='paper-loom-'+tag+'.zip';
    const url='https://github.com/'+repository+'/releases/download/'+tag+'/'+name;
    const asset=release.assets?.find((a:{name:string})=>a.name===name);
    if(!asset||asset.browser_download_url!==url||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>maxZip||
        !/^sha256:[0-9a-f]{64}$/.test(asset.digest))throw Error(invalid);
    const zip=await get(url,signal,{limit:asset.size,timeoutMs:90000});
    const target=new URL(zip.finalUrl||url);
    if(zip.status!==200||!['https://github.com','https://release-assets.githubusercontent.com','https://objects.githubusercontent.com'].includes(target.origin)||
        asset.size!==zip.bytes.length||asset.digest!=='sha256:'+digest(zip.bytes))throw Error(invalid);
    signal.throwIfAborted();
    const {minimum,files}=unpack(zip.bytes,tag);
    if(!compatible(minimum))return {status:'incompatible',version:tag,minimum} as const;
    await install(root,current,files,signal);
    return {status:'installed',version:tag} as const;
}
