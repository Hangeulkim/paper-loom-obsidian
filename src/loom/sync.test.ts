import {it,expect,vi} from 'vitest';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {publish} from './publish';
import {promisify} from 'node:util';
import {execFile,execFileSync} from 'node:child_process';
import {fetchSnapshot,readObsidianPreferences,resolveSyncRemote,syncSnapshot,pushSnapshot,syncDefaults} from './sync';
import {applyLibraryBackup,readLibraryBackup} from './sync-restore';
const signal=new AbortController().signal;
it.each(['github','gitlab'] as const)('creates a %s project only when selected, using the selected visibility',async mode=>{
 for(const visibility of ['public','private'] as const){
  const host=mode==='github'?'https://github.com':'https://gitlab.com',url=host+'/me/library.git';
  const call=vi.fn(async (path:string,_s:AbortSignal,options:{method:string;body?:string})=>{
   const user=path.endsWith('/user'),create=options.method==='POST';
   if(create){const body=JSON.parse(options.body!);expect(mode==='github'?body.private:body.visibility).toBe(mode==='github'?visibility==='private':visibility);}
   return {status:user||create?200:404,bytes:Buffer.from(JSON.stringify(user?{login:'me',username:'me'}:{private:visibility==='private',visibility,clone_url:url,http_url_to_repo:url}))};
  });
  const o={...syncDefaults,mode,target:'library',visibility};
  await expect(resolveSyncRemote(o,'test',signal,call)).rejects.toThrow('신규 생성');
  expect(call.mock.calls.some(c=>c[2].method==='POST')).toBe(false);
  expect((await resolveSyncRemote({...o,createIfMissing:true},'test',signal,call)).url).toBe(url);
 }
});
it('refuses an existing repository with different visibility',async()=>{
 const response=async(path:string)=>({status:200,bytes:Buffer.from(JSON.stringify(path.endsWith('/user')?{login:'me'}:{private:false}))});
 await expect(resolveSyncRemote({...syncDefaults,mode:'github',target:'library'},'test',signal,response)).rejects.toThrow('공개 범위');
});
it('explains when the GitHub token cannot create the repository',async()=>{
 const response=async(path:string,_signal:AbortSignal,options:{method:string})=>{
  if(path.endsWith('/user'))return {status:200,bytes:Buffer.from('{"login":"test-owner"}')};
  return {status:options.method==='POST'?403:404,bytes:Buffer.alloc(0)};
 };
 const options={...syncDefaults,mode:'github',target:'library',createIfMissing:true} as const;
 await expect(resolveSyncRemote(options,'test',signal,response)).rejects.toThrow('test-owner 계정에서 저장소를 생성할 수 없습니다');
});
it('copies changes and deletions and pushes to a real bare Git repository',async()=>{
 const base=await fs.mkdtemp(join(tmpdir(),'pl-sync-')),src=join(base,'vault'),dst=join(base,'export'),remote=join(base,'remote.git');
 try{
  await fs.mkdir(src);await fs.writeFile(join(src,'A.pdf'),'%PDF paper');await fs.writeFile(join(src,'note.md'),'one');
  const state={papers:[{id:'paper',title:'Title'}],chats:[],version:1};
  const sync=()=>syncSnapshot(src,dst,'one-library',state,signal);
  expect(await sync()).toBe(4);expect(await sync()).toBe(0);
  execFileSync('git',['init','-q','--bare',remote]);await pushSnapshot(dst,remote,'test','dummy',signal);
  await fs.writeFile(join(src,'note.md'),'two different');await fs.unlink(join(src,'A.pdf'));expect(await sync()).toBe(2);await pushSnapshot(dst,remote,'test','dummy',signal);
  expect(execFileSync('git',['--git-dir',remote,'show','paper-loom:files/note.md'],{encoding:'utf8'})).toBe('two different');
  expect(execFileSync('git',['--git-dir',remote,'ls-tree','-r','--name-only','paper-loom'],{encoding:'utf8'})).not.toContain('A.pdf');
  await expect(syncSnapshot(src,dst,'other-library',state,signal)).rejects.toThrow();
 }finally{await fs.rm(base,{recursive:true,force:true});}
},60000);

