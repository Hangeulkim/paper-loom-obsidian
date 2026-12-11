import {canonicalDoi,type ResearchPaper} from './domain';
import {crossrefQuery} from './crossref-request';

/** Fetch exact DOI bibliographic references, with no model use or title-based inference. */
export async function lookupCitationMetadata(paper:ResearchPaper,signal:AbortSignal){
 signal.throwIfAborted();const doi=canonicalDoi(paper.doi);
 if(!/^10\.\d{4,9}\/\S+$/.test(doi))return null;
 const url=`https://api.crossref.org/works/${encodeURIComponent(doi)}`,data=await crossrefQuery(url,signal);signal.throwIfAborted();
 if(canonicalDoi(data.message?.DOI)!==doi)throw new Error('참고문헌 조회 결과의 DOI가 다릅니다. 기존 연결을 유지합니다.');
 const references=Array.isArray(data.message?.reference)?data.message.reference:[];
 const refs=[...new Set<string>(references.map((r:{DOI?:unknown})=>typeof r?.DOI==='string'?canonicalDoi(r.DOI):'').filter((id:string)=>/^10\.\d{4,9}\/\S+$/.test(id)))].map(id=>'https://doi.org/'+id);
 return {refs,provider:'Crossref',url,at:new Date().toISOString(),count:refs.length};
}
