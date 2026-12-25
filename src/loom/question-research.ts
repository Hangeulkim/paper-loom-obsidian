import {canonicalDoi,samePaper,type ResearchPaper} from './domain';
import {HttpError,HttpTimeoutError} from './network';

export interface QuestionWebSource {title:string;url:string;snippet:string;authors?:string[];year?:number;doi?:string}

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

export type EvidenceScope='paper'|'library'|'external';

export function questionScope(question:string,enabled=true,forceExternal=false):EvidenceScope{
    const q=question.normalize('NFKC').trim();
    const paperOnly=/(?:이|현재|해당|본)\s*논문(?:의\s*원문)?만|원문만|(?:이|현재|해당)\s*논문\s*(?:안|내)에서만|첨부(?:한)?\s*(?:자료|파일|논문)만|(?:this paper|the article|attached files?) only|only (?:this|the) (?:paper|article)/i.test(q);
    if(paperOnly)return 'paper';
    const offline=/(?:검색|웹|인터넷|외부\s*자료|외부\s*검색).{0,12}(?:하지\s*마|안\s*하|없이|제외|쓰지\s*마|하지\s*말|말고|빼고|금지|안\s*해)|\b(?:without (?:web )?search|do not search|no web search|offline)\b/i.test(q);
    const library=/(?:내|저장한|저장된|보관함|라이브러리|내가\s*넣은)\s*(?:논문|자료|문헌|목록)|보관함에서|my (?:library|papers)/i.test(q);
    if(offline&&!library&&!/(?:웹|인터넷|외부|online|web)/i.test(q))return 'paper';
    if(!offline&&forceExternal)return 'external';
    if(library&&!/(?:웹|인터넷|외부|온라인|web|online)/i.test(q))return 'library';
    const direct=/(?:웹|인터넷|온라인|외부\s*자료).{0,16}(?:찾|검색|참고|비교|조사|포함|확인|알려)|검색(?:해|하|도|\s*좀|\s*부탁|\s*$)|(?:관련|외부|최신|후속|다른)\s*(?:자료|논문|연구|문헌|출처).{0,18}(?:찾|조사|알려|정리|추천)|\b(?:search (?:for|online|the web)|web search|look up|find sources|find (?:related |recent )?papers)\b/i.test(q);
    const broader=/(?:최신|요즘|최근|현재까지|후속|선행|다른|외부|관련|기존|상반된|반대되는|새로운)\s*(?:의\s*)?(?:연구|자료|논문|문헌|동향|근거|결과|학설|발견|보고|사례|데이터|버전)|반례|반박한|재현(?:됐|되었|됐나|된 연구)|연구\s*동향|지금도\s*(?:유효|맞)|이후에?\s*(?:밝혀|나온|발표)|설치법|설치\s*어떻게|최근에는|요즘은|\b(?:recent|latest|prior|previous|other|related|subsequent|follow-up)\s+(?:studies|papers|research|work|evidence|findings|literature)|\b(?:replicated|counterexamples?|state of the art)\b/i.test(q);
    if(!offline&&(direct||enabled&&broader))return 'external';
    if(library||broader)return 'library';
    if(/(?:이|그)\s*(?:결과|실험|수치|그림|표|차이|부분|논문)|논문\s*(?:내용|전체|분석|설명|정리)|\b(?:figures?|methods?|results?)\b/i.test(q))return 'paper';
    if(!q||/이\s*논문|저자|본문|캡션|원문|표\s*\d|그림|그래프|패널|[xy]축|실험|대조군|표본|통계|유의|요약|정리해|번역|재설명|다시\s*설명|(?:Fig(?:ure)?\.?|Table)\s*\d|this (?:paper|study)|summari[sz]e|translate/i.test(q))return 'paper';
    return 'library';
}
export function searchRequested(question:string,enabled:boolean):boolean{
    return questionScope(question,enabled)==='external';
}

export function foldedSources(title:string,body:string):string{
    if(!body.trim())return '';
    return '\n\n> [!cite]- '+title.replace(/[\r\n]+/g,' ')+'\n'+body.trim().split(/\r?\n/).map(line=>'> '+line).join('\n');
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
        const author=typeof row.firstAuthor==='string'?row.firstAuthor.trim().replace(/[\r\n\[\]]/g,' ').slice(0,120):'';
        const year=Number(row.year),doi=typeof row.doi==='string'?canonicalDoi(row.doi):'';
        return [{title,url:url.href,...(author?{authors:[author]}:{}),...(Number.isInteger(year)&&year>=1000&&year<=new Date().getFullYear()+1?{year}:{}),
            ...(/^10\.\d{4,9}\/[^\s<>]+$/.test(doi)?{doi}:{}),snippet:typeof (row.snippet??row.description)==='string'?(row.snippet??row.description).trim().slice(0,1500):''}];
    }).slice(0,limit);
}
export const webResultSchema={type:'object',properties:{results:{type:'array',items:{type:'object',properties:{url:{type:'string'},title:{type:'string'},snippet:{type:'string'},firstAuthor:{type:'string'},year:{type:'integer'},doi:{type:'string'}},required:['url','title','snippet','firstAuthor','year','doi'],additionalProperties:false}}},required:['results'],additionalProperties:false};

