import {setTimeout as delay} from 'node:timers/promises';
import {json,providerUnavailable} from './network';
import {crossrefPaper} from './search-extra';
import {canonicalDoi,type ResearchPaper} from './domain';
import type {MoonlightCitationCard} from './moonlight-citations';
const normalized=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
let last=0;
export interface CitationLookupSession {graphUnavailable?:boolean}
export type CitationResolution=ResearchPaper & {bibliographicMatch?:{cardId:string;sourceUrl:string;method:'title-year-first-author';checkedAt:string}};
export function bibliographicMatches(card:MoonlightCitationCard,items:any[]):ResearchPaper[]{
 const year=Number(card.year.match(/\b(?:18|19|20|21)\d{2}\b/)?.[0]||0),author=normalized(card.authors[0]||'');
 if(!year||!author||normalized(card.title).length<30)return [];
 const matches=new Map<string,ResearchPaper>();
 for(const item of items){const paper=crossrefPaper(item),first=item.author?.[0],family=normalized(first?.family||''),given=normalized(first?.given||''),initials=(first?.given||'').split(/[\s.-]+/).filter(Boolean).map((word:string)=>normalized(word)[0]||'').join('');
  if(!family||!given||!author.endsWith(family))continue;const prefix=author.slice(0,-family.length);
  if(!prefix||!(given.startsWith(prefix)||initials.startsWith(prefix)))continue;
  if(paper.year===year&&normalized(paper.title)===normalized(card.title)&&paper.doi&&/^10\.\d{4,9}\/\S+$/.test(paper.doi))matches.set(paper.doi,paper);
 }
 return [...matches.values()];
}
async function bibliographicResolution(card:MoonlightCitationCard,signal:AbortSignal):Promise<CitationResolution>{
 const params=new URLSearchParams({'query.title':card.title,rows:'20'}),url=`https://api.crossref.org/works?${params}`;
 const data=await json(url,signal);signal.throwIfAborted();const candidates=bibliographicMatches(card,Array.isArray(data.message?.items)?data.message.items:[]);
 if(candidates.length!==1)throw new Error(`출판 정보 일치 후보 ${candidates.length}편 · 제목·연도·첫 저자가 맞는 논문을 하나로 확인하지 못했습니다. 출처 링크에서 확인하세요.`);
 return {...candidates[0],source:'Crossref · 문라이트 출판 정보 일치 후보',bibliographicMatch:{cardId:card.semanticScholarId.toLowerCase()||card.url,sourceUrl:url,method:'title-year-first-author',checkedAt:new Date().toISOString()}};
}
export async function resolveCitationCard(card:MoonlightCitationCard,signal:AbortSignal,key='',session:CitationLookupSession={}):Promise<CitationResolution>{
 const id=card.semanticScholarId.toLowerCase();if(!id)return bibliographicResolution(card,signal);if(!/^[a-f0-9]{40}$/.test(id))throw new Error('인용 카드 식별자를 확인하세요.');
 if(session.graphUnavailable)return bibliographicResolution(card,signal);
 const wait=Math.max(0,1100-(Date.now()-last));if(wait)await delay(wait,undefined,{signal});signal.throwIfAborted();last=Date.now();
 const fields='title,authors,year,abstract,externalIds,openAccessPdf,citationCount,references.paperId';
 let data:any;try{data=await json(`https://api.semanticscholar.org/graph/v1/paper/${id}?fields=${fields}`,signal,key?{headers:{'x-api-key':key}}:{});}catch(error){signal.throwIfAborted();if(!providerUnavailable(error))throw error;session.graphUnavailable=true;return bibliographicResolution(card,signal);}
 signal.throwIfAborted();
 if(data.paperId?.toLowerCase()!==id||typeof data.title!=='string'||!normalized(card.title)||normalized(data.title)!==normalized(card.title))throw new Error('인용 카드와 조회된 논문 식별자·제목이 일치하지 않습니다. 출처 링크에서 확인하세요.');
 const doi=canonicalDoi(data.externalIds?.DOI);let pdfUrl:string|null=null;
 try{const u=new URL(data.openAccessPdf?.url);if(u.protocol==='https:'&&!u.username&&!u.password)pdfUrl=u.href;}catch{/* Manual source link remains usable. */}
 return {id:'s2:'+id,title:data.title.trim(),source:'Semantic Scholar · 문라이트 참고문헌',doi:/^10\.\d{4,9}\/\S+$/.test(doi)?doi:null,arxiv:typeof data.externalIds?.ArXiv==='string'?data.externalIds.ArXiv:null,authors:(Array.isArray(data.authors)?data.authors:[]).map((a:any)=>typeof a.name==='string'?a.name.trim():'').filter(Boolean),year:Number.isSafeInteger(data.year)&&data.year>0?data.year:0,abstract:typeof data.abstract==='string'?data.abstract:null,citekey:null,semanticScholarId:id,citationCount:Number.isSafeInteger(data.citationCount)&&data.citationCount>=0?data.citationCount:0,notePath:null,url:'https://www.semanticscholar.org/paper/'+id,pdfUrl,refs:(Array.isArray(data.references)?data.references:[]).map((r:any)=>r.paperId?.toLowerCase()).filter((value:unknown)=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value)).map((value:string)=>'s2:'+value)};
}
export function matchingCitationCards(cards:MoonlightCitationCard[],query:string,fromYear:number):MoonlightCitationCard[]{
 if(!Number.isSafeInteger(fromYear)||fromYear<0)throw new Error('시작 연도는 0 이상의 정수입니다.');
 const words=query.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean),seen=new Set<string>();
 return cards.filter(card=>{const text=(card.title+' '+card.abstractPreview).normalize('NFKC').toLowerCase(),year=Number(card.year.match(/\b(?:18|19|20|21)\d{2}\b/)?.[0]||0);if(seen.has(card.semanticScholarId||card.url)||!words.every(word=>text.includes(word))||(fromYear>0&&year<fromYear))return false;seen.add(card.semanticScholarId||card.url);return true;});
}
