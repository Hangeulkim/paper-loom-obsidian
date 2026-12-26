import {streamOpenAIResponse} from './response-stream';
import {OutputLimitError} from './partial-answer';
import {askRemote} from './remote-mcp';
import {researchSystem,SUMMARY_EVIDENCE,READING_SYSTEM} from './prompt-guide';
import {readUsage,type TokenUsage} from './ai-usage';
import { localJson, localEndpoint, localOutputSchema, DEFAULT_LOCAL_ENDPOINT } from './local-ai';
import { askCodex } from './codex';
import { askClaudeCode } from './claude-code';
import type {AnswerTiming} from './answer-timing';
import { json } from './network';
import type { ResearchPaper } from './domain';
export interface AiConfig {
    paperQuestion?:boolean;
    timing?:AnswerTiming;
    provider: 'openai' | 'anthropic' | 'codex' | 'claude-code' | 'compatible' | 'local' | 'remote-mcp';
    preview?:(text:string)=>void;
    credentialPath?: string;
    codexPath?: string;
    claudeCodePath?: string;
    codexEffort?: string;
    endpoint?: string;
    localEndpoint?: string;
    localReasoning?: string;
    model: string;
    key: string;
    maxOutputTokens: number;
    pdfMaxMb?:number;
    imageMaxMb?:number;
    onUsage?:(usage:TokenUsage|null)=>Promise<void>;
    reserveCost?:(inputTokens:number)=>Promise<number|void>;
}
export async function ask(config: AiConfig, prompt: string, signal: AbortSignal, pdf?: Buffer, image?: Buffer, schema?:Record<string,unknown>): Promise<string> {
    signal.throwIfAborted();
    for(const value of [config.pdfMaxMb??20,config.imageMaxMb??10])if(!Number.isFinite(value)||value<0)throw new Error('AI 첨부 크기 한도는 0 이상의 수입니다. 0은 사용자 제한 없음입니다.');
    if (!['codex','claude-code','local','remote-mcp'].includes(config.provider) && (!config.key.trim() || !config.model.trim()))
        throw new Error('설정에서 AI 제공자, 모델 이름, API 키를 지정하세요.');
    if (pdf && (config.pdfMaxMb??20)>0 && pdf.length > (config.pdfMaxMb??20) * 1024 * 1024)
        throw new Error('AI에 첨부할 PDF가 설정한 크기 한도를 초과했습니다. 설정에서 변경하거나 0(사용자 제한 없음)을 지정하세요.');
    if (image && (config.imageMaxMb??10)>0 && image.length > (config.imageMaxMb??10) * 1024 * 1024) throw new Error('선택 그림이 설정한 크기 한도를 초과했습니다. 설정에서 변경하거나 0(사용자 제한 없음)을 지정하세요.');
    const system = config.paperQuestion&&!schema?READING_SYSTEM:researchSystem(schema);
    if(config.provider==='remote-mcp'){
        if(!config.model.trim())throw new Error('로컬 LLM 모델 이름을 지정하세요.');
        if(pdf)throw new Error('로컬 LLM 연결은 PDF 텍스트 색인을 사용하세요.');
        return askRemote(config,system,prompt,signal,image,schema);
    }
    if (config.provider === 'codex') {
        if (pdf) throw new Error('ChatGPT 로그인 연결은 PDF 텍스트 색인이 필요합니다. 원문 색인을 먼저 만드세요.');
        return askCodex(config.codexPath || '', config.model, system, prompt, signal, image, schema,config.onUsage,config.codexEffort,false,config.timing,config.paperQuestion?config.preview:undefined);
    }
    if(config.provider==='claude-code'){
        if(pdf)throw new Error('Claude Code 연결에는 PDF 텍스트 색인이 필요합니다.');
        return askClaudeCode(config.claudeCodePath||'',config.model,system,prompt,signal,image,schema,config.onUsage);
    }
    if(config.provider==='local'){
        if(!config.model.trim())throw new Error('설정에서 설치된 로컬 모델 이름을 지정하세요.');
        if(pdf)throw new Error('로컬 AI 연결은 PDF 텍스트 색인을 사용하세요.');
        const endpoint=localEndpoint(config.localEndpoint||DEFAULT_LOCAL_ENDPOINT);
        const content:any[]=[{type:'text',text:prompt}];if(image)content.push({type:'image_url',image_url:{url:`data:image/png;base64,${image.toString('base64')}`}});
        const d=await localJson(endpoint.href,signal,{model:config.model,messages:[{role:'system',content:system},{role:'user',content}],max_tokens:config.maxOutputTokens||undefined,stream:false,...(config.localReasoning?.trim()?{reasoning_effort:config.localReasoning.trim()}:{}),...(schema?{response_format:{type:'json_schema',json_schema:{name:'paper_loom_result',strict:true,schema:localOutputSchema(schema)}}}: {})});
        await config.onUsage?.(readUsage(d.usage));
        const choice=d.choices?.[0];if(choice?.finish_reason==='length')throw new OutputLimitError(choice?.message?.content||'');
        if(typeof choice?.message?.content!=='string'||!choice.message.content.trim())throw new Error('로컬 AI의 텍스트 응답이 없습니다. 모델과 서버 상태를 확인하세요.');
        return choice.message.content;
    }
    if (config.provider === 'openai') {
        const content: any[] = [{ type: 'input_text', text: prompt }];
        if (image) content.push({type:'input_image',image_url:`data:image/png;base64,${image.toString('base64')}`});
        if (pdf)
            content.unshift({ type: 'input_file', filename: 'paper.pdf', file_data: `data:application/pdf;base64,${pdf.toString('base64')}` });
        let outputLimit=config.maxOutputTokens||undefined;
        if(config.reserveCost){const count=await json('https://api.openai.com/v1/responses/input_tokens',signal,{method:'POST',timeoutMs:150000,headers:{Authorization:`Bearer ${config.key}`,'Content-Type':'application/json'},body:JSON.stringify({model:config.model,instructions:system,input:[{role:'user',content}]})});signal.throwIfAborted();await config.reserveCost(count.input_tokens);signal.throwIfAborted();}
        const url='https://api.openai.com/v1/responses';
        const headers={Authorization:`Bearer ${config.key}`,'Content-Type':'application/json'};
        const body={model:config.model,instructions:system,input:[{role:'user',content}],max_output_tokens:outputLimit,store:false};
        const d=config.preview?await streamOpenAIResponse(url,signal,headers,body,config.preview)
            :await json(url,signal,{method:'POST',timeoutMs:150000,headers,body:JSON.stringify(body)});
        await config.onUsage?.(readUsage(d.usage));
        const text = (d.output || []).filter((o: any) => o.type === 'message').flatMap((o: any) => o.content || []).filter((c: any) => c.type === 'output_text').map((c: any) => c.text).join('\n');
        if (d.status === 'incomplete') {
            const reason=d.incomplete_details?.reason;
            if (!reason || reason==='max_output_tokens')throw new OutputLimitError(text);
            throw new Error('AI 응답 중단 · '+reason);
        }
        if (!text)
            throw new Error('AI의 텍스트 응답이 없습니다.');
        return text;
    }
    if(config.provider==='compatible'){
        if(config.reserveCost)throw new Error('이 호환 API의 입력량 계산을 지원하지 않아 금액 한도를 적용한 생성 요청은 보내지 않았습니다. 서비스의 비용 제한을 설정하거나 Paper Loom 금액 한도를 0으로 변경하세요.');
        if(pdf)throw new Error('호환 API 연결은 PDF 텍스트 색인을 사용하세요.');
        let endpoint:URL;try{endpoint=new URL(config.endpoint||'');}catch{throw new Error('호환 API의 HTTPS 연결 주소를 입력하세요.');}
        if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw new Error('호환 API 연결 주소는 인증정보·쿼리가 없는 HTTPS 주소여야 합니다.');
        const content:any[]= [{type:'text',text:prompt}];if(image)content.push({type:'image_url',image_url:{url:`data:image/png;base64,${image.toString('base64')}`}});
        const d=await json(endpoint.href,signal,{method:'POST',timeoutMs:150000,headers:{Authorization:`Bearer ${config.key}`,'Content-Type':'application/json'},body:JSON.stringify({model:config.model,messages:[{role:'system',content:system},{role:'user',content}],max_tokens:config.maxOutputTokens||undefined,stream:false})});
        await config.onUsage?.(readUsage(d.usage));
        const choice=d.choices?.[0];if(choice?.finish_reason==='length')throw new OutputLimitError(choice?.message?.content||'');if(typeof choice?.message?.content!=='string'||!choice.message.content.trim())throw new Error('호환 API의 텍스트 응답이 없습니다.');return choice.message.content;
    }
    const content: any[] = [{ type: 'text', text: prompt }];
    if (image) content.push({type:'image',source:{type:'base64',media_type:'image/png',data:image.toString('base64')}});
    if (pdf)
        content.unshift({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.toString('base64') } });
    let maxTokens=config.maxOutputTokens;
    if(!maxTokens){
        const model=await json('https://api.anthropic.com/v1/models/'+encodeURIComponent(config.model),signal,{headers:{'x-api-key':config.key,'anthropic-version':'2023-06-01'}});
        maxTokens=model.max_tokens;
        if(!Number.isSafeInteger(maxTokens)||maxTokens<=0)throw new Error('Claude가 모델의 최대 출력량을 제공하지 않았습니다. 응답 토큰 한도를 직접 입력하세요.');
    }
    if(config.reserveCost){const count=await json('https://api.anthropic.com/v1/messages/count_tokens',signal,{method:'POST',timeoutMs:150000,headers:{'x-api-key':config.key,'anthropic-version':'2023-06-01','Content-Type':'application/json'},body:JSON.stringify({model:config.model,system,messages:[{role:'user',content}]})});signal.throwIfAborted();const limit=await config.reserveCost(count.input_tokens);if(typeof limit==='number')maxTokens=Math.min(limit,maxTokens);signal.throwIfAborted();}
    const d = await json('https://api.anthropic.com/v1/messages', signal, { method: 'POST', timeoutMs:150000, headers: { 'x-api-key': config.key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' }, body: JSON.stringify({ model: config.model, system, max_tokens: maxTokens, messages: [{ role: 'user', content }] }) });
    await config.onUsage?.(readUsage(d.usage,'anthropic'));
    const result = (d.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
    if (d.stop_reason === 'max_tokens')throw new OutputLimitError(result);
    if (!result)
        throw new Error('AI의 텍스트 응답이 없습니다.');
    return result;
}
export function summaryPrompt(p: ResearchPaper, scope: string): string { return `${SUMMARY_EVIDENCE}\n작업: 제공 자료를 아래 제목 순서대로 마크다운으로 요약한다. 먼저 연구 질문→방법→결과→한계를 확인하고 그 내용을 각 항목에 배치한다. 방법에는 대상, 조작/과제, 대조군, 측정, 분석을 구분한다. 결과에는 무엇과 비교한 값인지 명시한다. 연결할 개념은 실제 전문 용어를 나열하며 이것만으로 다른 논문과 같은 주장이라고 판단하지 않는다. 실질적인 내용이 있는 항목을 작성한다. JSON은 사용하지 않는다.\n논문: ${p.title}\n저자: ${p.authors.join(', ')}\n연도: ${p.year}\n분석 범위: ${scope}\n초록: ${p.abstract || '없음'}\n\n### 한 문장 요약\n### 연구 질문\n### 핵심 기여\n### 방법과 실험 조건 · 설계 이유\n### 결과\n### 저자의 해석과 근거\n### 한계\n### 연결할 개념\n순서로 정리하세요. PDF가 있으면 주요 주장마다 확인 가능한 페이지를 표시하세요. 해석에 필요한 자료가 빠졌다면 어떤 비교나 측정이 필요한지 한 곳에서 설명하세요.`; }