type Citation={publicationType?:string;authors?:string[];year?:number;title:string;url:string;doi?:string|null};
export function byline(p:Citation){
    const first=p.authors?.find(a=>a.trim())?.replace(/[\r\n\[\]]/g,' ').trim();
    return [first?'제1저자 '+first:'',p.year?String(p.year):''].filter(Boolean).join(' · ');
}
function key(url:string){
    try{
        const u=new URL(url);
        u.hash='';
        for(const k of [...u.searchParams.keys()])if(/^(utm_|fbclid$|gclid$)/i.test(k))u.searchParams.delete(k);
        return u.href.replace(/\/$/,'');
    }catch{return '';}
}
function matches(a:Citation,b:Citation){
    const doi=(p:Citation)=>canonicalDoi(p.doi||(/^https?:\/\/(?:dx\.)?doi.org\//i.test(p.url)?key(p.url):''));
    const x=doi(a),y=doi(b);
    if(x&&y&&x===y)return true;
    if(key(a.url)&&key(a.url)===key(b.url))return true;
    const norm=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const t=norm(a.title);
    if(x&&y&&x!==y){
        const preprint=(p:Citation)=>p.publicationType==='posted-content'||/^10\.(1101|21203)\//.test(doi(p));
        if(preprint(a)===preprint(b))return false;
        const names=(p:Citation)=>(p.authors?.[0]||'').toLowerCase().split(/[^\p{L}]+/u).filter(n=>n.length>=3);
        if(!names(a).some(n=>names(b).includes(n)))return false;
    }
    return t.length>=30&&t===norm(b.title)&&(!a.year||!b.year||Math.abs(a.year-b.year)<=2);
}
export function combineResults(current:ResearchPaper,lists:ResearchPaper[][],rows:QuestionWebSource[],limit:number){
    const papers:(ResearchPaper & {webExcerpt?:string})[]=[],web:QuestionWebSource[]=[];
    for(let i=0;i<Math.max(0,...lists.map(l=>l.length));i++){
        for(const list of lists){
            const item=list[i];
            if(!item||samePaper(current,item)||matches(current,item))continue;
            const prior=papers.find(v=>samePaper(v,item)||matches(v,item));
            if(!prior){papers.push({...item});continue;}
            if((prior.publicationType==='posted-content'||prior.doi?.startsWith('10.1101/'))&&item.publicationType!=='posted-content'&&!item.doi?.startsWith('10.1101/')){
                papers[papers.indexOf(prior)]={...item};
                continue;
            }
            prior.year ||= item.year;
            if(!prior.authors.some(Boolean))prior.authors=item.authors;
            prior.abstract ||= item.abstract;
        }
    }
    for(const row of rows){
        if(matches(current,row))continue;
        const paper=papers.find(v=>matches(v,row));
        if(paper){
            paper.year ||= row.year||0;
            if(!paper.authors.some(Boolean))paper.authors=row.authors||[];
            if(paper.abstract&&row.snippet&&!paper.abstract.includes(row.snippet))paper.webExcerpt ||= '웹 발췌 ('+row.url+') '+row.snippet;
            if(paper.abstract||!row.snippet)continue;
            // Keep the web evidence under its own URL when the catalog only has a title.
            papers.splice(papers.indexOf(paper),1);
            web.push({...row,authors:paper.authors,year:paper.year});
        }else{
            const prior=web.find(v=>matches(v,row));
            if(!prior){web.push({...row});continue;}
            prior.year ||= row.year;
            prior.authors ||= row.authors;
            if(!prior.snippet)prior.snippet=row.snippet;
        }
    }
    const selected=papers.slice(0,limit);
    for(const row of rows){
        const hit=papers.find(v=>matches(v,row));
        if(hit&&!selected.includes(hit)&&!web.some(v=>matches(v,row)))web.push({...row,authors:hit.authors,year:hit.year});
    }
    return {papers:selected,web};
}

export function academicScope(query:string,terms:string,question:string){
    const date=query.match(/\bafter:(\d{4})(-\d\d-\d\d)?/i);
    const fromYear=(date?Number(date[1])+(date[2]==='-12-31'?1:0):0)||Number(question.match(/((?:19|20)\d{2})\s*년?\s*(?:이후|부터)/)?.[1])||0;
    const cleaned=query.replace(/\bafter:\d{4}(?:-\d\d-\d\d)?/ig,'').trim()||query;
    const focus=terms.match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)?.slice(0,3).join(' ');
    return {query:cleaned,focus:focus||cleaned,fromYear};
}
