import {it,expect,vi} from 'vitest';
import * as fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {resolveSyncRemote,syncSnapshot,pushSnapshot,syncDefaults} from './sync';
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
});
