export interface QuestionWebSource {title:string;url:string;snippet:string}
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
