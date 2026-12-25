import {it,expect,vi,afterEach,beforeEach} from 'vitest';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {zipSync} from 'fflate';
import {updatePlugin,recoverUpdate} from './update';

let root:string;
const hash=(data:Buffer)=>'sha256:'+createHash('sha256').update(data).digest('hex');
const tag='0.0.10';
const name='paper-loom-'+tag+'.zip';
const url='https://github.com/Hangeulkim/paper-loom-obsidian/releases/download/'+tag+'/'+name;
const manifest=(version:string)=>JSON.stringify({id:'paper-loom',version,isDesktopOnly:true,minAppVersion:'1.13.0'});
const sentinel=['data.json','sync-cache/test/last-push','recovery/notes.md'];
const read=(key:string)=>fs.readFile(join(root,key),'utf8');
beforeEach(async()=>{
    root=await fs.mkdtemp(join(tmpdir(),'loom 업데이트 '));
    for(const key of [...sentinel,'main.js','styles.css','manifest.json']){
        await fs.mkdir(join(root,key,'..'),{recursive:true});
        await fs.writeFile(join(root,key),key==='manifest.json'?manifest('0.0.9'):'old '+key);
    }
});
afterEach(async()=>{
    vi.restoreAllMocks();
    for(const key of sentinel)expect(await read(key)).toBe('old '+key);
    await fs.rm(root,{recursive:true,force:true,maxRetries:3});
});
function fixture(extra:Record<string,string>={},fields:Record<string,unknown>={},asset:Record<string,unknown>={}){
    const files:Record<string,string>={
        'manifest.json':manifest(tag),'main.js':'module.exports = 42','styles.css':'/*new*/',
        'LICENSE':'MIT','THIRD_PARTY_LICENSES.md':'licenses','resources/paper-download-main.cjs':'module.exports={}',
        'resources/cmaps/data.bcmap':'abc','resources/iccs/one.icc':'abc','resources/wasm/one.wasm':'abc',
        'resources/standard_fonts/test.ttf':'abc',...extra,
    };
    const zip=Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k,v])=>['paper-loom/'+k,Buffer.from(v)]))));
    const release={tag_name:tag,draft:false,prerelease:false,assets:[{name,size:zip.length,digest:hash(zip),browser_download_url:url,...asset}],...fields};
    return vi.fn(async (endpoint:string)=>({status:200,finalUrl:endpoint,headers:{},bytes:endpoint===url?zip:Buffer.from(JSON.stringify(release))}));
}
const run=(get=fixture(),signal=new AbortController().signal)=>updatePlugin(root,'0.0.9',()=>true,signal,get);
it('installs a compatible verified release once and keeps the previous code',async()=>{
    const get=fixture();
    expect((await run(get)).status).toBe('installed');
    expect(await read('main.js')).toBe('module.exports = 42');
    expect(await read('manifest.json')).toBe(manifest(tag));
    expect((await run(get)).status).toBe('restart');
    expect(get).toHaveBeenCalledTimes(2);
    const work='.paper-loom-updates';
    const dirs=await fs.readdir(join(root,work));
    expect(dirs).toHaveLength(1);
    expect(await read(join(work,dirs[0],'main.js'))).toBe('old main.js');
    expect(await recoverUpdate(root)).toBe(false);
});
it('never downgrades or reinstalls a matching release',async()=>{
    for(const version of ['0.0.8','0.0.9']){
        const get=fixture({},{tag_name:version});
        expect((await run(get)).status).toBe('latest');
        expect(get).toHaveBeenCalledTimes(1);
    }
});
it('rejects prereleases, missing or incorrect digests and unexpected URLs',async()=>{
    for(const get of [fixture({},{prerelease:true}),fixture({},{draft:true}),fixture({},{tag_name:'1.0.0-beta'}),
        fixture({},{},{digest:null}),fixture({},{},{digest:'sha256:'+'0'.repeat(64)}),fixture({},{},{browser_download_url:'https://example.org/a'})])
        await expect(run(get)).rejects.toThrow();
    expect(await read('main.js')).toBe('old main.js');
});
it('blocks state overwrite, unsafe paths, invalid code and incorrect manifest identity',async()=>{
    const invalidFiles:Record<string,string>[]=[{'data.json':'x'},{'../escape':'x'},{'resources/wasm/../data.json':'x'},{'resources/wasm/CON':'x'},
        {'sync-cache/test/last-push':'x'},{'main.js':'function ('},{'manifest.json':manifest('1.0.0')},{'manifest.json':manifest(tag).replace('paper-loom','other')}];
    for(const extra of invalidFiles){
        await expect(run(fixture(extra))).rejects.toThrow();
    }
    expect(await read('manifest.json')).toBe(manifest('0.0.9'));
});
it('does not install when Obsidian is too old or the request is cancelled',async()=>{
    expect((await updatePlugin(root,'0.0.9',()=>false,new AbortController().signal,fixture())).status).toBe('incompatible');
    const controller=new AbortController();controller.abort();
    await expect(run(fixture(),controller.signal)).rejects.toThrow();
    expect(await read('main.js')).toBe('old main.js');
});
it('rolls back after a real partial install is cancelled',async()=>{
    const controller=new AbortController();
    let wrote=false;
    const signal={throwIfAborted(){
        if(require('node:fs').readFileSync(join(root,'main.js'),'utf8')==='module.exports = 42'){wrote=true;controller.abort();}
        controller.signal.throwIfAborted();
    }} as AbortSignal;
    await expect(run(fixture(),signal)).rejects.toThrow();
    expect(wrote).toBe(true);
    expect(await read('main.js')).toBe('old main.js');
    expect(await read('styles.css')).toBe('old styles.css');
    expect(await read('manifest.json')).toBe(manifest('0.0.9'));
    await expect(read('resources/wasm/one.wasm')).rejects.toHaveProperty('code','ENOENT');
    expect(await recoverUpdate(root)).toBe(false);
});
it('recovers a previous process interrupted before its final manifest write',async()=>{
    const work=join(root,'.paper-loom-updates'),backup='previous-0.0.9-12345678-1234-1234-1234-123456789abc';
    await fs.mkdir(join(work,backup),{recursive:true});
    const sha=(s:string)=>hash(Buffer.from(s)).slice(7);
    await fs.copyFile(join(root,'main.js'),join(work,backup,'main.js'));
    await fs.writeFile(join(root,'main.js'),'changed');
    await fs.writeFile(join(work,'pending.json'),JSON.stringify({backup,entries:[{key:'main.js',before:sha('old main.js'),after:sha('changed')}]}));
    expect(await recoverUpdate(root)).toBe(true);
    expect(await read('main.js')).toBe('old main.js');
    expect(await recoverUpdate(root)).toBe(false);
});
