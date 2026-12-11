import {canonicalDoi} from './domain';
import {json} from './network';
export function europePdfUrls(doi:string,rows:any[]):string[]{
 const expected=canonicalDoi(doi);if(!/^10\.\d{4,9}\/\S+$/.test(expected))return [];
 const links=rows.filter(row=>canonicalDoi(row.doi||'')===expected).flatMap(row=>Array.isArray(row.fullTextUrlList?.fullTextUrl)?row.fullTextUrlList.fullTextUrl:[]);
 const urls=links.filter(link=>['OA','F'].includes(link.availabilityCode)&&link.documentStyle==='pdf').sort((a,b)=>Number(b.site==='Europe_PMC')-Number(a.site==='Europe_PMC')).flatMap(link=>{try{const u=new URL(link.url);return u.protocol==='https:'&&!u.username&&!u.password?[u.href]:[];}catch{return [];}});
 return [...new Set(urls)];
}
export async function findEuropeFullText(doi:string,signal:AbortSignal,timeoutMs?:number):Promise<{doi?:string;pmcid?:string;fullTextUrlList?:unknown}[]>{
 const normalized=canonicalDoi(doi);if(!/^10\.\d{4,9}\/\S+$/.test(normalized))return [];
 const params=new URLSearchParams({query:`DOI:"${normalized}"`,format:'json',resultType:'core'});
 const data=await json(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`,signal,{timeoutMs});signal.throwIfAborted();
 return Array.isArray(data.resultList?.result)?data.resultList.result.filter((row:{doi?:string}|null)=>typeof row?.doi==='string'&&canonicalDoi(row.doi)===normalized):[];
}
export async function findEuropePdfUrls(doi:string,signal:AbortSignal):Promise<string[]>{
 return europePdfUrls(doi,await findEuropeFullText(doi,signal));
}
