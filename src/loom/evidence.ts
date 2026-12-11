import { tokens, type ResearchPaper } from './domain';
export interface ComparisonSource { text:string; scope:string; pages:{page:number;text:string}[] }
export const RELATION_SCHEMA={type:'object',properties:{kind:{type:'string',enum:['supports','contradicts','extends','unknown']},reason:{type:'string',description:'Explain how paper A relates to paper B, matching conditions and limitations, entirely in Korean Hangul sentences. Preserve technical terms in English. Do not write Chinese prose.',pattern:'^[^\u3400-\u9FFF]*[가-힣][^\u3400-\u9FFF]*$'},quoteA:{type:'string'},quoteB:{type:'string'}},required:['kind','reason','quoteA','quoteB'],additionalProperties:false};
export function comparisonSource(p:ResearchPaper, query:string, cap=30000):ComparisonSource {
    if(!Number.isSafeInteger(cap)||cap<0)throw new Error('비교 자료 길이는 0 이상의 정수로 지정하세요. 0은 색인 전체입니다.');
    const pages=p.pdfIndex?.pages || [];
    if(!pages.length)return {text:p.abstract||'',scope:'초록만',pages:[]};
    if(cap===0)return {text:pages.map(page=>`PDF p.${page.page}:\n${page.text}`).join('\n\n'),scope:`색인된 원문 전체 ${pages.length}/${p.pdfIndex!.totalPages}페이지${p.pdfIndex!.truncated?' · 색인이 일부 범위임':''}`,pages};
    const terms=new Set(tokens(query));
    const selected=pages.map(page=>{
        const hits=tokens(page.text).reduce((score,t)=>score+(terms.has(t)?1:0),0);
        // Continued reference lists often repeat every search term. They must
        // not displace the article's abstract and experimental findings.
        const citationYears=(page.text.match(/\b(?:19|20)\d{2}\b/g)||[]).length;
        const referenceHeavy=citationYears>=8||/^\s*(?:references|bibliography)\s*$/im.test(page.text);
        return {page,score:referenceHeavy?hits*0.1:hits};
    }).sort((a,b)=>b.score-a.score||a.page.page-b.page.page);
    const included:{page:number;text:string}[]=[];let length=0;
    const opening=pages.find(p=>p.page===1);
    if(opening&&cap>=2000){const text=opening.text.slice(0,Math.min(4000,Math.floor(cap/3)));included.push({...opening,text});length=text.length+30;}
    for(const {page} of selected){
        if(included.some(p=>p.page===page.page))continue;
        const room=cap-length;if(room<100)break;
        const text=page.text.slice(0,Math.min(room-30,6000));included.push({...page,text});length+=text.length+30;
    }
    included.sort((a,b)=>a.page-b.page);
    return {text:included.map(page=>`PDF p.${page.page}:\n${page.text}`).join('\n\n'),scope:`색인된 원문 ${included.length}/${p.pdfIndex!.totalPages}페이지에서 최대 ${cap}자 · 일부 범위`,pages:included};
}
