import {it,expect,vi} from 'vitest';
const {jsonMock,httpMock}=vi.hoisted(()=>({jsonMock:vi.fn(),httpMock:vi.fn()}));
vi.mock('./crossref-request',()=>({crossrefQuery:(url:string,signal:AbortSignal)=>jsonMock(url,signal)}));
vi.mock('./network',()=>({json:jsonMock,http:httpMock,HttpError:class extends Error{constructor(status:number){super(`HTTP ${status}`);}}}));
import {crossrefPaper,arxivPapers,extraSearch,resolvePaper,referenceIdentifier,pagePdfUrls,findPagePdfUrls} from './search-extra';
it('does not offer a publisher supplement or data attachment as the main PDF',()=>{
 const html=`<article><a href="/paper.pdf">Article PDF</a>
 <section><h2>Supplementary information</h2><div><a href="/file?id=7" type="application/pdf">Document S1</a></div></section>
 <section><a href="/original-download.pdf">Article PDF mirror</a><a href="/component-mmc1.pdf">Download</a></section></article>`;
 expect(pagePdfUrls(html,'https://publisher.example/article')).toEqual(['https://publisher.example/paper.pdf','https://publisher.example/original-download.pdf']);
});
it('finds explicit PDF attachments with extensionless download endpoints and excludes unrelated download links',()=>{
 const html='<meta name="citation_pdf_url" content="/paper.pdf"><a href="/download.php?id=1&amp;kind=paper">Neuron study.pdf</a><a href="/paper.pdf#page=2">PDF</a><a href="/login">Download</a><a href="javascript:evil()">study.pdf</a><a href="https://user:pass@example.org/paper.pdf">paper.pdf</a><link type="application/pdf" href="supplement">';
 expect(pagePdfUrls(html,'https://institute.example/journal/article')).toEqual(['https://institute.example/paper.pdf','https://institute.example/download.php?id=1&kind=paper','https://institute.example/journal/supplement']);
});
it('does not consume PDF anchor text as part of a preceding stylesheet link',()=>{
 expect(pagePdfUrls('<link rel="stylesheet" href="style.css"><a href="download?id=1">Study.pdf</a>','https://publisher.example/article/')).toEqual(['https://publisher.example/article/download?id=1']);
});
it('resolves relative PDF links against the final redirected publisher page and preserves refusal/cancellation',async()=>{
 httpMock.mockResolvedValueOnce({status:200,finalUrl:'https://publisher.example/articles/study/',bytes:Buffer.from('<a href="download" download="study.pdf">attachment</a>')});
 expect(await findPagePdfUrls('https://doi.org/10.1234/study',new AbortController().signal)).toEqual(['https://publisher.example/articles/study/download']);
 httpMock.mockResolvedValueOnce({status:403,bytes:Buffer.from('denied')});await expect(findPagePdfUrls('https://publisher.example/study',new AbortController().signal)).rejects.toThrow();
 const controller=new AbortController();httpMock.mockImplementationOnce(async()=>{controller.abort();return {status:200,bytes:Buffer.from('<a href="paper.pdf">PDF</a>')};});await expect(findPagePdfUrls('https://publisher.example/study',controller.signal)).rejects.toThrow();
});
it('normalizes Crossref DOI, dates, references and excludes unproven PDF links',()=>{
 const p=crossrefPaper({DOI:'10.1234/ABC',title:['<i>Memory</i> circuits'],published:{'date-parts':[[2025,1]]},author:[{given:'A',family:'Kim'}],reference:[{DOI:'10.1234/REF'}],link:[{URL:'https://publisher.org/paywall.pdf'}]});
 expect(p.doi).toBe('10.1234/abc');expect(p.refs).toEqual(['https://doi.org/10.1234/ref']);expect(p.year).toBe(2025);expect(p.pdfUrl).toBeNull();
});
it('parses arXiv feed, entities and versioned identity, rejects external entities',()=>{
 const p=arxivPapers('<feed><entry><id>http://arxiv.org/abs/2501.12345v2</id><title>Memory &amp; circuits</title><published>2025-01-01</published><summary>Study</summary><author><name>A Kim</name></author><arxiv:doi>10.1234/a</arxiv:doi></entry></feed>')[0];
 expect(p.title).toBe('Memory & circuits');expect(p.arxiv).toBe('2501.12345v2');expect(p.pdfUrl).toBe('https://arxiv.org/pdf/2501.12345v2');expect(()=>arxivPapers('<!DOCTYPE foo>')).toThrow();
});
it('uses the selected source count, year and latest filters',async()=>{
 jsonMock.mockResolvedValueOnce({message:{items:[{DOI:'10.1234/a',title:['Paper']}]}});
 const p=await extraSearch({source:'crossref',query:'memory',limit:1,fromYear:2024,latest:true},new AbortController().signal);
 const u=new URL(jsonMock.mock.calls.at(-1)![0]);expect(u.hostname).toBe('api.crossref.org');expect(u.searchParams.get('rows')).toBe('1');expect(u.searchParams.get('sort')).toBe('published');expect(p).toHaveLength(1);
});
it('recognizes DOI and arXiv links without confusing query data with identifiers',()=>{
 expect(referenceIdentifier('https://publisher.org/doi/10.1234/ABC')).toEqual({doi:'10.1234/abc'});expect(referenceIdentifier('https://arxiv.org/pdf/2501.12345v2.pdf')).toEqual({arxiv:'2501.12345v2'});expect(referenceIdentifier('https://publisher.org/?q=10.1234/x')).toEqual({});
});
it('keeps inaccessible university-IP pages as manual links when a title is supplied',async()=>{
 httpMock.mockResolvedValueOnce({status:403,bytes:Buffer.from('denied')});
 const p=await resolvePaper('https://publisher.org/article/a','Memory study',new AbortController().signal);expect(p.title).toBe('Memory study');expect(p.url).toContain('/article/a');expect(p.pdfUrl).toBeNull();
 httpMock.mockResolvedValueOnce({status:403,bytes:Buffer.from('denied')});await expect(resolvePaper('https://publisher.org/article/a','',new AbortController().signal)).rejects.toThrow('제목');
});
it('extracts citation metadata but rejects unsafe PDF schemes',async()=>{
 httpMock.mockResolvedValueOnce({status:200,bytes:Buffer.from('<meta content="Paper &amp; memory" name="citation_title"><meta name="citation_author" content="A Kim"><meta name="citation_pdf_url" content="javascript:evil()">')});
 const p=await resolvePaper('https://publisher.org/article/a','',new AbortController().signal);expect(p.title).toBe('Paper & memory');expect(p.authors).toEqual(['A Kim']);expect(p.pdfUrl).toBeNull();
});
it('pages Crossref to the user count beyond 30 and a single response',async()=>{
 jsonMock.mockResolvedValueOnce({message:{items:Array.from({length:100},(_,i)=>({DOI:`10.1234/page-${i}`,title:[`Memory ${i}`]})),'next-cursor':'cross-next'}}).mockResolvedValueOnce({message:{items:Array.from({length:5},(_,i)=>({DOI:`10.1234/page-${100+i}`,title:[`Memory ${100+i}`]}))}});
 const rows=await extraSearch({source:'crossref',query:'memory',limit:105,fromYear:2020,latest:false},new AbortController().signal);expect(rows).toHaveLength(105);
 const calls=jsonMock.mock.calls.slice(-2).map(x=>new URL(x[0]));expect(calls[0].searchParams.get('rows')).toBe('100');expect(calls[1].searchParams.get('rows')).toBe('100');expect(calls[1].searchParams.get('cursor')).toBe('cross-next');expect(calls[0].searchParams.get('sort')).toBe('score');expect(calls[1].searchParams.get('sort')).toBe('score');expect(calls[1].searchParams.get('order')).toBe('desc');
});

