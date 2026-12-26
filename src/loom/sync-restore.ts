import * as fs from 'node:fs/promises';
import {constants,createReadStream} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {dirname,join} from 'node:path';
import type {PaperChat} from './chat';
import type {Relation,ResearchPaper} from './domain';
import type {QuickPrompt} from './prompts';
import {obsidianPreferenceFiles} from './sync';

const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const badSnapshot='Paper Loom 백업의 파일 또는 색인 정보를 확인할 수 없습니다.';
const samePath=(a:string,b:string)=>process.platform==='win32'
    ?a.normalize('NFC').toLowerCase()===b.normalize('NFC').toLowerCase()
    :a.normalize('NFC')===b.normalize('NFC');
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

export function segments(path:string){
    const parts=path.split('/');
    if(parts.some(name=>!name||name.startsWith('.')||/[<>:"|?*\\\x00-\x1f]|[ .]$/.test(name)||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)))
        throw new Error('백업에 이 보관함에서 사용할 수 없는 경로가 있습니다.');
    return parts;
}

async function stat(path:string){
    try{return await fs.lstat(path);}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
}

interface RestoreFile {parts:string[];source:string;size:number}
export interface LibraryBackup {
    folder:string;
    papers:ResearchPaper[];
    chats:PaperChat[];
    relations:Relation[];
    quickPrompts?:QuickPrompt[];
    settings?:{paperLoom:Record<string,unknown>;obsidian:Record<string,unknown>};
    files:RestoreFile[];
}

export async function readLibraryBackup(directory:string,signal:AbortSignal,locate?:(key:string)=>string):Promise<LibraryBackup>{
    const base=await fs.realpath(directory);
    const checkedFile=async(path:string)=>{
        signal.throwIfAborted();
        const info=await stat(path);
        if(!info?.isFile()||!samePath(path,await fs.realpath(path)))throw new Error(badSnapshot);
        return info;
    };
    const marker=join(base,'.paper-loom-sync.json');
    await checkedFile(marker);
    const manifest:unknown=JSON.parse(await fs.readFile(marker,{encoding:'utf8',signal}));
    if(!object(manifest)||manifest.version!==1||!object(manifest.files))throw new Error(badSnapshot);
    const entries=manifest.files;
    const readIndex=async(path:string)=>{
        const file=locate?.(path)??join(base,...segments(path));
        await checkedFile(file);
        const bytes=await fs.readFile(file,{signal});
        const entry=entries[path];
        if(!object(entry)||entry.stamp!==hash(bytes))throw new Error(badSnapshot);
        const value:unknown=JSON.parse(bytes.toString('utf8'));
        if(!object(value))throw new Error(badSnapshot);
        return value;
    };
    const metadata=await readIndex('index/library.json');
    if(metadata.version!==1||typeof metadata.folder!=='string'||!Array.isArray(metadata.relations)||
        (metadata.quickPrompts!==undefined&&!Array.isArray(metadata.quickPrompts)))throw new Error(badSnapshot);
    segments(metadata.folder);
    const files:RestoreFile[]=[];
    const records={papers:new Map<string,ResearchPaper>(),chats:new Map<string,PaperChat>()};
    for(const [path,entry] of Object.entries(entries)){
        signal.throwIfAborted();
        if(path==='index/library.json'||path==='index/settings.json')continue;
        if(path.startsWith('files/')){
            const parts=segments(path.slice('files/'.length));
            const source=locate?.(path)??join(base,'files',...parts);
            const info=await checkedFile(source);
            if(!object(entry)||typeof entry.stamp!=='string'||Number(entry.stamp.split(':')[0])!==info.size)
                throw new Error(badSnapshot);
            files.push({parts,source,size:info.size});
            continue;
        }
        const type=/^index\/(papers|chats)\/[a-f0-9]{64}\.json$/.exec(path)?.[1];
        if(!type)throw new Error(badSnapshot);
        const value=await readIndex(path);
        if(typeof value.id!=='string'||!value.id||typeof value.title!=='string'||!path.endsWith('/'+hash(value.id)+'.json'))
            throw new Error(badSnapshot);
        if(type==='papers'){
            if(!Array.isArray(value.authors)||!Array.isArray(value.refs)||typeof value.url!=='string')throw new Error(badSnapshot);
            records.papers.set(value.id,value as unknown as ResearchPaper);
        }else{
            if(typeof value.paperId!=='string'||!Array.isArray(value.turns)||value.turns.some(turn=>!object(turn)||
                !['user','assistant'].includes(String(turn.role))||typeof turn.text!=='string'||typeof turn.at!=='string'))
                throw new Error(badSnapshot);
            records.chats.set(value.id,value as unknown as PaperChat);
        }
    }
    function ordered<T>(items:Map<string,T>,order:unknown):T[]{
        if(order===undefined)return [...items.values()];
        if(!Array.isArray(order)||new Set(order).size!==items.size||order.length!==items.size||
            order.some(key=>typeof key!=='string'||!items.has(key)))throw new Error(badSnapshot);
        return order.map(key=>items.get(key)!);
    }
    if([...records.chats.values()].some(chat=>!records.papers.has(chat.paperId)))throw new Error(badSnapshot);
    let settings:LibraryBackup['settings'];
    if(Object.hasOwn(entries,'index/settings.json')){
        const stored=await readIndex('index/settings.json');
        if(!object(stored.paperLoom)||!object(stored.obsidian))throw new Error(badSnapshot);
        settings={paperLoom:stored.paperLoom,obsidian:stored.obsidian};
    }
    return {folder:metadata.folder,files,settings,papers:ordered(records.papers,metadata.paperOrder),
        chats:ordered(records.chats,metadata.chatOrder),relations:metadata.relations,quickPrompts:metadata.quickPrompts};
}

async function writeAtomic(path:string,data:Buffer){
    const tmp=path+'.'+randomUUID()+'.tmp';
    try{await fs.writeFile(tmp,data,{flag:'wx',mode:0o600});await fs.rename(tmp,path);}
    finally{await fs.rm(tmp,{force:true});}
}

async function fileHash(path:string,signal:AbortSignal){
    const digest=createHash('sha256');
    for await(const buffer of createReadStream(path,{signal}))digest.update(buffer);
    return digest.digest('hex');
}

export async function applyLibraryBackup(backup:LibraryBackup,options:{
    vault:string;configDir:string;recoveryDir:string;includeSettings:boolean;localJournal?:string;
    signal:AbortSignal;persist:()=>Promise<void>;
}){
    const {signal}=options,vault=await fs.realpath(options.vault);
    const filesToCopy:{source:string;dest:string}[]=[];
    const createdFiles:string[]=[],createdDirs:string[]=[];
    const preferences:{name:string;dest:string;old?:Buffer;next:Buffer}[]=[];
    const writtenPreferences:typeof preferences=[];
    const library=segments(backup.folder);
    if(segments(options.configDir.replace(/^\./,'')).length!==1||samePath(library[0],options.configDir))
        throw new Error('옵시디언 설정 폴더와 복원 위치를 분리하세요.');
    const settingsDir=join(vault,options.configDir);
    const directories=new Map<string,boolean>();
    const checkDirectory=async(path:string)=>{
        if(directories.has(path))return directories.get(path);
        const info=await stat(path);
        if(info&&(!info.isDirectory()||!samePath(path,await fs.realpath(path))))throw new Error('복원 경로에 링크나 다른 파일이 있습니다.');
        directories.set(path,!!info);
        return !!info;
    };
    const journal=options.localJournal;
    const preservedIndex=journal?.startsWith(backup.folder+'/보존자료/')&&journal.endsWith('/폴더 이동 기록.json')
        ?journal.replace(/폴더 이동 기록\.json$/,'폴더 정리 전 목록.json'):undefined;
    for(const file of backup.files){
        signal.throwIfAborted();
        const parts=[...library,...file.parts];
        let parent=vault;
        for(const name of parts.slice(0,-1)){
            parent=join(parent,name);
            await checkDirectory(parent);
        }
        const dest=join(vault,...parts);
        const found=await stat(dest);
        if(found){
            if(!found.isFile()||!samePath(dest,await fs.realpath(dest)))throw new Error('같은 경로에 기존 자료가 있습니다 · '+parts.join('/'));
            if(found.size===file.size&&await fileHash(dest,signal)===await fileHash(file.source,signal))continue;
            const relative=parts.join('/');
            if(relative===journal||relative===preservedIndex)continue;
            throw new Error('같은 경로의 기존 파일 내용이 다릅니다 · '+relative);
        }
        filesToCopy.push({source:file.source,dest});
    }
    if(options.includeSettings&&backup.settings){
        if(dirname(settingsDir)!==vault||!await checkDirectory(settingsDir))
            throw new Error('옵시디언 설정 폴더를 확인할 수 없습니다.');
        for(const [name,value] of Object.entries(backup.settings.obsidian)){
            signal.throwIfAborted();
            if(!obsidianPreferenceFiles.has(name)||(!object(value)&&!Array.isArray(value)))continue;
            const dest=join(settingsDir,name),info=await stat(dest);
            if(info&&(!info.isFile()||!samePath(dest,await fs.realpath(dest))))throw new Error('설정 파일 위치를 확인할 수 없습니다 · '+name);
            const old=info?await fs.readFile(dest,{signal}):undefined;
            const local:unknown=old&&JSON.parse(old.toString('utf8'));
            let restored=value;
            if(name==='community-plugins.json'&&Array.isArray(value)){
                const enabled=Array.isArray(local)?local.filter(id=>typeof id==='string'):[];
                for(const id of value){
                    if(typeof id!=='string'||!/^[a-z0-9_-]+$/i.test(id)||enabled.includes(id))continue;
                    if((await stat(join(settingsDir,'plugins',id,'manifest.json')))?.isFile())enabled.push(id);
                }
                restored=enabled;
            }
            if(old&&JSON.stringify(local)===JSON.stringify(restored))continue;
            const next=Buffer.from(JSON.stringify(restored,null,2)+'\n');
            preferences.push({name,dest,old,next});
        }
    }
    let recovery:string|undefined;
    try{
        if(preferences.some(p=>p.old)){
            const recoveryParent=join(settingsDir,...segments(options.recoveryDir));
            await fs.mkdir(recoveryParent,{recursive:true});
            if(!samePath(recoveryParent,await fs.realpath(recoveryParent)))
                throw new Error('복원 전 설정을 저장할 폴더를 확인할 수 없습니다.');
            recovery=await fs.mkdtemp(join(recoveryParent,'설정 복원 전-'));
            for(const item of preferences)if(item.old)await fs.writeFile(join(recovery,item.name),item.old,{mode:0o600});
        }
        for(const [path,present] of directories)if(!present){
            signal.throwIfAborted();
            await fs.mkdir(path);
            createdDirs.push(path);
        }
        for(const {source,dest} of filesToCopy){
            signal.throwIfAborted();
            await fs.copyFile(source,dest,constants.COPYFILE_EXCL);
            createdFiles.push(dest);
        }
        for(const item of preferences){
            signal.throwIfAborted();
            const current=(await stat(item.dest))?await fs.readFile(item.dest):undefined;
            if(item.old?!current?.equals(item.old):!!current)throw new Error('복원 중 설정이 변경됐습니다 · '+item.name);
            await writeAtomic(item.dest,item.next);
            writtenPreferences.push(item);
        }
        signal.throwIfAborted();
        await options.persist();
    }catch(error){
        const recoveries=[
            ...writtenPreferences.reverse().map(item=>item.old?writeAtomic(item.dest,item.old):fs.unlink(item.dest)),
            ...createdFiles.map(path=>fs.unlink(path)),
        ];
        const results=await Promise.allSettled(recoveries);
        for(const path of createdDirs.reverse())await fs.rmdir(path).catch(()=>{});
        if(results.some(result=>result.status==='rejected'))throw new Error('복원 중 변경한 일부 파일을 되돌리지 못했습니다.',{cause:error});
        throw error;
    }
    return {files:filesToCopy.length,preferences:preferences.length,recovery};
}
