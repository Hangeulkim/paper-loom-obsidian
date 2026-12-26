import {expect,it} from 'vitest';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {pushSnapshot,syncSnapshot,fetchSnapshot,remoteChanged} from './sync';
import {readLibraryBackup,type LibraryBackup} from './sync-restore';

const folder='Paper Loom';
const signal=new AbortController().signal;
const paper=(id:string)=>({id,title:id,authors:[],url:'',refs:[],year:2026,doi:null,arxiv:null,citekey:null,semanticScholarId:null,abstract:null,citationCount:0,notePath:null,source:'fixture',pdfUrl:null,pdfPath:folder+'/'+id+'.pdf'});
const original='one\ntwo\nthree\nfour\n';
async function devices(run:(a:Device,b:Device,head:()=>string)=>Promise<void>){
    const root=await fs.mkdtemp(join(tmpdir(),'pl-two-way-'));
    const remote=join(root,'remote.git');
    const a=new Device(root,'A',remote),b=new Device(root,'B',remote);
    try{
        execFileSync('git',['init','--bare','-q',remote]);
        for(const device of [a,b]){
            await fs.mkdir(device.src,{recursive:true});
            await fs.mkdir(device.dest,{recursive:true});
            await device.write('note.md',original);
        }
        await a.sync();
        await fetchSnapshot(b.dest,remote,'test','dummy',signal);
        await b.sync();
        await run(a,b,()=>execFileSync('git',['--git-dir',remote,'rev-parse','paper-loom'],{encoding:'utf8'}).trim());
    }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:3});}
}
class Device{
    vault:string;src:string;dest:string;
    papers:LibraryBackup['papers']=[];
    chats:LibraryBackup['chats']=[];
    guard=(_paths:string[])=>{};
    fail=false;
    constructor(root:string,id:string,public remote:string){
        this.vault=join(root,id);this.src=join(this.vault,folder);this.dest=join(root,'cache-'+id,'checkout');
    }
    write(key:string,value:string|Buffer){return fs.writeFile(join(this.src,key),value);}
    read(key:string){return fs.readFile(join(this.src,key),'utf8');}
    changed(){return remoteChanged(this.dest,this.remote,'test','dummy',signal);}
    async sync(){
        const {papers,chats}=this;
        await syncSnapshot(this.src,this.dest,'fixture',{version:1,folder,relations:[],papers,chats,
            paperOrder:papers.map(p=>p.id),chatOrder:chats.map(c=>c.id)},signal);
        return pushSnapshot(this.dest,this.remote,'test','dummy',signal,{
            vault:this.vault,folder,guard:this.guard,persist:async backup=>{
                if(this.fail)throw Error('persist failed');
                this.papers=backup.papers;this.chats=backup.chats;
            },
        });
    }
}

it('receives papers, chats, binary attachments and remote deletions without a push loop',async()=>{
    await devices(async(a,b,head)=>{
        expect(await b.changed()).toBe(false);
        a.papers.push(paper('한글'));
        a.chats.push({id:'ch1',title:'chat',paperId:'한글',turns:[]});
        const bytes=Buffer.from([0,1,2,3,254,255]);
        await a.write('한글.pdf',bytes);
        await a.sync();
        expect(await b.changed()).toBe(true);
        const first=head();
        expect(await b.sync()).toBeGreaterThan(0);
        expect(b.papers).toEqual(a.papers);expect(b.chats).toEqual(a.chats);
        expect(await fs.readFile(join(b.src,'한글.pdf'))).toEqual(bytes);
        expect(await b.changed()).toBe(false);
        await b.sync();expect(head()).toBe(first);
        b.papers[0].title='edited';await b.sync();await a.sync();
        expect(a.papers[0].title).toBe('edited');
        a.papers=[];a.chats=[];await fs.unlink(join(a.src,'한글.pdf'));await a.sync();await b.sync();
        expect(b.papers).toEqual([]);expect(b.chats).toEqual([]);
        await expect(b.read('한글.pdf')).rejects.toHaveProperty('code','ENOENT');
        const restore=join(b.vault,'restore');await fs.mkdir(restore);
        await fetchSnapshot(restore,b.remote,'test','dummy',signal);
        expect((await readLibraryBackup(restore,signal)).papers).toEqual([]);
    });
},120000);

it('converges after simultaneous edits and preserves both competing versions',async()=>{
    await devices(async(a,b,head)=>{
        await a.write('note.md','start\ntwo\nthree\nfour\n');
        await b.write('note.md','one\ntwo\nthree\nend\n');
        await a.sync();await b.sync();await a.sync();
        expect(await a.read('note.md')).toBe('start\ntwo\nthree\nend\n');
        expect(await b.read('note.md')).toBe(await a.read('note.md'));
        const stable=head();await b.sync();await a.sync();expect(head()).toBe(stable);
        await a.write('note.md','alpha');await b.write('note.md','beta');
        await a.sync();const after=head();
        await expect(b.sync()).rejects.toThrow('동기화 충돌');
        expect(head()).toBe(after);expect(await b.read('note.md')).toBe('beta');
        expect(await a.read('note.md')).toBe('alpha');
        await b.write('note.md','alpha');await b.sync();expect(head()).toBe(after);
    });
},120000);

it('defers open notes, rolls back a failed state write, and retries the same tip',async()=>{
    await devices(async(a,b,head)=>{
        a.papers.push(paper('one'));await a.write('one.pdf','pdf');
        await a.write('note.md','remote text');await a.sync();const tip=head();
        b.guard=paths=>{if(paths.includes(folder+'/note.md'))throw Error('open editor');};
        await expect(b.sync()).rejects.toThrow('open editor');
        expect(await b.read('note.md')).toBe(original);
        b.guard=()=>{};b.fail=true;
        await expect(b.sync()).rejects.toThrow('persist failed');
        expect(await b.read('note.md')).toBe(original);
        await expect(b.read('one.pdf')).rejects.toHaveProperty('code','ENOENT');
        expect(await b.changed()).toBe(true);
        b.fail=false;await b.sync();expect(await b.read('note.md')).toBe('remote text');
        expect(await b.read('one.pdf')).toBe('pdf');expect(head()).toBe(tip);
    });
},120000);

it('rejects an incoming out-of-library reference without touching the vault',async()=>{
    await devices(async(a,b,head)=>{
        a.papers.push({...paper('bad'),pdfPath:'Paper Loom/../other.pdf'});
        await a.write('note.md','must not install');
        await a.sync();
        const tip=head();
        await expect(b.sync()).rejects.toThrow('경로');
        expect(await b.read('note.md')).toBe(original);
        expect(b.papers).toHaveLength(0);
        expect(head()).toBe(tip);
    });
},120000);
