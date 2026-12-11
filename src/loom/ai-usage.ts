import type {AiPrice} from './ai-budget';
export interface TokenUsage {input:number;output:number;cached:number;cacheWrite:number;total:number}
type UsageKind = 'api' | 'codex' | 'local';
const kindOf=(provider:string):UsageKind=>provider==='codex'?'codex':['local','remote-mcp'].includes(provider)?'local':'api';
export interface UsageCount {byKind?:Partial<Record<UsageKind,{requests:number;missing:number}>>;requests:number;unknown:number;input:number;output:number;cached:number;total:number;estimatedUsd:number;unpriced:number}
export interface UsageScope {paperId?:string;questionId?:string}
export interface UsageLedger {papers?:Record<string,UsageCount>;questions?:Record<string,UsageCount>;since:string;totals:UsageCount;models:Record<string,UsageCount>;last:{provider:string;model:string;at:string;jobId:string;count:UsageCount}}
const empty=():UsageCount=>({requests:0,unknown:0,input:0,output:0,cached:0,total:0,estimatedUsd:0,unpriced:0});
const count=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>=0?Number(x):null;
export function readUsage(raw:any,provider='standard'):TokenUsage|null{
 if(!raw)return null;
 const input=count(raw.input_tokens??raw.prompt_tokens),output=count(raw.output_tokens??raw.completion_tokens);
 if(input===null||output===null)return null;
 const cached=count(raw.input_tokens_details?.cached_tokens??raw.prompt_tokens_details?.cached_tokens??raw.cached_input_tokens??raw.cache_read_input_tokens)??0;
 const cacheWrite=count(raw.input_tokens_details?.cache_write_tokens??raw.cache_creation_input_tokens)??0;
 const allInput=provider==='anthropic'?input+cached+cacheWrite:input;
 if(!Number.isSafeInteger(allInput+output)||cached+cacheWrite>allInput)return null;
 return {input:allInput,output,cached,cacheWrite,total:allInput+output};
}
export function recordUsage(previous:UsageLedger|undefined,provider:string,model:string,usage:TokenUsage|null,price:AiPrice|undefined,jobId:string,scope:UsageScope={}):UsageLedger{
 const at=new Date().toISOString(),ledger:UsageLedger=previous||{since:at,totals:empty(),models:{},last:{provider,model,at,jobId,count:empty()}};
 const key=JSON.stringify([provider,model]);ledger.models[key]||=empty();
 if(ledger.last.jobId!==jobId)ledger.last={provider,model,at,jobId,count:empty()};
 ledger.last.at=at;ledger.last.provider=provider;ledger.last.model=model;
 const cachePriceValid=(n:number|undefined)=>Number.isFinite(n)&&n!>=0;
 const kind=kindOf(provider);
 const priced=kind==='api'&&price&&[price.inputUsdPerMillion,price.outputUsdPerMillion].every(x=>Number.isFinite(x)&&x>=0);
 const targets=[ledger.totals,ledger.models[key],ledger.last.count];
 for(const [group,id] of [['papers',scope.paperId],['questions',scope.questionId]] as const){
  if(!id)continue;
  const bucket=ledger[group]??={};
  targets.push(bucket[JSON.stringify(id)]??=empty());
 }
 for(const target of targets){
  const kinds=target.byKind??={};
  const group=kinds[kind]??={requests:0,missing:0};
  group.requests++;
  target.requests++;
  if(!usage){group.missing++;target.unknown++;continue;}
  target.input+=usage.input;target.output+=usage.output;target.cached+=usage.cached;target.total+=usage.total;
  // Standard input prices do not establish cache read/write charges. Do not fabricate a bill.
  if(priced&&(!usage.cached||cachePriceValid(price!.cachedInputUsdPerMillion))&&(!usage.cacheWrite||cachePriceValid(price!.cacheWriteUsdPerMillion)))target.estimatedUsd+=((usage.input-usage.cached-usage.cacheWrite)*price!.inputUsdPerMillion+usage.cached*(price!.cachedInputUsdPerMillion??0)+usage.cacheWrite*(price!.cacheWriteUsdPerMillion??0)+usage.output*price!.outputUsdPerMillion)/1e6;
  else if(kind==='api'){target.unpriced++;group.missing++;}
 }
 return ledger;
}
export function usageSummary(ledger:UsageLedger|undefined,budget=0):string{
 if(!ledger)return 'AI 사용량 · 아직 기록된 요청 없음';
 const f=(n:number)=>n.toLocaleString(),last=ledger.last.count,total=ledger.totals;
 const parts=[`${ledger.last.provider} · ${ledger.last.model||'기본 모델'}`,`최근 AI 작업 · 입력 ${f(last.input)} / 출력 ${f(last.output)} · ${last.unknown?'확인된 합계':'합계'} ${f(last.total)} 토큰 · ${last.requests}회`, `${total.unknown?'확인된 누적':'누적'} ${f(total.total)} 토큰 (${total.requests}회)`, `기록 시작 ${ledger.since.slice(0,10)}`];
 if(last.cached)parts.push(`최근 AI 입력 중 캐시 ${f(last.cached)}`);
 if(total.unknown)parts.push(`사용량 미제공 ${total.unknown}회 · 누적에서 제외`);
 if(total.estimatedUsd)parts.push(`설정 단가로 계산한 누적 비용 $${total.estimatedUsd.toFixed(6)} · 실제 청구액 아님`);
 if(total.unpriced)parts.push(`비용 미확인 ${total.unpriced}회`);
 if(budget>0)parts.push(`사용자 기준 ${f(budget)} 토큰의 ${(100*total.total/budget).toFixed(1)}%${total.unknown?' (확인된 사용량만)':''}`);
 return parts.join(' · ');
}

