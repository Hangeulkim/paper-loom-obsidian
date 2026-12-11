import {checkScope, samePaper, type Scope, type ResearchPaper} from './domain';

export interface WebSearchReport {
 papers:ResearchPaper[];
 links:{url:string;title:string;reason:string}[];
 checked:number;
 verified:number;
 duplicates:number;
 notice:string;
}
/** Search snippets discover URLs; only resolved publication metadata becomes a paper. */
export async function searchWebPapers(scope:Scope,signal:AbortSignal,
 call:(name:string,args:Record<string,unknown>)=>Promise<unknown>,
 resolve:(url:string,title:string,signal:AbortSignal)=>Promise<ResearchPaper>):Promise<WebSearchReport>{
 const s=checkScope(scope);signal.throwIfAborted();
 // The current server's auto/Bing results failed actual relevance checks.
 const raw=await call('web_search',{query:s.query,max_results:s.limit,region:'us-en',backend:'duckduckgo'});
 signal.throwIfAborted();
 if(!raw||typeof raw!=='object'||!Array.isArray((raw as any).results))throw new Error('웹 검색 결과 형식을 확인하지 못했습니다.');
 const report:WebSearchReport={papers:[],links:[],checked:0,verified:0,duplicates:0,notice:'웹 검색은 후보 주소를 찾습니다. 검색 문구를 초록으로 저장하지 않으며, 출판 정보로 확인되지 않은 페이지는 접속 링크로 남깁니다.'};
 const urls=new Set<string>();
 for(const item of (raw as any).results.slice(0,s.limit)){
  signal.throwIfAborted();
  if(!item||typeof item.url!=='string')continue;
  let url:URL;try{url=new URL(item.url);}catch{continue;}
  if(url.protocol!=='https:'||url.username||url.password)continue;
  url.hash='';if(urls.has(url.href)){report.duplicates++;continue;}urls.add(url.href);
  const title=typeof item.title==='string'?item.title:url.hostname;
  report.checked++;
  let paper:ResearchPaper;
  try{paper=await resolve(url.href,'',signal);}catch{signal.throwIfAborted();report.links.push({url:url.href,title,reason:'논문 정보 미확보 · 접속해서 확인'});continue;}
  if(!paper.title.trim()||!(/^10\.\d{4,9}\/\S+$/i.test((paper.doi||'').replace(/^https?:\/\/doi.org\//i,''))||paper.arxiv||(paper.authors.length&&paper.year&&paper.pdfUrl))){report.links.push({url:url.href,title,reason:'논문 식별정보 미확인 · 자동 등록 제외'});continue;}
  if(s.fromYear&&(!paper.year||paper.year<s.fromYear)){report.links.push({url:url.href,title:paper.title,reason:paper.year?'지정한 연도 범위 밖':'발행 연도 미확인'});continue;}
  if(report.papers.some(p=>samePaper(p,paper))){report.duplicates++;continue;}
  report.papers.push(paper);
 }
 if(s.latest)report.papers.sort((a,b)=>b.year-a.year);
 report.papers=report.papers.slice(0,s.limit);report.verified=report.papers.length;
 return report;
}
