import {it,expect} from 'vitest';
import {readUsage,recordUsage,usageSummary} from './ai-usage';
it('reads actual provider counts including cached input without counting it twice',()=>{
 expect(readUsage({input_tokens:1000,output_tokens:200,input_tokens_details:{cached_tokens:800}})).toEqual({input:1000,output:200,cached:800,cacheWrite:0,total:1200});
 expect(readUsage({prompt_tokens:50,completion_tokens:10})).toMatchObject({total:60});
 expect(readUsage({input_tokens:20,output_tokens:30,cache_read_input_tokens:100,cache_creation_input_tokens:40},'anthropic')).toMatchObject({input:160,total:190});
 expect(readUsage(undefined)).toBeNull();expect(readUsage({input_tokens:-1,output_tokens:1})).toBeNull();
});
it('groups batch requests and retains totals across jobs without inventing subscription costs',()=>{
 const u=readUsage({input_tokens:100,output_tokens:20})!,price={inputUsdPerMillion:2,outputUsdPerMillion:8};
 let l=recordUsage(undefined,'codex','gpt',u,price,'job1');l=recordUsage(l,'codex','gpt',u,price,'job1');
 expect(l.last.count.total).toBe(240);expect(l.totals.estimatedUsd).toBe(0);
 l=recordUsage(l,'openai','gpt',u,price,'job2');expect(l.last.count.total).toBe(120);expect(l.totals.total).toBe(360);expect(l.totals.estimatedUsd).toBeCloseTo(.00036);
 l=recordUsage(l,'compatible','other',null,undefined,'job2');expect(l.last.count.requests).toBe(2);expect(l.totals.unknown).toBe(1);
 expect(usageSummary(l,1000)).toContain('36.0%');expect(usageSummary(l,1000)).toContain('확인된 사용량만');
});
it('does not calculate a cache bill from an ordinary input price',()=>{
 const l=recordUsage(undefined,'openai','gpt',readUsage({input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:80}}),{inputUsdPerMillion:2,outputUsdPerMillion:8},'job');
 expect(l.totals.estimatedUsd).toBe(0);expect(l.totals.unpriced).toBe(1);
});
it('uses configured cache prices when they are known',()=>{
 const l=recordUsage(undefined,'openai','gpt',readUsage({input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:80}}),{inputUsdPerMillion:2,outputUsdPerMillion:8,cachedInputUsdPerMillion:.2},'job');
 expect(l.totals.estimatedUsd).toBeCloseTo(.000216);expect(l.totals.unpriced).toBe(0);
});
it('labels zero and partial totals as known counts when a server omits usage',()=>{
 let l=recordUsage(undefined,'remote-mcp','local-qwen',null,undefined,'job');
 expect(usageSummary(l)).toContain('확인된 합계 0 토큰');expect(usageSummary(l)).toContain('확인된 누적 0 토큰');expect(usageSummary(l)).toContain('사용량 미제공 1회');
 l=recordUsage(l,'remote-mcp','local-qwen',readUsage({input_tokens:10,output_tokens:5}),undefined,'job');expect(usageSummary(l)).toContain('확인된 합계 15 토큰');
});
it('accumulates continuation and routing calls once per question, paper and library across reloads',async()=>{
 const {remainingBudget,scopedUsage}=await import('./ai-usage');
 const u=readUsage({input_tokens:80,output_tokens:20}),price={inputUsdPerMillion:1,outputUsdPerMillion:2};
 let ledger=recordUsage(undefined,'openai','model',u,price,'old');
 ledger=recordUsage(ledger,'openai','model',u,price,'job',{paperId:'a',questionId:'one'});
 ledger=recordUsage(JSON.parse(JSON.stringify(ledger)),'openai','model',u,price,'continue',{paperId:'a',questionId:'one'});
 ledger=recordUsage(ledger,'openai','model',null,price,'other',{paperId:'b',questionId:'two'});
 expect(ledger.totals.total).toBe(300);
 expect(ledger.papers?.['"a"']).toMatchObject({total:200,requests:2});
 expect(ledger.questions?.['"one"']).toEqual(ledger.papers?.['"a"']);
 expect(ledger.papers?.['"b"']?.unknown).toBe(1);
 expect(scopedUsage(undefined)).toBe('개별 기록 없음');
 expect(remainingBudget(ledger,500,1)).toContain('200 / 500');
 expect(remainingBudget(ledger,0,1)).toContain('미확인분 제외');
});

it('separates mixed billing modes within the same paper, preserving unknown historic requests',async()=>{
 const {billingBrief,providerBill}=await import('./ai-usage');
 const u=readUsage({input_tokens:100,output_tokens:100}),price={inputUsdPerMillion:1,outputUsdPerMillion:2};
 let l=recordUsage(undefined,'codex','m',u,undefined,'1',{paperId:'a'});
 l=recordUsage(l,'openai','m',u,price,'2',{paperId:'a'});
 l=recordUsage(l,'openai','m',null,price,'3',{paperId:'a'});
 const c=l.papers!['"a"'];expect(billingBrief(c)).toBe('API 추정 $0.0003 · API 비용 미확인 1회 · Codex 요청 1회');
 expect(providerBill(l,'openai')).toBe('API 추정 $0.0003 · API 비용 미확인 1회');
 expect(billingBrief({...c,requests:4})).toContain('제공자 미분류 1회');
});