export function scopedUsage(count?:UsageCount):string {
 if(!count)return '개별 기록 없음';
 return [`입력 ${count.input.toLocaleString()} · 출력 ${count.output.toLocaleString()} · 합계 ${count.total.toLocaleString()} 토큰 (${count.requests}회)`,
  count.estimatedUsd>0?`추정 $${count.estimatedUsd.toFixed(6)}`:'',count.unpriced?`단가 미확인 ${count.unpriced}회`:'',
  count.unknown?`사용량 미제공 ${count.unknown}회 제외`:''].filter(Boolean).join(' · ');
}
export function remainingBudget(ledger:UsageLedger|undefined,tokens=0,usd=0):string{
 const c=ledger?.totals,parts:string[]=[];
 if(tokens>0)parts.push(`토큰 예산 잔여 ${Math.max(0,tokens-(c?.total||0)).toLocaleString()} / ${tokens.toLocaleString()}`);
 if(usd>0)parts.push(`비용 예산 잔여 약 $${Math.max(0,usd-(c?.estimatedUsd||0)).toFixed(2)} / $${usd.toFixed(2)}`);
 if(parts.length&&(c?.unknown||(usd>0&&c?.unpriced)))parts.push('미확인분 제외 · 실제 잔여량은 더 적을 수 있음');
 return parts.join(' · ');
}

export function billingBrief(c:UsageCount|undefined, legacyKind?:UsageKind):string {
 if(!c)return '기록 없음';
 const groups=c.byKind||{}, parts:string[]=[];
 const legacy=c.requests-Object.values(groups).reduce((n,g)=>n+g.requests,0);
 const requests=(kind:UsageKind)=>(groups[kind]?.requests||0)+(legacyKind===kind?legacy:0);
 const api=requests('api');
 const missing=legacyKind==='api'&&legacy ? c.unpriced+c.unknown : groups.api?.missing||0;
 if(api||c.estimatedUsd>0){
  if(api>missing||c.estimatedUsd>0)parts.push('API 추정 $'+c.estimatedUsd.toFixed(6).replace(/(\.\d{2}\d*?)0+$/,'$1'));
  if(missing)parts.push('API 비용 미확인 '+missing+'회');
 }
 if(requests('codex'))parts.push('Codex 요청 '+requests('codex')+'회');
 if(requests('local'))parts.push('로컬 요청 '+requests('local')+'회');
 if(legacy&&!legacyKind)parts.push('제공자 미분류 '+legacy+'회');
 return parts.join(' · ')||'기록 없음';
}
export function historicalUsageKind(ledger?:UsageLedger):UsageKind|undefined {
 const kinds=new Set(Object.keys(ledger?.models||{}).map(key=>kindOf(JSON.parse(key)[0])));
 return kinds.size===1?[...kinds][0]:undefined;
}
export function providerBill(ledger:UsageLedger|undefined,provider:string):string {
 const total=empty();
 for(const [key,count] of Object.entries(ledger?.models||{})){
  if(JSON.parse(key)[0]!==provider)continue;
  total.requests+=count.requests;total.estimatedUsd+=count.estimatedUsd;
  total.unpriced+=count.unpriced;total.unknown+=count.unknown;
 }
 return total.requests?billingBrief(total,kindOf(provider)):'기록 없음';
}
