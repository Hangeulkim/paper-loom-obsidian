import {OutputLimitError} from './partial-answer';
import {readFile} from 'node:fs/promises';
import {http} from './network';
import {localOutputSchema} from './local-ai';
import {readUsage,type TokenUsage} from './ai-usage';
export interface RemoteConfig {endpoint?:string;key:string;credentialPath?:string;model:string;maxOutputTokens:number;onUsage?:(usage:TokenUsage|null)=>Promise<void>}
export async function remoteCredentials(c:RemoteConfig){
 let endpoint=c.endpoint,key=c.key;
 if(c.credentialPath){let data:any;try{data=JSON.parse(await readFile(c.credentialPath,'utf8'));}catch{throw new Error('로컬 LLM 연결 정보 파일을 읽지 못했습니다.');}endpoint=data.url;key=data.token;}
 let url:URL;try{url=new URL(endpoint||'');}catch{throw new Error('MCP 서버 HTTPS 주소를 입력하세요.');}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||typeof key!=='string'||!key.trim())throw new Error('MCP 연결 주소와 인증 토큰을 확인하세요.');
 return {url:url.href,key};
}
export async function remoteClient(c:RemoteConfig,signal:AbortSignal){
 const {url,key}=await remoteCredentials(c);let id=0;
 const headers:Record<string,string>={Authorization:`Bearer ${key}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream','User-Agent':'paper-loom-llm-test/0.3.1'};
 async function rpc(method:string,params?:unknown,notification=false,s=signal):Promise<any>{
  const request:any={jsonrpc:'2.0',method,...(params===undefined?{}:{params})};if(!notification)request.id=++id;
  const response=await http(url,s,{method:'POST',body:JSON.stringify(request),headers,timeoutMs:35000});
  if(response.status < 200 || response.status >= 300) {
   throw new Error(`MCP 서버 연결 실패 (HTTP ${response.status}). 연결 주소와 서버 상태를 확인하세요.`);
  }
  const session=response.headers['mcp-session-id'];if(typeof session==='string')headers['Mcp-Session-Id']=session;
  const raw=response.bytes.toString('utf8');if(notification&&!raw.trim())return;
  let data:any;try{data=String(response.headers['content-type']).includes('text/event-stream')?raw.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>JSON.parse(x.slice(5))).find(x=>x.id===request.id):JSON.parse(raw);}catch{throw new Error('MCP 응답 형식을 읽지 못했습니다.');}
  if(!data||data.id!==request.id||data.error)throw new Error('MCP 요청을 처리하지 못했습니다.');return data.result;
 }
 const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'paper-loom',version:'0.3.1'}});headers['MCP-Protocol-Version']=init.protocolVersion;
 await rpc('notifications/initialized',undefined,true);
 return async(name:string,args:unknown,s=signal)=>{
  const result=await rpc('tools/call',{name,arguments:args},false,s);
  const raw=(result.content||[]).filter((x:any)=>x.type==='text').map((x:any)=>x.text).join('\n');
  // Never return server error text: it may contain request contents or credentials.
  if(result.isError)throw new Error('로컬 LLM 도구 요청 실패 · 모델·문맥 한도·서버 상태를 확인하세요.');
  try{return JSON.parse(raw);}catch{throw new Error('로컬 LLM 도구의 JSON 응답을 읽지 못했습니다.');}
 };
}
export async function remoteModels(c:RemoteConfig,signal:AbortSignal):Promise<any>{const call=await remoteClient(c,signal);return call('list_models',{});}
const pause=(signal:AbortSignal)=>new Promise<void>((resolve,reject)=>{signal.throwIfAborted();const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);};const abort=()=>{done();reject(new DOMException('요청 취소','AbortError'));};const timer=setTimeout(()=>{done();resolve();},1000);signal.addEventListener('abort',abort,{once:true});});
export async function askRemote(c:RemoteConfig,system:string,prompt:string,signal:AbortSignal,image?:Buffer,schema?:Record<string,unknown>):Promise<string>{
 const call=await remoteClient(c,signal);let job:string|undefined,terminal=false,recorded=false;
 try{
  const content:any[]=[{type:'text',text:prompt}];if(image)content.push({type:'image_url',image_url:{url:`data:image/png;base64,${image.toString('base64')}`}});
  let state=await call('generate',{model:c.model,system_prompt:system,messages:[{role:'user',content}],max_tokens:c.maxOutputTokens||undefined,temperature:.2,reasoning_mode:false,async_mode:true,...(schema?{response_format:{type:'json_schema',json_schema:{name:'paper_loom_result',strict:true,schema:localOutputSchema(schema)}}}:{})});
  job=state.job_id;
  // Server job lifetime is finite (currently 1200 s); the user's AbortSignal may stop it earlier.
  const deadline=Date.now()+1260000;
  let observationTimeouts=0;
  while(['running','queued','pending'].includes(state.status)){
   if(!job)throw new Error('로컬 LLM 작업 식별자가 없습니다.');if(Date.now()>deadline)throw new Error('로컬 LLM 서버 작업 대기 시간이 초과됐습니다.');
   await pause(signal);
   try{state=await call('get_job',{job_id:job});observationTimeouts=0;}
   catch(error){
    signal.throwIfAborted();
    // A transport timeout does not prove the asynchronous generation has stopped.
    // Re-observe the owned job, never submit another generation; bound failures.
    if(error instanceof Error&&error.name==='HttpTimeoutError'&&++observationTimeouts<=2)continue;
    throw error;
   }
  }
  terminal=true;const result=state.result;
  recorded=true;await c.onUsage?.(readUsage(result?.usage));
  if(state.status==='truncated'||result?.completed===false||result?.choices?.[0]?.finish_reason==='length')throw new OutputLimitError(result?.answer??result?.choices?.[0]?.message?.content??'');
  if(state.status!=='completed')throw new Error(state.error?.code==='context_length_exceeded'?'로컬 LLM 문맥 한도를 초과했습니다. 분석 원문·이전 대화 길이를 조절하세요. 원문을 임의로 잘라 처리하지 않았습니다.':'로컬 LLM 생성 실패 · 서버 상태와 모델을 확인하세요.');
  const answer=result?.answer??result?.choices?.[0]?.message?.content;if(typeof answer!=='string'||!answer.trim())throw new Error('로컬 LLM 답변이 비어 있습니다.');return answer;
 }finally{
  if(job&&!terminal){try{await call('cancel_job',{job_id:job},AbortSignal.timeout(10000));}catch{/* Keep the original error; cancellation cannot be independently guaranteed. */}}
  if(!recorded)await c.onUsage?.(null);
 }
}

export function remoteModelText(result:unknown):string{
 const data=result as {models?:unknown;data?:unknown}|null;
 const models=Array.isArray(result)?result:Array.isArray(data?.models)?data.models:Array.isArray(data?.data)?data.data:[];
 const lines=models.flatMap((model:unknown)=>{
  if(typeof model==='string')return model.trim()?[model]:[];
  if(!model||typeof model!=='object')return [];
  const m=model as {id?:unknown;name?:unknown;context_length?:unknown;capabilities?:{max_output_tokens?:unknown}};
  if(typeof m.id!=='string'||!m.id.trim())return [];
  return [`${m.id}${typeof m.name==='string'&&m.name?' · '+m.name:''}${typeof m.context_length==='number'&&Number.isSafeInteger(m.context_length)&&m.context_length>0?' · 현재 문맥 '+m.context_length.toLocaleString()+' 토큰':''}${typeof m.capabilities?.max_output_tokens==='number'&&Number.isSafeInteger(m.capabilities.max_output_tokens)&&m.capabilities.max_output_tokens>0?' · 최대 출력 '+m.capabilities.max_output_tokens.toLocaleString()+' 토큰':''}`];
 });
 return lines.join('\n')||'서버가 유효한 모델 목록을 제공하지 않았습니다.';
}