it('keeps Crossref latest sorting compatible by using offset pages instead of cursors',async()=>{
 jsonMock.mockResolvedValueOnce({message:{items:Array.from({length:100},(_,i)=>({DOI:`10.1234/latest-${i}`,title:[`Paper ${i}`]}))}}).mockResolvedValueOnce({message:{items:Array.from({length:5},(_,i)=>({DOI:`10.1234/latest-${100+i}`,title:[`Paper ${100+i}`]}))}});
 expect(await extraSearch({source:'crossref',query:'memory',limit:105,fromYear:2020,latest:true},new AbortController().signal)).toHaveLength(105);
 const second=new URL(jsonMock.mock.calls.at(-1)![0]);expect(second.searchParams.get('offset')).toBe('100');expect(second.searchParams.has('cursor')).toBe(false);expect(second.searchParams.get('sort')).toBe('published');
});
it('includes conference papers and posted research instead of a journal-only Crossref search',async()=>{
 jsonMock.mockResolvedValueOnce({message:{items:[{DOI:'10.1234/proceedings',title:['Matrix method'],type:'proceedings-article'}]}});
 const rows=await extraSearch({source:'crossref',query:'matrix',limit:1,fromYear:2024,latest:false},new AbortController().signal);const filter=new URL(jsonMock.mock.calls.at(-1)![0]).searchParams.get('filter')!;
 expect(filter.split(',')).toEqual(['type:journal-article','type:proceedings-article','type:posted-content','from-pub-date:2024-01-01']);expect(rows[0].publicationType).toBe('proceedings-article');
});
it('omits the date cutoff for all-year Crossref and preserves early-year ISO dates',async()=>{
 jsonMock.mockResolvedValueOnce({message:{items:[]}});await extraSearch({source:'crossref',query:'matrix',limit:1,fromYear:0,latest:false},new AbortController().signal);expect(new URL(jsonMock.mock.calls.at(-1)![0]).searchParams.get('filter')).not.toContain('from-pub-date');
 jsonMock.mockResolvedValueOnce({message:{items:[]}});await extraSearch({source:'crossref',query:'matrix',limit:1,fromYear:1858,latest:false},new AbortController().signal);expect(new URL(jsonMock.mock.calls.at(-1)![0]).searchParams.get('filter')).toContain('from-pub-date:1858-01-01');
});
it('omits arXiv date bounds for all years and keeps padded early-year queries',async()=>{
 let time=Date.now();const clock=vi.spyOn(Date,'now').mockImplementation(()=>time+=4000);httpMock.mockResolvedValue({status:200,bytes:Buffer.from('<feed></feed>')});
 try{await extraSearch({source:'arxiv',query:'matrix',limit:1,fromYear:0,latest:false},new AbortController().signal);expect(new URL(httpMock.mock.calls.at(-1)![0]).searchParams.get('search_query')).toBe('all:matrix');await extraSearch({source:'arxiv',query:'matrix',limit:1,fromYear:1,latest:false},new AbortController().signal);expect(new URL(httpMock.mock.calls.at(-1)![0]).searchParams.get('search_query')).toContain('submittedDate:[000101010000');}finally{clock.mockRestore();}
});


