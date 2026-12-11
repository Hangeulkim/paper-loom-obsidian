import {crossrefQuery} from './crossref-request';
import {setTimeout as delay} from 'node:timers/promises';
import {canonicalDoi, uniquePapers, type ResearchPaper, type Scope} from './domain';
import {http, json, HttpError} from './network';
import {pageSupplementaryMaterials} from './supplementary-materials';
const clean=(v:unknown)=>typeof v==='string'?v.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim():'';
const decode=(s:string)=>s.replace(/&#(x[0-9a-f]+|\d+);/gi,(_,v)=>{const n=v[0].toLowerCase()==='x'?parseInt(v.slice(1),16):Number(v);return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';}).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
const base=(id:string,title:string,source:string):ResearchPaper=>({id,title,source,doi:null,arxiv:null,authors:[],year:0,abstract:null,citekey:null,semanticScholarId:null,citationCount:0,notePath:null,url:id,pdfUrl:null,refs:[]});
export function crossrefPaper(w:any):ResearchPaper {
    const doi=canonicalDoi(w.DOI),p=base(`https://doi.org/${doi}`,clean(w.title?.[0]),'Crossref');
    return {...p,doi,publicationType:clean(w.type)||undefined,topics:(w.subject||[]).filter((x:unknown)=>typeof x==='string').map(clean).filter(Boolean),authors:(w.author||[]).map((a:any)=>clean([a.given,a.family].filter(Boolean).join(' ')||a.name)),year:Number((w.published||w.issued)?.['date-parts']?.[0]?.[0])||0,abstract:clean(w.abstract)||null,citationCount:w['is-referenced-by-count']||0,refs:(w.reference||[]).filter((r:any)=>r.DOI).map((r:any)=>`https://doi.org/${canonicalDoi(r.DOI)}`)};
}
export function arxivPapers(xml:string):ResearchPaper[] {
    if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw new Error('지원하지 않는 XML 응답입니다.');
    const tag=(entry:string,name:string)=>decode(entry.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`))?.[1]||'');
    return [...xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/g)].map(m=>{
        const e=m[1],id=tag(e,'id').replace(/^http:/,'https:'),a=id.match(/\/abs\/(.+)$/)?.[1]||'',p=base(id,clean(tag(e,'title')),'arXiv');
        return {...p,arxiv:a,doi:tag(e,'arxiv:doi')||null,abstract:clean(tag(e,'summary'))||null,year:Number(tag(e,'published').slice(0,4))||0,authors:[...e.matchAll(/<author>([\s\S]*?)<\/author>/g)].map(x=>clean(tag(x[1],'name'))),pdfUrl:a?`https://arxiv.org/pdf/${a}`:null};
    }).filter(p=>p.arxiv&&p.title);
}
let arxivLast=0;
async function arxivRequest(params:URLSearchParams,signal:AbortSignal):Promise<ResearchPaper[]> {
    // Single-writer plugin jobs plus an abortable minimum interval satisfy the public API guidance.
    const wait=Math.max(0,3100-(Date.now()-arxivLast));if(wait)await delay(wait,undefined,{signal});signal.throwIfAborted();arxivLast=Date.now();
    const r=await http(`https://export.arxiv.org/api/query?${params}`,signal,{limit:2*1024*1024});if(r.status!==200)throw new HttpError(r.status);return arxivPapers(r.bytes.toString('utf8'));
}
export async function extraSearch(s:Scope,signal:AbortSignal):Promise<ResearchPaper[]> {
    if(s.source==='crossref'){
        const params=new URLSearchParams({query:s.query,rows:String(s.limit),filter:['type:journal-article','type:proceedings-article','type:posted-content',...(s.fromYear?[`from-pub-date:${String(s.fromYear).padStart(4,'0')}-01-01`]:[])].join(',')});params.set('sort',s.latest?'published':'score');params.set('order','desc');
        let cursor='*',offset=0,found:ResearchPaper[]=[];const seen=new Set<string>();const pageSize=Math.min(100,s.limit);
        for(let request=0;request<s.limit&&found.length<s.limit;request++){
            signal.throwIfAborted();if(!s.latest&&seen.has(cursor))break;seen.add(cursor);const size=pageSize;params.set('rows',String(size));if(s.latest){params.delete('cursor');params.set('offset',String(offset));}else params.set('cursor',cursor);
            const d=await crossrefQuery(`https://api.crossref.org/works?${params}`,signal);signal.throwIfAborted();const items=d.message?.items||[],before=found.length;
            found=uniquePapers([...found,...items.map(crossrefPaper).filter((p:ResearchPaper)=>p.doi&&p.title)]);
            offset+=items.length;const next=d.message?.['next-cursor'];if(items.length<size||found.length===before)break;if(!s.latest){if(typeof next!=='string'||!next)break;cursor=next;}
        }return found.slice(0,s.limit);
    }
    const words=s.query.match(/[\p{L}\p{N}._-]+/gu)||[];
    const query=words.map(w=>`all:${w}`).join(' AND ')+(s.fromYear?` AND submittedDate:[${String(s.fromYear).padStart(4,'0')}01010000 TO ${Math.max(new Date().getFullYear()+1,s.fromYear)}12312359]`:'');
    let found:ResearchPaper[]=[],start=0;
    for(let request=0;request<s.limit&&found.length<s.limit;request++){
        signal.throwIfAborted();const size=Math.min(100,s.limit-found.length);
        const rows=await arxivRequest(new URLSearchParams({search_query:query,start:String(start),max_results:String(size),sortBy:s.latest?'submittedDate':'relevance',sortOrder:'descending'}),signal);signal.throwIfAborted();
        const before=found.length;found=uniquePapers([...found,...rows.filter(p=>p.year>=s.fromYear)]);start+=rows.length;
        if(rows.length<size||found.length===before)break;
    }return found.slice(0,s.limit);
}
export function referenceIdentifier(input:string):{doi?:string;arxiv?:string} {
    const value=input.trim();
    const arxivId=/^(?:arxiv:\s*|(?:https?:\/\/(?:dx\.)?doi\.org\/)?10\.48550\/arxiv\.)?((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?)$/i;
    const id=value.match(arxivId);if(id)return {arxiv:id[1]};
    if(/^10\.\d{4,9}\/\S+$/.test(value))return {doi:canonicalDoi(value)};
    try{
        const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return {};
        const path=decodeURIComponent(u.pathname).replace(/\/$/,'');
        if(['arxiv.org','www.arxiv.org','export.arxiv.org'].includes(u.hostname)){
            const paper=path.replace(/^\/(abs|pdf|html)\//,'').replace(/\.pdf$/i,'').match(arxivId);
            return paper?{arxiv:paper[1]}:{};
        }
        const doi=path.match(/10\.\d{4,9}\/[^\s?#]+/i)?.[0];
        if(!doi)return {};
        const preprint=/^(?:www\.)?(?:bio|med)rxiv\.org$/i.test(u.hostname);
        return {doi:canonicalDoi(preprint?doi.replace(/(?:\.full(?:\.pdf)?|\.abstract)?$/i,'').replace(/v\d+$/i,''):doi)};
    }catch{return {};}
}
/** Find explicit PDF attachments; identity is checked against the paper after downloading. */
export function pagePdfUrls(html:string,pageUrl:string):string[] {
    const urls=new Set<string>();
    const supplements=new Set(pageSupplementaryMaterials(html,pageUrl).map(item=>item.url));
    const attrs=(tag:string)=>Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].map(m=>[m[1].toLowerCase(),decode(m[3])]));
    const add=(href:string)=>{try{const u=new URL(href,pageUrl);if(u.protocol==='https:'&&!u.username&&!u.password){u.hash='';if(!supplements.has(u.href))urls.add(u.href);}}catch{/* Invalid links are not candidates. */}};
    for(const m of html.matchAll(/<meta\s[^>]*>/gi)){const a=attrs(m[0]);if((a.name||a.property||'').toLowerCase()==='citation_pdf_url'&&a.content)add(a.content);}
    for(const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>|<link\b([^>]*)>/gi)){
        const a=attrs(m[1]??m[3]);if(!a.href)continue;
        const label=clean(decode(m[2]||''));
        if(/\.pdf(?:[?#]|$)/i.test(a.href)||a.type?.toLowerCase()==='application/pdf'||/\.pdf\b/i.test([label,a.title,a.download].filter(Boolean).join(' ')))add(a.href);
    }
    return [...urls];
}
export async function findPagePdfUrls(input:string,signal:AbortSignal):Promise<string[]> {
    const response=await http(input,signal,{limit:2*1024*1024});signal.throwIfAborted();
    if(response.status!==200)throw new HttpError(response.status);
    return pagePdfUrls(response.bytes.toString('utf8'),response.finalUrl||input);
}
export async function resolvePaper(input:string,title:string,signal:AbortSignal):Promise<ResearchPaper> {
    const ids=referenceIdentifier(input);
    if(ids.arxiv){if(!/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/.test(ids.arxiv))throw new Error('arXiv 주소를 확인하세요.');try{
        const found=await arxivRequest(new URLSearchParams({id_list:ids.arxiv,max_results:'1'}),signal);
        const hit=found.find(p=>p.arxiv?.replace(/v\d+$/,'')===ids.arxiv!.replace(/v\d+$/,'')&&(!/v\d+$/.test(ids.arxiv!)||p.arxiv===ids.arxiv));
        if(hit?.abstract)return hit;
    }catch{signal.throwIfAborted();}
    const url='https://arxiv.org/abs/'+ids.arxiv;
    const page=await resolvePage(url,'',signal);
    if(page.arxiv?.replace(/v\d+$/,'')!==ids.arxiv.replace(/v\d+$/,'')||!page.title)throw new Error('arXiv 원문 페이지에서 식별자를 확인하지 못했습니다.');
    return {...page,source:'arXiv',arxiv:ids.arxiv,url,pdfUrl:'https://arxiv.org/pdf/'+ids.arxiv};}
    if(ids.doi){try{const d=await json(`https://api.crossref.org/works/${encodeURIComponent(ids.doi)}`,signal);const p=crossrefPaper(d.message);if(p.title)return p;}catch{signal.throwIfAborted();}if(!title.trim())throw new Error('DOI 출판 정보를 받지 못했습니다. 논문 제목을 함께 입력하세요.');return {...base(`https://doi.org/${ids.doi}`,title.trim(),'직접 주소'),doi:ids.doi};}
    return resolvePage(input,title,signal);
}
async function resolvePage(input:string,title:string,signal:AbortSignal):Promise<ResearchPaper>{
    let u:URL;try{u=new URL(input);}catch{throw new Error('논문 HTTPS 주소 또는 DOI를 입력하세요.');}
    if(u.protocol!=='https:'||u.username||u.password)throw new Error('논문 HTTPS 주소를 입력하세요.');
    let metadata:Record<string,string[]>={};
    try{
        const response=await http(u.href,signal,{limit:2*1024*1024});if(response.status===200){
            const html=response.bytes.toString('utf8');
            for(const match of html.matchAll(/<meta\s[^>]*>/gi)){const attrs:Record<string,string>={};for(const a of match[0].matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs))attrs[a[1].toLowerCase()]=decode(a[3]);const key=(attrs.name||attrs.property||'').toLowerCase();if(key&&attrs.content)(metadata[key]||=[]).push(attrs.content);}
        }
    }catch{signal.throwIfAborted();}
    const actual=title.trim()||clean(metadata.citation_title?.[0]||metadata['og:title']?.[0]);if(!actual)throw new Error('페이지 정보를 읽지 못했습니다. 논문 제목을 함께 입력하면 원문 링크를 등록할 수 있습니다.');
    const doi=canonicalDoi(metadata.citation_doi?.[0]);const p=base(u.href,actual,'직접 주소');let pdf:string|null=null;
    try{if(metadata.citation_pdf_url?.[0]){const url=new URL(metadata.citation_pdf_url[0],u);if(url.protocol==='https:'&&!url.username&&!url.password)pdf=url.href;}}catch{/* Link remains available even without a PDF URL. */}
    const pagePaper={...p,arxiv:metadata.citation_arxiv_id?.[0]||null,doi:doi||null,authors:metadata.citation_author||[],year:Number((metadata.citation_publication_date?.[0]||metadata.citation_date?.[0])?.slice(0,4))||0,abstract:clean(metadata['og:description']?.[0]||metadata.description?.[0])||null,pdfUrl:pdf};
    if(/^10\.\d{4,9}\/\S+$/.test(doi)&&(!pagePaper.year||!pagePaper.authors.length)){
        try{const data=await json(`https://api.crossref.org/works/${encodeURIComponent(doi)}`,signal),record=crossrefPaper(data.message);
            if(record.title&&canonicalDoi(record.doi)===doi)return {...record,url:u.href,pdfUrl:pdf||record.pdfUrl,abstract:record.abstract||pagePaper.abstract};
        }catch{signal.throwIfAborted();}
    }
    return pagePaper;
}
