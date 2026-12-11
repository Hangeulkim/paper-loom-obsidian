import * as http from 'node:http';
import * as https from 'node:https';
export const DEFAULT_LOCAL_ENDPOINT='http://127.0.0.1:11434/v1/chat/completions';
// Large bounded string repetitions can exceed llama.cpp's grammar rule budget.
// Keep the full contract in the prompt; use an unbounded string grammar locally.
export function localOutputSchema(schema:Record<string,unknown>):Record<string,unknown>{
    function copy(value:unknown):unknown {
        if(Array.isArray(value))return value.map(copy);
        if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key,item])=>key!=='maxLength'||typeof item!=='number').map(([key,item])=>[key,copy(item)]));
        return value;
    }
    return copy(schema) as Record<string,unknown>;
}
export function localEndpoint(value=DEFAULT_LOCAL_ENDPOINT):URL {
    let url:URL;try{url=new URL(value);}catch{throw new Error('로컬 AI 서버의 연결 주소를 확인하세요.');}
    if(!['http:','https:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash)
        throw new Error('로컬 AI는 이 컴퓨터의 localhost, 127.0.0.1 또는 ::1 주소만 연결합니다. 원격 서비스는 호환 API를 선택하세요.');
    if(url.hostname==='localhost')url.hostname='127.0.0.1';
    return url;
}
export async function localJson(address:string,signal:AbortSignal,body?:unknown):Promise<any>{
    const url=localEndpoint(address);signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
        const req=(url.protocol==='https:'?https:http).request(url,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},signal},res=>{
            const chunks:Buffer[]=[];
            res.on('data',chunk=>chunks.push(Buffer.from(chunk)));
            res.on('error',reject);
            res.on('end',()=>{
                if(res.statusCode!==200){reject(new Error(`로컬 AI 서버 응답 ${res.statusCode} · 서버 주소와 설치된 모델 이름을 확인하세요. 그림 요청은 이미지 지원 모델이 필요합니다.`));return;}
                try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(new Error('로컬 AI 서버의 JSON 응답을 읽지 못했습니다. OpenAI 호환 서버인지 확인하세요.'));}
            });
        });
        req.on('error',error=>reject(signal.aborted?new DOMException('로컬 AI 요청 취소','AbortError'):error.message.startsWith('로컬 AI')?error:new Error('로컬 AI 서버에 연결하지 못했습니다. Ollama 또는 LM Studio 서버를 실행하고 연결 주소를 확인하세요.')));
        req.end(body===undefined?undefined:JSON.stringify(body));
    });
}
export async function localModels(endpoint:string,signal:AbortSignal):Promise<string[]>{
    const url=localEndpoint(endpoint);if(!/\/chat\/completions\/?$/.test(url.pathname))throw new Error('연결 주소는 /v1/chat/completions로 끝나야 모델 목록을 확인할 수 있습니다.');
    url.pathname=url.pathname.replace(/\/chat\/completions\/?$/,'/models');
    const result=await localJson(url.href,signal);if(!Array.isArray(result.data))throw new Error('로컬 모델 목록 형식을 확인하지 못했습니다.');
    return [...new Set<string>(result.data.map((x:any)=>x.id).filter((x:unknown)=>typeof x==='string'&&x.trim()))];
}
