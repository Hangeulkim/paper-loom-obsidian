import {HttpError,HttpTimeoutError} from './network';

export interface QuestionWebSource {title:string;url:string;snippet:string}

export class EuropePmcQuestionSearch {
    private resumeAt=0;

    async run<T>(signal:AbortSignal,search:(signal:AbortSignal)=>Promise<T>):Promise<T>{
        signal.throwIfAborted();
        if(Date.now()<this.resumeAt)throw new Error('최근 응답이 불안정해 이번 조회를 건너뛰었습니다.');
        const deadline=new AbortController();
        const timer=setTimeout(()=>deadline.abort(new HttpTimeoutError()),20000);
        const requestSignal=AbortSignal.any([signal,deadline.signal]);
        try{
            const result=await search(requestSignal);
            requestSignal.throwIfAborted();
            return result;
        }catch(error){
            signal.throwIfAborted();
            const failure=deadline.signal.aborted?deadline.signal.reason:error;
            if(failure instanceof HttpTimeoutError)this.resumeAt=Date.now()+30000;
            if(failure instanceof HttpError&&[429,502,503,504].includes(failure.status)){
                const now=Date.now();
                const value=failure.retryAfter?.trim()??'';
                const delay=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-now;
                this.resumeAt=now+(Number.isFinite(delay)&&delay>=0?delay:60000);
            }
            throw failure;
        }finally{clearTimeout(timer);}
    }
}

export function questionSearchWarning(source:'europepmc'|'crossref'|'web',error:unknown):string{
    const name={europepmc:'Europe PMC',crossref:'Crossref',web:'일반 웹'}[source];
    const detail=error instanceof HttpTimeoutError?'응답 시간 초과'
        :error instanceof HttpError&&[502,503,504].includes(error.status)?`서비스 일시 응답 불가 (HTTP ${error.status})`
        :error instanceof HttpError&&error.status===429?'검색처 요청 제한 (HTTP 429)'
        :error instanceof Error?error.message.replace(/[\r\n]+/g,' '):'검색 요청 실패';
    return `${name} · ${detail}`;
}

export function questionSearchStatus(warnings:readonly string[],hasResults:boolean):string{
    if(!warnings.length)return '';
    const lines=warnings.map(warning=>'- '+warning).join('\n');
    if(!hasResults)return '\n\n**검색 상태**\n\n'+lines;
    return '\n\n> [!info]- 일부 검색처 응답 없음\n'+lines.split('\n').map(line=>'> '+line).join('\n');
}

export function searchRequested(question:string,enabled:boolean):boolean{
    if(/(?:검색|웹|인터넷|외부\s*자료).{0,12}(?:하지\s*마|없이|제외|쓰지\s*마|하지\s*말)|(?:이|현재)\s*논문(?:의\s*원문)?만|\b(?:without (?:web )?search|do not search|no web search)\b/i.test(question))return false;
    return enabled||/검색|(?:관련|외부|최신)\s*(?:자료|논문|연구|문헌|출처).{0,18}(?:찾|조사|알려|정리|추천)|\b(?:search|look up|find sources|find (?:related |recent )?papers)\b/i.test(question);
}

export function webSources(rows:unknown,limit:number):QuestionWebSource[]{
    if(!Array.isArray(rows))throw new Error('웹 검색 결과 형식을 읽지 못했습니다.');
    const seen=new Set<string>();
    return rows.flatMap(row=>{
        if(typeof row?.url!=='string'||typeof row.title!=='string')return [];
        let url:URL;
        try{url=new URL(row.url);}catch{return [];}
        if(url.protocol!=='https:'||url.username||url.password||seen.has(url.href))return [];
        seen.add(url.href);
        const title=row.title.replace(/[\r\n\[\]]/g,' ').trim().slice(0,250)||url.hostname;
        return [{title,url:url.href,snippet:typeof (row.snippet??row.description)==='string'?(row.snippet??row.description).trim().slice(0,1500):''}];
    }).slice(0,limit);
}
export const webResultSchema={type:'object',properties:{results:{type:'array',items:{type:'object',properties:{url:{type:'string'},title:{type:'string'},snippet:{type:'string'}},required:['url','title','snippet'],additionalProperties:false}}},required:['results'],additionalProperties:false};
