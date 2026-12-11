import {setTimeout as delay} from 'node:timers/promises';
import {json} from './network';

/** Public list endpoint: one request/second, one concurrent request. No automatic retries. */
export function createCrossrefQuery(fetch:(url:string,signal:AbortSignal)=>Promise<any>=json,wait:(ms:number,signal:AbortSignal)=>Promise<void>=async(ms,signal)=>{await delay(ms,undefined,{signal});},now:()=>number=()=>Date.now()){
 let last=-Infinity,tail=Promise.resolve();
 return (url:string,signal:AbortSignal):Promise<any>=>{
  signal.throwIfAborted();
  const request=tail.then(async()=>{
   signal.throwIfAborted();const pause=Math.max(0,1100-(now()-last));
   if(pause)await wait(pause,signal);
   signal.throwIfAborted();last=now();return fetch(url,signal);
  });
  tail=request.then(()=>{},()=>{});return request;
 };
}
export const crossrefQuery=createCrossrefQuery();
