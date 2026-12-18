import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {codexExecutable,codexEnvironment} from './codex';
export interface AccountUsage {at:string;limits:{id:string;windows:{usedPercent:number;minutes:number;resetsAt?:number}[];credits?:string}[];lifetimeTokens?:number;errors:string[]}
export interface MonthlyCodexUsage {at:string;used:number;limit:number;estimatedUsdUsed?:number;estimatedUsdLimit?:number}
export const CODEX_USAGE_HELP='https://help.openai.com/en/articles/20001478-reviewing-work-and-codex-usage-and-using-personal-analytics-in-chatgpt-desktop';
export function parseMonthlyCodexUsage(input:string,at=new Date().toISOString()):MonthlyCodexUsage{
 const normalized=input.normalize('NFKC');
 const credits=normalized.match(/([\d,]+)\s+of\s+([\d,]+)\s+credits\s+used\b/i)
   ?? normalized.trim().match(/^([\d,]+)\s*\/\s*([\d,]+)(?:\s*크레딧(?:\s*사용)?)?$/);
 const number=(value:string|undefined)=>value===undefined?NaN:Number(value.replace(/,/g,''));
 const used=number(credits?.[1]),limit=number(credits?.[2]);
 if(!Number.isSafeInteger(used)||used<0||!Number.isSafeInteger(limit)||limit<=0)
   throw new Error('월간 사용 크레딧과 전체 한도를 입력하세요. 예를 들어 800 / 2000입니다.');
 const usd=normalized.match(/\$([\d,]+(?:\.\d{1,2})?)\s+of\s+\$([\d,]+(?:\.\d{1,2})?)\s+used\b/i);
 const estimatedUsdUsed=number(usd?.[1]),estimatedUsdLimit=number(usd?.[2]);
 return {at,used,limit,...(Number.isFinite(estimatedUsdUsed)&&estimatedUsdLimit>0&&Number.isFinite(estimatedUsdLimit)?{estimatedUsdUsed,estimatedUsdLimit}:{})};
}
export function monthlyCodexQuota(snapshot?:MonthlyCodexUsage,brief=false):string{
 if(!snapshot)return brief?'':'월간 한도 · 기록 없음';
 const remaining=Math.round(Math.max(0,1-snapshot.used/snapshot.limit)*100);
 const at=new Date(snapshot.at).toLocaleString([], {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
 const status=`월간 한도 ${remaining}% 남음`;
 if(brief)return `${status} (${at} 기록)`;
 const estimate=snapshot.estimatedUsdUsed===undefined||snapshot.estimatedUsdLimit===undefined?''
   :` · 예상 $${snapshot.estimatedUsdUsed.toFixed(2)} / $${snapshot.estimatedUsdLimit.toFixed(2)} 사용`;
 return `${status} · ${snapshot.used.toLocaleString()} / ${snapshot.limit.toLocaleString()} 크레딧 사용${estimate} · ${at} 수동 기록`;
}
export function quotaNeedsRefresh(snapshot:AccountUsage|undefined,now=Date.now()):boolean{
 if(!snapshot)return true;
 const readAt=Date.parse(snapshot.at);
 if(!Number.isFinite(readAt)||now>=readAt+5*60*1000)return true;
 return snapshot.limits.some(limit=>limit.windows.some(w=>w.resetsAt!==undefined&&readAt<w.resetsAt*1000&&w.resetsAt*1000<=now));
}
export function parseAccountUsage(rate:any,usage:any,errors:string[]=[]):AccountUsage{
 const result:AccountUsage={at:new Date().toISOString(),limits:[],errors};
 const buckets=rate?.rateLimitsByLimitId&&Object.keys(rate.rateLimitsByLimitId).length?Object.entries(rate.rateLimitsByLimitId):rate?.rateLimits?[[rate.rateLimits.limitId||'codex',rate.rateLimits]]:[];
 for(const [id,raw] of buckets as [string,any][]){const windows=[];for(const w of [raw?.primary,raw?.secondary])if(w&&Number.isFinite(w.usedPercent)&&w.usedPercent>=0&&Number.isFinite(w.windowDurationMins)&&w.windowDurationMins>0)windows.push({usedPercent:w.usedPercent,minutes:w.windowDurationMins,...(Number.isFinite(w.resetsAt)?{resetsAt:w.resetsAt}:{})});
  const credits=raw?.credits;const balance=typeof credits?.balance==='string'||typeof credits?.balance==='number'?String(credits.balance):undefined;
  if(windows.length||balance!==undefined)result.limits.push({id:raw.limitName||String(id),windows,...(credits?.unlimited===true?{credits:'제한 없음'}:balance!==undefined?{credits:balance}:{})});
 }
 if(Number.isSafeInteger(usage?.summary?.lifetimeTokens)&&usage.summary.lifetimeTokens>=0)result.lifetimeTokens=usage.summary.lifetimeTokens;
 return result;
}
function remainingQuota(window:AccountUsage['limits'][number]['windows'][number]):string{
 const {minutes,usedPercent}=window;
 const duration=minutes%1440===0?minutes/1440+'일':minutes%60===0?minutes/60+'시간':minutes+'분';
 const remaining=Math.max(0,100-usedPercent).toLocaleString();
 return `${duration} 한도 ${remaining}% 남음`;
}
export function accountUsageBrief(snapshot?:AccountUsage):string {
 const parts=snapshot?.limits.flatMap(limit=>limit.windows.map(w=>(snapshot.limits.length>1?limit.id+' ':'')+remainingQuota(w)))??[];
 if(!parts.length)return 'Codex 계정 한도 미확인';
 return 'Codex 계정 · '+parts.join(' · ')+' · '+new Date(snapshot!.at).toLocaleString([], {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+' 조회';
}
export function accountUsageSummary(snapshot:AccountUsage|undefined){
 if(!snapshot)return '계정 전체 한도·잔여 크레딧 미확인';
 const parts:string[]=[];for(const limit of snapshot.limits){for(const w of limit.windows){parts.push(`${limit.id} ${remainingQuota(w)}${w.resetsAt?' · 한도 초기화 '+new Date(w.resetsAt*1000).toLocaleString():''}`);}if(limit.credits!==undefined)parts.push(`${limit.id} 잔여 크레딧 ${limit.credits}`);}
 if(snapshot.lifetimeTokens!==undefined)parts.push(`계정 누적 ${snapshot.lifetimeTokens.toLocaleString()} 토큰`);
 if(!parts.length)parts.push('계정 사용량 미제공');if(snapshot.errors.length)parts.push('일부 계정 정보 확인 실패');parts.push(`계정 조회 ${new Date(snapshot.at).toLocaleString()} · 다른 작업에서 사용한 양도 포함`);return parts.join(' · ');
}
/** Only two read RPCs. No thread creation, inference, credential reads or credit consumption. */
export async function readCodexAccountUsage(path:string,signal:AbortSignal):Promise<AccountUsage>{
 signal.throwIfAborted();const binary=await codexExecutable(path);signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const child=spawn(binary,['--no-daemon','app-server','--listen','stdio://','-c','mcp_servers={}'],{cwd:tmpdir(),env:codexEnvironment(),shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
  let pending='',bytes=0,done=false,rate:any,usage:any;const errors:string[]=[],received=new Set<number>();
  const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);child.kill('SIGKILL');if(error)reject(error);else resolve(parseAccountUsage(rate,usage,errors));};
  const abort=()=>finish(new DOMException('계정 사용량 조회 취소','AbortError')),timer=setTimeout(()=>finish(new Error('계정 사용량 조회 시간이 초과됐습니다.')),20000);
  signal.addEventListener('abort',abort,{once:true});
  const send=(message:unknown)=>child.stdin.write(JSON.stringify(message)+'\n');
  child.stdout.setEncoding('utf8');child.stdout.on('data',(chunk:string)=>{bytes+=Buffer.byteLength(chunk);if(bytes>1024*1024){finish(new Error('계정 조회 응답 크기를 초과했습니다.'));return;}pending+=chunk;let end;while((end=pending.indexOf('\n'))>=0){const line=pending.slice(0,end);pending=pending.slice(end+1);if(!line.trim())continue;let e:any;try{e=JSON.parse(line);}catch{finish(new Error('계정 조회 응답 형식을 확인하지 못했습니다.'));return;}
   if(e.id===1){if(e.error){finish(new Error('설치된 GPT 연결 도구에서 계정 조회를 지원하지 않습니다.'));return;}send({method:'initialized',params:{}});send({method:'account/rateLimits/read',id:2});send({method:'account/usage/read',id:3});}
   if(e.id===2||e.id===3){if(e.error)errors.push(e.id===2?'계정 한도 미제공':'계정 누적 토큰 미제공');else if(e.id===2)rate=e.result;else usage=e.result;received.add(e.id);if(received.size===2){finish();return;}}
   if(e.method&&e.id!==undefined&&![1,2,3].includes(e.id))send({id:e.id,error:{code:-32601,message:'Read-only account usage client'}});
  }});
  child.stderr.on('data',()=>{});child.stdin.on('error',()=>{if(!done)finish(new Error('계정 조회 연결이 종료됐습니다.'));});child.on('error',()=>finish(new Error('GPT 연결 도구를 실행하지 못했습니다.')));child.on('close',()=>{if(!done)finish(new Error('계정 조회가 완료되기 전에 연결이 종료됐습니다.'));});
  send({method:'initialize',id:1,params:{clientInfo:{name:'paper_loom',title:'Paper Loom',version:'0.3.1'}}});if(signal.aborted)abort();
 });
}