it('copies allowlisted settings, refreshes settings-only changes, and leaves credential files out',async()=>{
 const base=await fs.mkdtemp(join(tmpdir(),'pl-sync-settings-'));
 const source=join(base,'library'),config=join(base,'.obsidian'),destination=join(base,'backup'),remote=join(base,'remote.git');
 try{
  await fs.mkdir(source);await fs.mkdir(config);
  await fs.writeFile(join(config,'app.json'),'{"alwaysUpdateLinks":true}');
  await fs.writeFile(join(config,'secrets.json'),'{"token":"fixture-credential"}');
  try{await fs.symlink(join(config,'secrets.json'),join(config,'appearance.json'));}
  catch(error){
   if(process.platform!=='win32'||(error as NodeJS.ErrnoException).code!=='EPERM')throw error;
   // Windows permits junctions without the file symlink privilege.
   await fs.symlink(source,join(config,'appearance.json'),'junction');
  }
  const settings=await readObsidianPreferences(config,signal);
  expect(settings).toEqual({'app.json':{alwaysUpdateLinks:true}});
  const data={version:1,settings:{obsidian:settings,paperLoom:{model:'fixture-model'}}};
  await syncSnapshot(source,destination,'fixture-library',data,signal);
  await fs.writeFile(join(config,'hotkeys.json'),'{"command":[]}');
  data.settings.obsidian=await readObsidianPreferences(config,signal);
  expect(await syncSnapshot(source,destination,'fixture-library',data,signal)).toBe(1);
  expect(await syncSnapshot(source,destination,'fixture-library',data,signal)).toBe(0);
  execFileSync('git',['init','-q','--bare',remote]);
  await pushSnapshot(destination,remote,'test','dummy',signal);
  const pushed=execFileSync('git',['--git-dir',remote,'show','paper-loom:index/settings.json'],{encoding:'utf8'});
  expect(JSON.parse(pushed)).toEqual({obsidian:{'app.json':{alwaysUpdateLinks:true},'hotkeys.json':{command:[]}},paperLoom:{model:'fixture-model'}});
  expect(pushed).not.toContain('fixture-credential');
 }finally{await fs.rm(base,{recursive:true,force:true});}
},60000);