it('enriches a verified citation DOI when a publisher omits year, preserving PDF and landing URL',async()=>{
 httpMock.mockResolvedValueOnce({status:200,bytes:Buffer.from('<meta name="citation_title" content="Publisher title"><meta name="citation_doi" content="10.1234/a"><meta name="citation_pdf_url" content="/paper.pdf">')});
 jsonMock.mockResolvedValueOnce({message:{DOI:'10.1234/a',title:['Registry title'],published:{'date-parts':[[2024]]},author:[{given:'A',family:'Kim'}]}});
 const p=await resolvePaper('https://publisher.org/article/a','',new AbortController().signal);expect(p.year).toBe(2024);expect(p.authors).toEqual(['A Kim']);expect(p.title).toBe('Registry title');expect(p.url).toBe('https://publisher.org/article/a');expect(p.pdfUrl).toBe('https://publisher.org/paper.pdf');
});
it('preserves publisher metadata when DOI enrichment fails or returns another DOI',async()=>{
 for(const failure of [true,false]){
  httpMock.mockResolvedValueOnce({status:200,bytes:Buffer.from('<meta name="citation_title" content="Publisher title"><meta name="citation_doi" content="10.1234/a">')});
  if(failure)jsonMock.mockRejectedValueOnce(new Error('refused'));else jsonMock.mockResolvedValueOnce({message:{DOI:'10.1234/other',title:['Wrong paper'],published:{'date-parts':[[2025]]}}});
  const p=await resolvePaper('https://publisher.org/article/a','',new AbortController().signal);expect(p.title).toBe('Publisher title');expect(p.year).toBe(0);
 }
});
it('reads citation_date without an unnecessary DOI enrichment',async()=>{
 httpMock.mockResolvedValueOnce({status:200,bytes:Buffer.from('<meta name="citation_title" content="Publisher title"><meta name="citation_doi" content="10.1234/a"><meta name="citation_author" content="A Kim"><meta name="citation_date" content="2024/07/09">')});
 const before=jsonMock.mock.calls.length,p=await resolvePaper('https://publisher.org/article/a','',new AbortController().signal);expect(p.year).toBe(2024);expect(jsonMock.mock.calls.length).toBe(before);
});

it('recognizes arXiv IDs and normalizes versioned preprint landing and PDF URLs',()=>{
 for(const value of ['arXiv:2401.12345v3','https://arxiv.org/html/2401.12345v3','https://doi.org/10.48550/arXiv.2401.12345v3'])expect(referenceIdentifier(value)).toEqual({arxiv:'2401.12345v3'});
 expect(referenceIdentifier('https://www.biorxiv.org/content/10.64898/2026.11.30.770340v1.full.pdf?download=1')).toEqual({doi:'10.64898/2026.11.30.770340'});
});
it('recovers a verified abstract from arXiv HTML if its Atom endpoint is unavailable',async()=>{
 httpMock.mockResolvedValueOnce({status:503,bytes:Buffer.from('busy')}).mockResolvedValueOnce({status:200,bytes:Buffer.from('<meta name="citation_arxiv_id" content="2401.12345"><meta name="citation_title" content="Example paper"><meta property="og:description" content="Abstract from source">')});
 vi.resetModules();
 const {resolvePaper:resolveFresh}=await import('./search-extra');
 const p=await resolveFresh('arXiv:2401.12345','',new AbortController().signal);
 expect(p.abstract).toBe('Abstract from source');expect(p.arxiv).toBe('2401.12345');
});
