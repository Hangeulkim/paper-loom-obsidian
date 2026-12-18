import {it,expect} from 'vitest';import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {parseAccountUsage,accountUsageBrief,accountUsageSummary,quotaNeedsRefresh,readCodexAccountUsage,monthlyCodexQuota,parseMonthlyCodexUsage} from './account-usage';
it('prefers the account multi-bucket view and distinguishes missing metrics from zero',()=>{
 const s=parseAccountUsage({rateLimits:{primary:{usedPercent:99,windowDurationMins:300}},rateLimitsByLimitId:{codex:{primary:{usedPercent:0,windowDurationMins:300,resetsAt:1800000000},secondary:{usedPercent:12,windowDurationMins:10080},credits:{balance:'45'}}}},{summary:{lifetimeTokens:0}});
 expect(s.limits[0].windows.map(w=>w.usedPercent)).toEqual([0,12]);expect(s.lifetimeTokens).toBe(0);
 expect(accountUsageBrief(s)).toContain('5시간 한도 100% 남음 · 7일 한도 88% 남음');
 expect(accountUsageSummary(s)).toContain('5시간 한도 100% 남음 · 한도 초기화 ');
 expect(accountUsageSummary(s)).toContain('7일 한도 88% 남음');
 expect(accountUsageSummary(s)).toContain('잔여 크레딧 45');
 expect(parseAccountUsage(null,{summary:{lifetimeTokens:null}}).lifetimeTokens).toBeUndefined();
});
it('refreshes old snapshots and windows that have reset since the last successful read',()=>{
 const at=1800000000000;
 const snapshot=parseAccountUsage({rateLimits:{primary:{usedPercent:48,windowDurationMins:300,resetsAt:at/1000+120}}},null);
 snapshot.at=new Date(at).toISOString();
 expect(quotaNeedsRefresh(undefined,at)).toBe(true);
 expect(quotaNeedsRefresh(snapshot,at+119999)).toBe(false);
 expect(quotaNeedsRefresh(snapshot,at+120000)).toBe(true);
 snapshot.at=new Date(at+121000).toISOString();
 expect(quotaNeedsRefresh(snapshot,at+420999)).toBe(false);
 expect(quotaNeedsRefresh(snapshot,at+421000)).toBe(true);
});
it('shows exhausted quota as zero and missing quota as unknown',()=>{
 const exhausted=parseAccountUsage({rateLimits:{primary:{usedPercent:101,windowDurationMins:90}}},null);
 expect(accountUsageBrief(exhausted)).toContain('90분 한도 0% 남음');
 expect(accountUsageBrief(parseAccountUsage(null,null))).toBe('Codex 계정 한도 미확인');
});
it('keeps monthly dashboard values separate from rolling quota and preserves the optional estimate',()=>{
 const at='2026-12-17T01:02:54Z';
 const monthly=parseMonthlyCodexUsage('Monthly limit\n970 of 7,000 credits used · Est. $38.79 of $280 used\nWeekly usage limit\n77% left',at);
 expect(monthly).toEqual({at,used:970,limit:7000,estimatedUsdUsed:38.79,estimatedUsdLimit:280});
 expect(monthlyCodexQuota(monthly,true)).toContain('월간 한도 86% 남음');
 expect(monthlyCodexQuota(monthly)).toContain('예상 $38.79 / $280.00 사용');
 expect(parseMonthlyCodexUsage('800 / 2000',at)).toEqual({at,used:800,limit:2000});
 expect(monthlyCodexQuota(parseMonthlyCodexUsage('150 / 100',at))).toContain('월간 한도 0% 남음');
 expect(()=>parseMonthlyCodexUsage('5 hour usage limit\n52% left')).toThrow();
 expect(()=>parseMonthlyCodexUsage('800 / 0')).toThrow();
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
