import { StringDecoder } from 'node:string_decoder';
import { http, HttpError } from './network';

export async function streamOpenAIResponse(url:string,signal:AbortSignal,headers:Record<string,string>,body:object,preview:(text:string)=>void){
    const decoder=new StringDecoder('utf8');
    let pending='',answer='',complete:any;
    const parse=(text:string)=>{
        pending+=text;
        let end:number;
        while((end=pending.indexOf('\n'))>=0){
            const line=pending.slice(0,end).trimEnd();
            pending=pending.slice(end+1);
            if(!line.startsWith('data:'))continue;
            const data=line.slice(5).trim();
            if(!data||data==='[DONE]')continue;
            const event=JSON.parse(data);
            if(event.type==='response.output_text.delta'&&typeof event.delta==='string'){
                answer+=event.delta;
                preview(answer);
            }else if(event.type==='response.completed'||event.type==='response.incomplete')complete=event.response;
            else if(event.type==='error'||event.type==='response.failed')throw new Error('AI가 답변 생성을 중단했습니다.');
        }
    };
    const result=await http(url,signal,{method:'POST',headers,body:JSON.stringify({...body,stream:true}),timeoutMs:150000,onData:chunk=>parse(decoder.write(chunk))});
    if(result.status!==200)throw new HttpError(result.status);
    parse(decoder.end()+'\n');
    if(!complete)throw new Error('AI 답변 수신이 완료되기 전에 연결이 끊겼습니다.');
    return complete;
}