it('fetches a real Git backup and restores its files, ordered library, chats and settings into a new vault',async()=>{
 const base=await fs.mkdtemp(join(tmpdir(),'pl-restore-'));
 const source=join(base,'source'),checkout=join(base,'checkout'),fetched=join(base,'fetched');
 const target=join(base,'target'),config=join(target,'.obsidian'),remote=join(base,'remote.git');
 const folder='Paper Loom',pdf=folder+'/논문.pdf',note=folder+'/대화.md';
 await fs.mkdir(source);await fs.mkdir(fetched);await fs.mkdir(config,{recursive:true});
 const papers=[{id:'b',title:'두 번째',authors:[],refs:[],url:'https://example.org'},{id:'a',title:'첫 번째',pdfPath:pdf,authors:[],refs:[],url:'https://example.org'}];
 const chats=[{id:'discussion',paperId:'a',title:'질문',path:note,turns:[{role:'user',text:'어떻게?',at:'2026-12-18'}]}];
 try{
  await fs.writeFile(join(source,'논문.pdf'),'%PDF fixture');
  await fs.writeFile(join(source,'대화.md'),'# 질문');
  await fs.writeFile(join(config,'app.json'),'{"alwaysUpdateLinks":false}');
  await fs.writeFile(join(config,'community-plugins.json'),'["paper-loom"]');
  await syncSnapshot(source,checkout,'origin',{
   version:1,folder,papers,chats,relations:[],paperOrder:['a','b'],chatOrder:['discussion'],
   settings:{paperLoom:{model:'test-model'},obsidian:{'app.json':{alwaysUpdateLinks:true},'community-plugins.json':['paper-loom','uninstalled']}},
  },signal);
  execFileSync('git',['init','-q','--bare',remote]);
  await pushSnapshot(checkout,remote,'test','dummy',signal);
  const head=()=>execFileSync('git',['--git-dir',remote,'rev-parse','paper-loom'],{encoding:'utf8'});
  const before=head();
  await fetchSnapshot(fetched,remote,'test','dummy',signal);
  const backup=await readLibraryBackup(fetched,signal);
  expect(backup.papers.map(p=>p.id)).toEqual(['a','b']);expect(backup.chats).toEqual(chats);
  expect(backup.settings?.paperLoom.model).toBe('test-model');
  const persist=vi.fn(async()=>{});
  const options={vault:target,configDir:'.obsidian',recoveryDir:'recovery',includeSettings:true,signal,persist};
  const applied=await applyLibraryBackup(backup,options);
  expect(applied.files).toBe(2);expect(applied.preferences).toBe(1);expect(persist).toHaveBeenCalledOnce();
  expect(await fs.readFile(join(target,pdf),'utf8')).toBe('%PDF fixture');
  expect(await fs.readFile(join(target,note),'utf8')).toBe('# 질문');
  expect(JSON.parse(await fs.readFile(join(config,'app.json'),'utf8'))).toEqual({alwaysUpdateLinks:true});
  expect(await fs.readFile(join(applied.recovery!,'app.json'),'utf8')).toBe('{"alwaysUpdateLinks":false}');
  expect(await fs.readFile(join(config,'community-plugins.json'),'utf8')).toBe('["paper-loom"]');
  expect(await applyLibraryBackup(backup,options)).toMatchObject({files:0,preferences:0});
  expect(head()).toBe(before);
  await fs.writeFile(join(target,note),'Existing local edit');
  await expect(applyLibraryBackup(backup,options)).rejects.toThrow('기존 파일 내용이 다릅니다');
  expect(await fs.readFile(join(target,note),'utf8')).toBe('Existing local edit');
  const failed=join(base,'failed');
  await fs.mkdir(join(failed,'.obsidian'),{recursive:true});
  await fs.writeFile(join(failed,'.obsidian','app.json'),'{"alwaysUpdateLinks":false}');
  await expect(applyLibraryBackup(backup,{...options,vault:failed,persist:async()=>{throw new Error('storage unavailable');}}))
   .rejects.toThrow('storage unavailable');
  await expect(fs.stat(join(failed,pdf))).rejects.toHaveProperty('code','ENOENT');
  expect(await fs.readFile(join(failed,'.obsidian','app.json'),'utf8')).toBe('{"alwaysUpdateLinks":false}');
  await fs.appendFile(join(fetched,'index/library.json'),' ');
  await expect(readLibraryBackup(fetched,signal)).rejects.toThrow('색인 정보');
 }finally{await fs.rm(base,{recursive:true,force:true});}
},60000);

