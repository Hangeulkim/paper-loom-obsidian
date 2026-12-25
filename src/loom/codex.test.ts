import { it, expect } from 'vitest';
import { mkdtemp, writeFile, chmod, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askCodex, codexExecutable, codexLoginStatus } from './codex';

async function fixture(body: string, test: (path: string) => Promise<void>) {
    const dir = await mkdtemp(join(tmpdir(), 'paper-loom-cli-test-'));
    const path = join(dir, 'CLI with spaces');
    await writeFile(path, `#!${process.execPath}\nconst args=process.argv.slice(2);\n${body}`); await chmod(path, 0o700);
    try { await test(path); } finally { await rm(dir, { recursive: true, force: true }); }
}
const login = `if(args[0]==='login'){console.error('Logged in using ChatGPT');process.exit(0);}`;
it('uses a path containing spaces without a shell; completion requires a completed turn', async () => {
    await fixture(login + `
      const fs=require('fs');const f=args.find(x=>x.startsWith('model_instructions_file='));
      if(!args.includes('--ignore-user-config')||!args.includes('--ephemeral')||!args.includes('read-only')||!args.includes('features.shell_tool=false')||!args.includes('web_search="disabled"')||!f)process.exit(8);
      process.stdin.resume();process.stdin.on('end',()=>{
      console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'분석 완료'}}));
      console.log(JSON.stringify({type:'turn.completed'}));});`, async path => {
        expect(await askCodex(path,'','Source-only instructions','Question',new AbortController().signal)).toBe('분석 완료');
    });
});
it('does not treat API-key login as ChatGPT subscription login', async () => {
    await fixture(`console.log('Logged in using an API key');`, async path => {
        await expect(codexLoginStatus(path,new AbortController().signal)).rejects.toThrow('ChatGPT 로그인');
    });
});
it('rejects unexpected tool events and unfinished answers', async () => {
    for (const item of [{type:'command_execution',command:'blocked'}, {type:'agent_message',text:'unfinished'}])
        await fixture(login + `console.log(${JSON.stringify(JSON.stringify({type:'item.completed',item}))});`, async path => {
            await expect(askCodex(path,'','Instructions','Q',new AbortController().signal)).rejects.toThrow();
        });
});
it('accepts the current web search envelope while rejecting shell execution and empty envelopes',async()=>{
 const started={type:'item.started',item:{type:'tool_call',tool:'exec',id:'item_0'}};
 const ended={...started,type:'item.completed'};
 const web={type:'item.completed',item:{type:'web_search',id:'item_1'}};
 const command={type:'item.started',item:{type:'command_execution',id:'item_2'}};
 const done=[{type:'item.completed',item:{type:'agent_message',text:'found'}},{type:'turn.completed'}];
 const check=async(records:unknown[],ok:boolean)=>{
  await fixture(login+records.map(record=>'console.log('+JSON.stringify(JSON.stringify(record))+');').join('\n'),async path=>{
   const result=askCodex(path,'','I','search',new AbortController().signal,undefined,undefined,undefined,undefined,true);
   if(ok)await expect(result).resolves.toBe('found');
   else await expect(result).rejects.toThrow();
  });
 };
 await check([started,web,ended,...done],true);
 await check([started,ended,...done],false);
 await check([started,command,web,ended,...done],false);
});
it('cancels an actual subprocess and removes its temporary figure and instructions', async () => {
    const before = new Set(await readdir(tmpdir()));
    await fixture(login + `setInterval(()=>{},1000);`, async path => {
        const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),300);
        try { await expect(askCodex(path,'','Instructions','Q',controller.signal,Buffer.from('image'))).rejects.toMatchObject({name:'AbortError'}); }
        finally { clearTimeout(timer); }
    });
    const leaked=(await readdir(tmpdir())).filter(x=>x.startsWith('paper-loom-gpt-')&&!before.has(x));
    expect(leaked).toEqual([]);
});
it('rejects relative paths and already cancelled work before launching a process', async () => {
    await expect(codexExecutable('./codex')).rejects.toThrow('전체 경로');
    const c=new AbortController();c.abort();
    await fixture(login,async path=>{await expect(askCodex(path,'','I','Q',c.signal)).rejects.toMatchObject({name:'AbortError'});});
});
it('passes a private schema file to the provider and removes it after completion',async()=>{
    const before=new Set(await readdir(tmpdir()));
    await fixture(login+`
      const fs=require('fs'),p=args[args.indexOf('--output-schema')+1];
      if(!p||JSON.parse(fs.readFileSync(p,'utf8')).properties.kind.enum[0]!=='unknown')process.exit(7);
      if(process.platform==='win32'){
        // Windows reports synthetic POSIX mode bits. Inspect the actual ACL instead.
        const acl=require('child_process').execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
          "(Get-Acl -LiteralPath $env:PL_SCHEMA).Access | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value }"],
          {windowsHide:true,env:{...process.env,PL_SCHEMA:p},encoding:'utf8'});
        const ids=acl.trim().split(/\\s+/);
        if(!acl.trim()||ids.some(id=>['S-1-1-0','S-1-5-11','S-1-5-32-545'].includes(id)))process.exit(7);
      }else if((fs.statSync(p).mode&0o777)!==0o600)process.exit(7);
      console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'{"kind":"unknown"}'}}));
      console.log(JSON.stringify({type:'turn.completed'}));`,async path=>{
        expect(await askCodex(path,'','I','Q',new AbortController().signal,undefined,{type:'object',properties:{kind:{type:'string',enum:['unknown']}}})).toBe('{"kind":"unknown"}');
    });
    expect((await readdir(tmpdir())).filter(x=>x.startsWith('paper-loom-gpt-')&&!before.has(x))).toEqual([]);
});

it('reports a signed-out connection with login steps and never starts inference',async()=>{
 await fixture(`if(args[0]==='login'){console.error('Not logged in');process.exit(1);}console.log('unexpected inference');`,async path=>{
  await expect(askCodex(path,'','I','Q',new AbortController().signal)).rejects.toThrow('codex login을 실행');
 });
});
it('delivers the completed GPT turn usage alongside the answer',async()=>{
 await fixture(login+`console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'answer'}}));console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:120,cached_input_tokens:80,output_tokens:30}}));`,async path=>{
  let usage:unknown;expect(await askCodex(path,'','I','Q',new AbortController().signal,undefined,undefined,async u=>{usage=u;})).toBe('answer');expect(usage).toMatchObject({input:120,cached:80,output:30,total:150});
 });
});

it('sends the selected model and its reasoning effort to Codex', async () => {
    await fixture(login + `
        if(args[args.indexOf('--model')+1]!=='chosen-model'||!args.includes('model_reasoning_effort="high"'))process.exit(1);
        console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'ok'}}));
        console.log(JSON.stringify({type:'turn.completed'}));`, async path => {
        expect(await askCodex(path,'chosen-model','I','Q',new AbortController().signal,undefined,undefined,undefined,'high')).toBe('ok');
    });
});
