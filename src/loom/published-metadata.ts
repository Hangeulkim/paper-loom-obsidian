import {canonicalDoi,type ResearchPaper} from './domain';
import {referenceIdentifier,resolvePaper,crossrefPaper} from './search-extra';
import {europePaper} from './search';
import {json} from './network';
export interface PublishedMetadata {paper:ResearchPaper;sourceUrl:string;matchedBy:'doi'|'arxiv'|'pdf-doi-title'|'pdf-title'|'pdf-arxiv-title'}
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function metadataMatch(expected:ResearchPaper,candidate:ResearchPaper,firstPage:string):PublishedMetadata['matchedBy']|null {
 if(expected.doi)return candidate.doi&&canonicalDoi(expected.doi)===canonicalDoi(candidate.doi)?'doi':null;
 if(expected.arxiv)return candidate.arxiv&&expected.arxiv.replace(/v\d+$/,'')===candidate.arxiv.replace(/v\d+$/,'')?'arxiv':null;
 const title=norm(expected.title);if(title.length<20||norm(candidate.title)!==title||!norm(firstPage).includes(title))return null;
 const arxiv=firstPage.match(/arXiv\s*:\s*((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)/i)?.[1];
 if(arxiv&&candidate.arxiv&&arxiv.replace(/v\d+$/,'')===candidate.arxiv.replace(/v\d+$/,''))return 'pdf-arxiv-title';
 const dois=(firstPage.match(/10\.\d{4,9}\/[A-Za-z0-9._;()/:+-]+/g)||[]).map(s=>canonicalDoi(s.replace(/[.,;]+$/,'')));
 const doi=canonicalDoi(candidate.doi||'');return doi&&dois.includes(doi)?'pdf-doi-title':'pdf-title';
}
export async function findPublishedMetadata(p:ResearchPaper,firstPage:string,signal:AbortSignal):Promise<PublishedMetadata|null>{
 const linkedId=referenceIdentifier(p.url||'').arxiv;
 if(!p.arxiv&&linkedId)p={...p,arxiv:linkedId};
 signal.throwIfAborted();
 const detected=norm(firstPage).includes(norm(p.title))?(firstPage.match(/10\.\d{4,9}\/[A-Za-z0-9._;()/:+-]+/g)||[]).map(s=>canonicalDoi(s.replace(/[.,;]+$/,''))):[];
 const detectedArxiv=norm(firstPage).includes(norm(p.title))?firstPage.match(/arXiv\s*:\s*((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)/i)?.[1]:undefined;
 const ids=p.arxiv?[`https://arxiv.org/abs/${p.arxiv}`]:p.doi?[p.doi]:[...(detectedArxiv?[`https://arxiv.org/abs/${detectedArxiv}`]:[]),...new Set(detected)];
 for(const identifier of ids){try{const candidate=await resolvePaper(identifier,p.title,signal),matchedBy=metadataMatch(p,candidate,firstPage);if(matchedBy&&matchedBy!=='pdf-title'){
   const result={paper:candidate,sourceUrl:candidate.arxiv?candidate.url:`https://api.crossref.org/works/${encodeURIComponent(canonicalDoi(candidate.doi||''))}`,matchedBy};
   if(candidate.abstract)return result;
   const extra=await europe(p,firstPage,signal,candidate.doi||undefined);return extra||result;
 }}catch{signal.throwIfAborted();}}
 const fromEurope=await europe(p,firstPage,signal);if(fromEurope)return fromEurope;
 // Never accept a merely similar title or choose between multiple exact matches.
 const url=`https://api.crossref.org/works?${new URLSearchParams({'query.title':p.title,rows:'10'})}`;
 try{const data=await json(url,signal);const matches=(data.message?.items||[]).map(crossrefPaper).map((candidate:ResearchPaper)=>({candidate,matchedBy:metadataMatch(p,candidate,firstPage)})).filter((m:{matchedBy:unknown})=>m.matchedBy);const unique=new Map<string,typeof matches[number]>();for(const m of matches)unique.set(canonicalDoi(m.candidate.doi||'')||m.candidate.id,m);if(unique.size===1){const m=[...unique.values()][0];return {paper:m.candidate,sourceUrl:url,matchedBy:m.matchedBy};}}catch{signal.throwIfAborted();}
 return null;
}
async function europe(p:ResearchPaper,firstPage:string,signal:AbortSignal,doi?:string):Promise<PublishedMetadata|null>{
 const query=doi||p.doi?`DOI:"${canonicalDoi(doi||p.doi||'')}"`:`TITLE:"${p.title.replace(/["\\]/g,' ')}"`;
 const url=`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${new URLSearchParams({query,format:'json',resultType:'core'})}`;
 try{const data=await json(url,signal);signal.throwIfAborted();const matches=(data.resultList?.result||[]).map(europePaper).map((candidate:ResearchPaper)=>({candidate,matchedBy:metadataMatch(p,candidate,firstPage)})).filter((m:{matchedBy:unknown})=>m.matchedBy);const unique=new Map<string,typeof matches[number]>();for(const m of matches)unique.set(canonicalDoi(m.candidate.doi||'')||m.candidate.id,m);if(unique.size===1){const m=[...unique.values()][0];return {paper:m.candidate,sourceUrl:url,matchedBy:m.matchedBy};}}catch{signal.throwIfAborted();}
 return null;
}