it('merges two devices, retains remote-only files and stops on conflicting lines',async()=>{
 const root=await fs.mkdtemp(join(tmpdir(),'pl-concurrent-'));
 try{
  const remote=join(root,'remote.git'),a=join(root,'a'),b=join(root,'b'),va=join(root,'va'),vb=join(root,'vb');
  execFileSync('git',['init','--bare','-q',remote]);
  for(const dir of [va,vb,b])await fs.mkdir(dir);
  const note=(dir:string,text:string)=>fs.writeFile(join(dir,'note.md'),text);
  const send=async(dir:string,src:string,ids:string[])=>{
   await syncSnapshot(src,dir,'fixture',{version:1,folder:'Paper Loom',relations:[],papers:ids.map(id=>({id,title:id,authors:[],refs:[],url:''})),paperOrder:ids,chats:[],chatOrder:[]},signal);
   await pushSnapshot(dir,remote,'test','dummy',signal);
  };
  const show=(key:string)=>execFileSync('git',['--git-dir',remote,'show','paper-loom:'+key],{encoding:'utf8'});
  const original='one\ntwo\nthree\nfour\n';
  await note(va,original);await note(vb,original);await send(a,va,[]);
  await fetchSnapshot(b,remote,'test','dummy',signal);
  await note(va,'first\ntwo\nthree\nfour\n');await fs.writeFile(join(va,'a.md'),'from A');
  await send(a,va,['a']);
  await note(vb,'one\ntwo\nthree\nlast\n');await send(b,vb,['b']);
  expect(show('files/note.md')).toBe('first\ntwo\nthree\nlast\n');
  expect(show('files/a.md')).toBe('from A');
  expect(JSON.parse(show('index/library.json')).paperOrder).toEqual(['a','b']);
  const check=join(root,'check');await fs.mkdir(check);await fetchSnapshot(check,remote,'test','dummy',signal);
  expect((await readLibraryBackup(check,signal)).papers.length).toBe(2);
  await note(vb,'collision\ntwo\nthree\nlast\n');
  await expect(send(b,vb,['b'])).rejects.toThrow('동기화 충돌');
  expect(show('files/note.md')).toBe('first\ntwo\nthree\nlast\n');
  expect(await fs.readFile(join(vb,'note.md'),'utf8')).toContain('collision');
  await note(vb,'first\ntwo\nthree\nlast\n');
  await send(b,vb,['b']);
  await fs.writeFile(join(va,'both.pdf'),'PDF-A');
  await send(a,va,['a']);
  await fs.writeFile(join(vb,'both.pdf'),'PDF-B');
  await expect(send(b,vb,['b'])).rejects.toThrow('both.pdf');
  expect(show('files/both.pdf')).toBe('PDF-A');
  expect(await fs.readFile(join(vb,'both.pdf'),'utf8')).toBe('PDF-B');
  await fs.unlink(join(vb,'both.pdf'));
  await note(va,'first\nupdated\nthree\nfour\n');await send(a,va,['a']);
  await fs.unlink(join(vb,'note.md'));
  await expect(send(b,vb,['b'])).rejects.toThrow('note.md');
  expect(show('files/note.md')).toBe('first\nupdated\nthree\nlast\n');
 }finally{await fs.rm(root,{recursive:true,force:true});}
},120000);

it('retries a rejected push against the new remote tip without losing the other change',async()=>{
 const root=await fs.mkdtemp(join(tmpdir(),'pl-race-'));
 try{
  const remote=join(root,'remote.git'),a=join(root,'a'),b=join(root,'b'),va=join(root,'va'),vb=join(root,'vb');
  execFileSync('git',['init','--bare','-q',remote]);
  for(const dir of [va,vb,b])await fs.mkdir(dir);
  const state={version:1,folder:'Paper Loom',papers:[],chats:[],relations:[]};
  await syncSnapshot(va,a,'fixture',state,signal);
  await pushSnapshot(a,remote,'test','dummy',signal);
  await fetchSnapshot(b,remote,'test','dummy',signal);
  await fs.writeFile(join(va,'a.md'),'first');
  await fs.writeFile(join(vb,'b.md'),'second');
  await syncSnapshot(va,a,'fixture',state,signal);
  await syncSnapshot(vb,b,'fixture',state,signal);
  let pushes=0;
  await publish(b,remote,async(...args)=>{
   if(args[0]==='push'&&++pushes===1)await pushSnapshot(a,remote,'test','dummy',signal);
   return promisify(execFile)('git',['-C',b,'-c','core.autocrlf=false',...args],{encoding:'utf8',windowsHide:true});
  },signal);
  expect(pushes).toBe(2);
  for(const [name,text] of [['a','first'],['b','second']])
   expect(execFileSync('git',['--git-dir',remote,'show','paper-loom:files/'+name+'.md'],{encoding:'utf8'})).toBe(text);
 }finally{await fs.rm(root,{recursive:true,force:true});}
},60000);
