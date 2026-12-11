import {canonicalDoi,type ResearchPaper} from './domain';
import {referenceIdentifier,resolvePaper} from './search-extra';
import {europePaper} from './search';
import {json} from './network';
export interface PublishedAbstract {paper:ResearchPaper;sourceUrl:string;matchedBy:'doi'|'arxiv'|'pdf-doi-title'}
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function verifiedAbstractMatch(expected:ResearchPaper,candidate:ResearchPaper,firstPage=''):PublishedAbstract['matchedBy']|null {
 if(!candidate.abstract?.trim())return null;
 if(expected.doi&&candidate.doi&&canonicalDoi(expected.doi)===canonicalDoi(candidate.doi))return 'doi';
 if(expected.arxiv&&candidate.arxiv&&expected.arxiv.replace(/v\d+$/,'')===candidate.arxiv.replace(/v\d+$/,''))return 'arxiv';
 if(expected.doi||expected.arxiv)return null;
 const title=norm(expected.title),doi=canonicalDoi(candidate.doi||'');
 const detected=(firstPage.match(/10\.\d{4,9}\/[A-Za-z0-9._;()/:+-]+/g)||[]).map(s=>canonicalDoi(s.replace(/[.,;]+$/,'')));
 return title.length>=20&&norm(candidate.title)===title&&norm(firstPage).includes(title)&&doi&&detected.includes(doi)?'pdf-doi-title':null;
}
export async function findPublishedAbstract(p:ResearchPaper,signal:AbortSignal):Promise<PublishedAbstract|null>{
 const linkedId=referenceIdentifier(p.url||'').arxiv;
 if(!p.arxiv&&linkedId)p={...p,arxiv:linkedId};
 signal.throwIfAborted();const first=p.pdfIndex?.pages.find(page=>page.page===1)?.text||'';
 const doi=p.doi||(!p.arxiv&&norm(first).includes(norm(p.title))?(first.match(/10\.\d{4,9}\/[A-Za-z0-9._;()/:+-]+/g)||[])[0]?.replace(/[.,;]+$/,''):undefined);
 const identifier=p.arxiv?`https://arxiv.org/abs/${p.arxiv}`:doi;
 if(identifier){try{const candidate=await resolvePaper(identifier,p.title,signal);const matchedBy=verifiedAbstractMatch(p,candidate,first);if(matchedBy)return {paper:candidate,sourceUrl:candidate.arxiv?candidate.url:`https://api.crossref.org/works/${encodeURIComponent(canonicalDoi(candidate.doi||''))}`,matchedBy};}catch{signal.throwIfAborted();}}
 // A title search is discovery only. Save its abstract only when the downloaded
 // paper's first page independently confirms both that title and the DOI.
 const query=doi?`DOI:"${canonicalDoi(doi)}"`:`TITLE:"${p.title.replace(/["\\]/g,' ')}"`;
 const params=new URLSearchParams({query,format:'json',resultType:'core'});
 try{const d=await json(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`,signal);signal.throwIfAborted();
  const matches=(d.resultList?.result||[]).map(europePaper).map((candidate:ResearchPaper)=>({candidate,matchedBy:verifiedAbstractMatch(p,candidate,first)})).filter((m:{matchedBy:unknown})=>m.matchedBy);
  const unique=new Map<string,{candidate:ResearchPaper;matchedBy:PublishedAbstract['matchedBy']}>();for(const m of matches)unique.set(canonicalDoi(m.candidate.doi||'')||m.candidate.id,m);
  if(unique.size===1){const m=[...unique.values()][0];return {paper:m.candidate,sourceUrl:`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`,matchedBy:m.matchedBy};}
 }catch{signal.throwIfAborted();}
 return null;
}
