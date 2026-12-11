import { extraSearch } from './search-extra';
import { checkScope, uniquePapers, type ResearchPaper, type Scope } from './domain';
import { json } from './network';
const text = (s: any): string => typeof s === 'string' ? s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
export function openalexPaper(w: any): ResearchPaper {
    let abstract: string | null = null;
    if (w.abstract_inverted_index) {
        const words: string[] = [];
        for (const [word, pos] of Object.entries(w.abstract_inverted_index))
            if (Array.isArray(pos))
                for (const n of pos)
                    if (Number.isInteger(n) && n >= 0 && n < 100000)
                        words[n] = word;
        abstract = words.join(' ');
    }
    const loc = [w.best_oa_location, ...(w.locations || [])].find(l => l?.is_oa && l.pdf_url?.startsWith('https:'));
    return { id: w.id, title: text(w.display_name || w.title), authors: (w.authorships || []).map((x: any) => text(x.author?.display_name)), year: Number(w.publication_year) || 0, doi: w.doi || null, arxiv: null, citekey: null, semanticScholarId: null, abstract, citationCount: w.cited_by_count || 0, notePath: null, source: 'OpenAlex', researchKeywords:(w.keywords||[]).map((x:any)=>text(x.display_name)).filter(Boolean), keywords: (w.keywords || []).map((x:any)=>text(x.display_name)).filter(Boolean).join(', '), topics:(w.topics||[]).map((x:any)=>text(x.display_name)).filter(Boolean), url: w.doi || w.primary_location?.landing_page_url || w.id, pdfUrl: loc?.pdf_url || null, refs: w.referenced_works || [] };
}
export function europePaper(w: any): ResearchPaper {
    const oa = (w.fullTextUrlList?.fullTextUrl || []).find((x: any) => ['OA','F'].includes(x.availabilityCode) && x.documentStyle === 'pdf' && x.url?.startsWith('https:'));
    return { id: w.doi ? `https://doi.org/${w.doi}` : `epmc:${w.source}:${w.id}`, title: text(w.title), authors: (w.authorList?.author || []).map((x: any) => text(x.fullName)), year: Number(w.pubYear) || 0, doi: w.doi || null, arxiv: null, citekey: null, semanticScholarId: null, abstract: text(w.abstractText) || null, citationCount: w.citedByCount || 0, notePath: null, source: 'Europe PMC', researchKeywords:(w.keywordList?.keyword||[]).filter((x:unknown)=>typeof x==='string').map(text), keywords: (w.keywordList?.keyword || []).filter((x:unknown)=>typeof x==='string').map(text).join(', '), url: w.doi ? `https://doi.org/${w.doi}` : `https://europepmc.org/article/${w.source}/${w.id}`, pdfUrl: oa?.url || null, refs: [] };
}
/** Page size controls a single HTTP response, never the user's total. */
async function cursorPapers(url:string,params:URLSearchParams,limit:number,signal:AbortSignal,source:'openalex'|'europepmc'):Promise<ResearchPaper[]> {
    let cursor='*',results:ResearchPaper[]=[];const seen=new Set<string>();
    for(let request=0;request<limit&&results.length<limit;request++){
        signal.throwIfAborted();if(seen.has(cursor))break;seen.add(cursor);
        params.set(source==='openalex'?'cursor':'cursorMark',cursor);
        params.set(source==='openalex'?'per-page':'pageSize',String(Math.min(100,limit-results.length)));
        const d=await json(`${url}?${params}`,signal);signal.throwIfAborted();
        const rows=source==='openalex'?d.results:d.resultList?.result;
        const previous=results.length;results=uniquePapers([...results,...(rows||[]).map(source==='openalex'?openalexPaper:europePaper).filter((p:ResearchPaper)=>p.id&&p.title)]);
        const next=source==='openalex'?d.meta?.next_cursor:d.nextCursorMark;
        if(!rows?.length||results.length===previous||typeof next!=='string'||!next)break;
        cursor=next;
    }
    return results.slice(0,limit);
}
export async function search(scope: Scope, signal: AbortSignal, key = ''): Promise<ResearchPaper[]> {
    const s=checkScope(scope);
    if(s.source==='web')throw new Error('웹 검색은 설정한 원격 MCP 연결에서 실행하세요.');
    if(s.source==='openalex'){
        const params=new URLSearchParams({search:s.query});if(s.fromYear)params.set('filter',`from_publication_date:${String(s.fromYear).padStart(4,'0')}-01-01`);
        if(s.latest)params.set('sort','publication_date:desc');if(key)params.set('api_key',key);
        return cursorPapers('https://api.openalex.org/works',params,s.limit,signal,'openalex');
    }
    if(s.source==='europepmc'){
        const params=new URLSearchParams({query:`(${s.query})${s.fromYear?` AND FIRST_PDATE:[${String(s.fromYear).padStart(4,'0')}-01-01 TO 9999-12-31]`:''}${s.latest?' sort_date:y':''}`,format:'json',resultType:'core'});
        return cursorPapers('https://www.ebi.ac.uk/europepmc/webservices/rest/search',params,s.limit,signal,'europepmc');
    }
    return extraSearch(s,signal);
}

/** Resolve the DOI, then page through keyword-filtered outgoing citations up to the requested count. */
export async function references(paper: ResearchPaper, scope: Scope, signal: AbortSignal, key = ''): Promise<ResearchPaper[]> {
    const s = checkScope(scope);
    let id = [paper.id, ...(paper.externalIds || [])].find(x => /^https:\/\/openalex.org\/W\d+$/.test(x));
    if (!id && paper.doi) {
        const doi = paper.doi.replace(/^https?:\/\/(?:dx\.)?doi.org\//i, '');
        const params = new URLSearchParams(); if (key) params.set('api_key', key);
        const w = await json(`https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}?${params}`, signal);
        id = w.id;
        // Metadata enrichment must not silently change the saved identity or user notes.
        if (/^https:\/\/openalex.org\/W\d+$/.test(id || '')) {
            paper.externalIds = [...new Set([...(paper.externalIds || []), id!])];
            paper.refs = [...new Set([...paper.refs, ...(w.referenced_works || [])])];
        }
    }
    if (!id || !/^https:\/\/openalex.org\/W\d+$/.test(id)) return [];
    const params = new URLSearchParams({ search: s.query, filter: `cited_by:${id.split('/').pop()}${s.fromYear?`,from_publication_date:${String(s.fromYear).padStart(4,'0')}-01-01`:''}`, 'per-page': String(s.limit) });
    if (s.latest) params.set('sort', 'publication_date:desc');
    if (key) params.set('api_key', key);
    const found = await cursorPapers('https://api.openalex.org/works',params,s.limit,signal,'openalex');
    paper.refs = [...new Set([...paper.refs, ...found.map(p => p.id)])];
    return found;
}
