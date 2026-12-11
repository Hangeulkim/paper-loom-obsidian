import {it,expect} from 'vitest';import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {parseAccountUsage,accountUsageSummary,readCodexAccountUsage} from './account-usage';
it('prefers the account multi-bucket view and distinguishes missing metrics from zero',()=>{
 const s=parseAccountUsage({rateLimits:{primary:{usedPercent:99,windowDurationMins:300}},rateLimitsByLimitId:{codex:{primary:{usedPercent:0,windowDurationMins:300,resetsAt:1800000000},secondary:{usedPercent:12,windowDurationMins:10080},credits:{balance:'45'}}}},{summary:{lifetimeTokens:0}});
 expect(s.limits[0].windows.map(w=>w.usedPercent)).toEqual([0,12]);expect(s.lifetimeTokens).toBe(0);expect(accountUsageSummary(s)).toContain('0% 사용');expect(accountUsageSummary(s)).toContain('잔여 크레딧 45');
 expect(parseAccountUsage(null,{summary:{lifetimeTokens:null}}).lifetimeTokens).toBeUndefined();
});
it('performs only the two read requests and retains partial data when usage is unsupported',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'paper-loom-account-')),path=join(dir,'CLI with spaces');
 await writeFile(path,`#!${process.execPath}\nconst readline=require('readline');readline.createInterface({input:process.stdin}).on('line',line=>{const q=JSON.parse(line);if(q.method==='initialize')console.log(JSON.stringify({id:1,result:{}}));else if(q.method==='initialized'){}else if(q.method==='account/rateLimits/read')console.log(JSON.stringify({id:2,result:{rateLimits:{limitId:'codex',primary:{usedPercent:25,windowDurationMins:300}}}}));else if(q.method==='account/usage/read')console.log(JSON.stringify({id:3,error:{code:-32601}}));else process.exit(9);});`);await chmod(path,0o700);
 try{const s=await readCodexAccountUsage(path,new AbortController().signal);expect(s.limits[0].windows[0].usedPercent).toBe(25);expect(s.errors).toEqual(['계정 누적 토큰 미제공']);}finally{await rm(dir,{recursive:true,force:true});}
});
it('cancels the account subprocess without leaving a pending connection',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'paper-loom-account-')),path=join(dir,'cli');await writeFile(path,`#!${process.execPath}\nsetInterval(()=>{},1000);`);await chmod(path,0o700);const c=new AbortController(),timer=setTimeout(()=>c.abort(),100);
 try{await expect(readCodexAccountUsage(path,c.signal)).rejects.toMatchObject({name:'AbortError'});}finally{clearTimeout(timer);await rm(dir,{recursive:true,force:true});}
});
