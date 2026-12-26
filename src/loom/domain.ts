import {keywordAnalysis} from './research-keywords';
import {paperVectors,cosine,proximityLayout} from './proximity';
import {overlapDetail} from './overlap';
import type { PdfIndex } from './pdf-index';
import type { Annotation } from './pdf-viewer';
import { createHash } from 'node:crypto';
import type { Paper, CanvasData } from '../types';
import { buildCanvas } from '../canvas/builder';
import { paperNodeId } from '../canvas/layout';
import { escapeNoteText } from '../notes/literature';
export interface ResearchPaper extends Paper {
    folder?:string;
    publicationUrl?:string;
    publicationType?:string;
    metadataSource?:{url:string;provider:string;matchedBy:string;at:string};
    metadataError?:string;
    metadataRepairVersion?:number;
    abstractSource?:{url:string;provider:string;matchedBy:string;at:string;path:string};
    tags?:string[];
    importance?:import('./paper-labels').PaperImportance;
    suggestedPriority?:{paperTitle:string;sharedTerms:string[]};
    analysisPaths?:string[];
    terms?: import("./prompts").PaperTerm[];
    threeLineSummary?: string;
    moonlightSections?: Record<string,string>;
    moonlightSectionsPath?: string;
    moonlightCitationCards?:{groups:Record<string,import("./moonlight-citations").MoonlightCitationCard[]>;path:string;at:string};
    moonlightImportedComplete?:boolean;
    moonlightImportError?:string;
    moonlightRefreshError?:string;
    moonlightRefreshedAt?:string;
    pdfIdentity?:import('./pdf-identity').PdfIdentity;
    annotations?: Annotation[];
    annotationArchives?: {pdfPath:string;hash:string;annotations:Annotation[]}[];
    pdfIndex?: PdfIndex;
    supplementaryMaterials?: import('./supplementary-materials').SupplementaryMaterial[];
    supplementaryCheck?: 'checked' | 'unavailable';
    source: string;
    url: string;
    pdfUrl: string | null;
    refs: string[];
    citationMetadata?:{provider:string;url:string;at:string;count:number};
    citationCandidates?:{paperId:string;cardId:string;reason:string}[];
    bibliographicMatch?:{cardId:string;sourceUrl:string;method:'title-year-first-author';checkedAt:string};
    summary?: string;
    summaryScope?: string;
    summaryPath?: string;
    pdfPath?: string;
    addedAt?: string;
    lastReadAt?: string;
    keywords?: string;
    researchKeywords?:string[];
    analysisKeywords?:string[];
    topics?: string[];
    downloadError?: string;
    browserDownloadsPending?:{path:string;temporaryDir:string;error?:string}[];
    conversationFolder?:string;
    moonlightImportVersion?:number;
    conversationPaths?: string[];
    conversationTitles?: Record<string,string>;
    conversationHashes?: Record<string,string>;
    conversationText?: string;
    aiConversationText?: string;
    importedPdfHash?: string;
    moonlightUrl?: string;
    externalIds?: string[];
}
export interface Relation {
    from: string;
    to: string;
    kind: 'citation' | 'similarity' | 'supports' | 'contradicts' | 'extends';
    reason: string;
    evidence?: {
        a: string;
        b: string;
        pageA?: number;
        pageB?: number;
        scopeA?: string;
        scopeB?: string;
    };
    status: 'database' | 'candidate' | 'user-confirmed';
    score?: number;
    overlap?:import("./overlap").OverlapDetail;
}
export interface Scope {
    query: string;
    limit: number;
    fromYear: number;
    latest: boolean;
    source: 'openalex' | 'europepmc' | 'crossref' | 'arxiv' | 'web';
}
export function checkScope(s: Scope): Scope {
    if (!s.query.trim())
        throw new Error('검색할 키워드나 연구 질문을 입력하세요.');
    if (!Number.isSafeInteger(s.limit) || s.limit < 1)
        throw new Error('수집 수는 1 이상의 정수로 지정하세요.');
    if (!Number.isInteger(s.fromYear) || s.fromYear < 0 || s.fromYear > 9999)
        throw new Error('시작 연도를 확인하세요.');
    return { ...s, query: s.query.trim() };
}
export function canonicalDoi(s: string | null | undefined): string { return (s || '').trim().replace(/^https?:\/\/(?:dx\.)?doi.org\//i, '').replace(/^doi:/i, '').toLowerCase(); }
export function identity(p: Paper): string { return canonicalDoi(p.doi) || (p.arxiv ? `arxiv:${p.arxiv.replace(/v\d+$/, '')}` : p.id); }
export function samePaper(a: ResearchPaper, b: ResearchPaper): boolean {
    if (identity(a) === identity(b) || [a.id, ...(a.externalIds || [])].some(id => [b.id, ...(b.externalIds || [])].includes(id))) return true;
    const norm = (v: string) => (v || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const title = norm(a.title);
    // Conflicting identifiers can describe a duplicate catalog record. Require all independent metadata fields.
    return title.length >= 30 && title === norm(b.title) && a.year > 0 && a.year === b.year && !!a.authors?.[0] && !!b.authors?.[0] && norm(a.authors[0]) === norm(b.authors[0]);
}
export function uniquePapers(papers: ResearchPaper[]): ResearchPaper[] {
    const result: ResearchPaper[] = [];
    for (const p of papers) {
        const prev = result.find(x => samePaper(x, p));
        if (!prev) { result.push(p); continue; }
        if (!prev.abstract) prev.abstract = p.abstract;
        if (!prev.pdfUrl) prev.pdfUrl = p.pdfUrl;
        prev.refs = [...new Set([...prev.refs, ...p.refs])];
        prev.externalIds = [...new Set([...(prev.externalIds || []), p.id, ...(p.externalIds || [])])];
    }
    return result;
}
export function fileKey(p: Paper): string { return createHash('sha256').update(identity(p)).digest('hex').slice(0, 14); }
export function tokens(text: string): string[] { return (text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter(t => !new Set(['the', 'and', 'for', 'with', 'from', 'this', 'that', 'were', 'was', 'are', 'our', 'not', 'but', 'have', 'has', 'into', 'using', 'can', 'than']).has(t)); }
export function similarityRelations(papers: ResearchPaper[], cap = 3,minimumScore=0.12): Relation[] {
    if(!Number.isSafeInteger(cap)||cap<0)throw new Error('연결 논문 수는 0 이상의 정수입니다. 0은 전체입니다.');
    if(!Number.isFinite(minimumScore)||minimumScore<0||minimumScore>1)throw new Error('유사도 기준은 0~1 사이입니다.');
    const keywords=keywordAnalysis(papers),vec=keywords.vectors,chosen=new Map<string,Relation>();
    for(let i=0;i<papers.length;i++){
        const matches:{j:number;score:number}[]=[];
        for(let j=0;j<papers.length;j++){if(i===j)continue;const score=cosine(vec[i],vec[j]);if(score>0&&score>=minimumScore)matches.push({j,score});}
        matches.sort((a,b)=>b.score-a.score||papers[a.j].id.localeCompare(papers[b.j].id));
        for(const {j,score} of cap===0?matches:matches.slice(0,cap)){
            const [x,y]=papers[i].id.localeCompare(papers[j].id)<0?[i,j]:[j,i];const key=JSON.stringify([papers[x].id,papers[y].id]);if(chosen.has(key))continue;
            const a=vec[x],b=vec[y],shared=[...a.keys()].filter(t=>b.has(t)).sort((u,v)=>(a.get(v)||0)*(b.get(v)||0)-(a.get(u)||0)*(b.get(u)||0)||u.localeCompare(v));
            chosen.set(key,{from:papers[x].id,to:papers[y].id,kind:'similarity',status:'candidate',score,overlap:overlapDetail(papers[x],papers[y],shared,{a:keywords.names(x,shared),b:keywords.names(y,shared)}),reason:`공통 키워드 ${shared.length}개 · ${shared.slice(0,5).join(', ')}`});
        }
    }
    return [...chosen.values()].sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
}
/** Normalize identifiers only. Titles, keywords and prose never prove an actual citation. */
function citationKey(value:string):string {
    const raw=value.trim(),doi=canonicalDoi(raw);
    if(/^10\.\d{4,9}\/\S+$/i.test(doi))return `doi:${doi}`;
    const openalex=raw.match(/^(?:https?:\/\/openalex\.org\/)?(W\d+)\/?$/i);
    if(openalex)return `openalex:${openalex[1].toUpperCase()}`;
    const s2=raw.match(/^(?:s2:|https?:\/\/(?:www\.)?semanticscholar\.org\/paper\/(?:[^/?#]+\/)?)([a-f0-9]{40})\/?$/i);
    if(s2)return `s2:${s2[1].toLowerCase()}`;
    const arxiv=raw.match(/^(?:arxiv:|https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf)\/)((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}))(?:v\d+)?(?:\.pdf)?$/i);
    if(arxiv)return `arxiv:${arxiv[1].toLowerCase()}`;
    return raw;
}
export function citationRelations(papers: ResearchPaper[]): Relation[] {
    const index=new Map<string,Set<ResearchPaper>>(),found=new Map<string,Relation>();
    for(const p of papers)for(const id of [p.id,...(p.doi?[p.doi]:[]),...(p.arxiv?['arxiv:'+p.arxiv]:[]),...(p.semanticScholarId?['s2:'+p.semanticScholarId]:[]),...(p.externalIds||[])]){
        const key=citationKey(id);if(key)index.set(key,new Set([...(index.get(key)||[]),p]));
    }
    // Ambiguous catalog identity must be repaired rather than silently choosing a paper.
    const resolve=(id:string)=>{const matches=index.get(citationKey(id));return matches?.size===1?[...matches][0]:undefined;};
    const add=(from:ResearchPaper,to:ResearchPaper|undefined,status:Relation['status'],reason:string)=>{
        if(!to||from.id===to.id)return;const key=JSON.stringify([from.id,to.id]),prior=found.get(key);
        if(!prior||prior.status==='candidate'&&status==='database')found.set(key,{from:from.id,to:to.id,kind:'citation',status,reason});
    };
    for(const p of papers){
        for(const ref of p.refs||[])add(p,resolve(ref),'database',`참고문헌 식별자 일치 · ${ref}`);
        const groups=p.moonlightCitationCards?.groups;
        for(const card of groups?.References||[])add(p,resolve('s2:'+card.semanticScholarId),'database',`문라이트 References · 이 논문이 참고한 논문 · ${card.url}`);
        for(const card of groups?.Citations||[]){const citing=resolve('s2:'+card.semanticScholarId);if(citing)add(citing,p,'database',`문라이트 Citations · 이 논문을 인용한 논문 · ${card.url}`);}
        for(const candidate of p.citationCandidates||[])add(p,resolve(candidate.paperId),'candidate',candidate.reason);
    }
    return [...found.values()];
}
export function relationCanvas(papers: ResearchPaper[], relations: Relation[],options:{columnGap?:number;rowGap?:number;labels?:'count'|'terms'|'none';layout?:'proximity'|'grid'}={}): CanvasData {
    const data = buildCanvas({ papers: new Map(papers.map(p => [p.id, p])), edges: [], collectionName: 'Paper Loom', zoteroCollectionKey: '' }, 420, 320);
    // Keep linked papers near each other and avoid a single year-zero column.
    const neighbors=new Map(papers.map(p=>[p.id,new Set<string>()]));for(const r of relations){neighbors.get(r.from)?.add(r.to);neighbors.get(r.to)?.add(r.from);}
    const ordered:string[]=[],seen=new Set<string>();
    for(const paper of [...papers].sort((a,b)=>(neighbors.get(b.id)?.size||0)-(neighbors.get(a.id)?.size||0)||a.title.localeCompare(b.title))){if(seen.has(paper.id))continue;const queue=[paper.id];seen.add(paper.id);for(let i=0;i<queue.length;i++){const id=queue[i];ordered.push(id);for(const other of neighbors.get(id)||[])if(neighbors.has(other)&&!seen.has(other)){seen.add(other);queue.push(other);}}}
    const columns=Math.max(1,Math.ceil(Math.sqrt(papers.length))),positions=new Map(ordered.map((id,i)=>[paperNodeId(papers.find(p=>p.id===id)!),{x:(i%columns)*(420+(options.columnGap??240)),y:Math.floor(i/columns)*(320+(options.rowGap??240))}]));
    const proximity=options.layout==='grid'?undefined:proximityLayout(papers,420,320,options.columnGap??240,options.rowGap??240);
    for(const node of data.nodes){const paper=papers.find(p=>paperNodeId(p)===node.id),pos=paper&&proximity?proximity.get(paper.id):positions.get(node.id);if(pos){node.x=pos.x;node.y=pos.y;}
        if(paper){
            // File previews lead with legacy filenames and frontmatter. Keep the
            // map card focused on the paper while linking to the unchanged files.
            const link=(path:string,label:string)=>`[[${path}|${label}]]`;
            node.type='text';delete node.file;
            node.text=`### ${escapeNoteText(paper.title)}\n\n${paper.year||'연도 미확보'} · ${paper.pdfPath?'PDF 연결됨':'원문 미확보 · 자동 참고 제외'}\n\n${[paper.notePath?link(paper.notePath,'논문 노트 열기'):'',paper.pdfPath?link(paper.pdfPath,'PDF 열기'):'',paper.summaryPath?link(paper.summaryPath,'요약 열기'):''].filter(Boolean).join(' · ')}`;
        }
    }
    const map = new Map(papers.map(p => [p.id, paperNodeId(p)]));
    const labels = { citation: '인용', similarity: '공통 용어', supports: '지지 · AI 후보', contradicts: '상충 · AI 후보', extends: '확장 · AI 후보' };
    for (const r of relations) {
        const from = map.get(r.from), to = map.get(r.to);
        if (!from || !to)
            continue;
        data.edges.push({ id: createHash('sha256').update(`${r.from}:${r.to}:${r.kind}`).digest('hex').slice(0, 20), fromNode: from, toNode: to, fromSide: 'right', toSide: 'left', toEnd: r.kind === 'similarity' ? 'none' : 'arrow', color: r.kind === 'contradicts' ? '1' : r.kind === 'citation' ? '5' : '3', label: r.kind==='similarity'?(options.labels==='none'?'':options.labels==='terms'?`공통 ${r.overlap?.words.length||0}개 · ${(r.overlap?.concepts.length?r.overlap.concepts:r.overlap?.words||[]).slice(0,2).join(' · ')}`:`공통 ${r.overlap?.words.length||0}개`):r.status === 'user-confirmed' ? `${labels[r.kind]} · 확인됨` : r.kind==='citation'&&r.status==='candidate'?'인용 후보':labels[r.kind] });
    }
    return data;
}
export function validateAiRelation(raw: unknown, a: ResearchPaper, b: ResearchPaper, sources?: {a:{text:string;scope:string;pages:{page:number;text:string}[]};b:{text:string;scope:string;pages:{page:number;text:string}[]}}): Relation | null {
    if (!raw || typeof raw !== 'object')
        return null;
    const r = raw as Record<string, unknown>;
    if (!['supports', 'contradicts', 'extends'].includes(String(r.kind)))
        return null;
    if (typeof r.reason !== 'string' || typeof r.quoteA !== 'string' || typeof r.quoteB !== 'string' || !r.quoteA.trim() || !r.quoteB.trim())
        return null;
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!norm(sources?.a.text || a.abstract || '').includes(norm(r.quoteA)) || !norm(sources?.b.text || b.abstract || '').includes(norm(r.quoteB)))
        throw new Error('AI가 제시한 인용문을 양쪽 비교 자료에서 확인하지 못했습니다. 관계를 저장하지 않았습니다.');
    return { from: a.id, to: b.id, kind: r.kind as Relation['kind'], reason: r.reason.slice(0, 3000), evidence: { a: r.quoteA, b: r.quoteB, pageA:sources?.a.pages.find(p=>norm(p.text).includes(norm(r.quoteA as string)))?.page, pageB:sources?.b.pages.find(p=>norm(p.text).includes(norm(r.quoteB as string)))?.page, scopeA:sources?.a.scope, scopeB:sources?.b.scope }, status: 'candidate' };
}
export function filterLibrary(papers: ResearchPaper[], query: string, pdfOnly = false): ResearchPaper[] {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return papers.filter(p => (!pdfOnly || !!p.pdfPath) && terms.every(t => `${p.title} ${p.authors.join(' ')} ${p.keywords || ''} ${(p.topics||[]).join(' ')} ${p.abstract || ''} ${p.summary || ''} ${p.threeLineSummary||''} ${JSON.stringify(p.terms||[])} ${Object.values(p.moonlightSections||{}).join(' ')} ${p.doi || ''} ${p.conversationText || ''} ${p.aiConversationText || ''} ${p.pdfIndex?.pages.map(x=>x.text).join(' ') || ''} ${p.year}`.toLowerCase().includes(t)));
}
export function readableTitle(title: string): string {
    const cleaned = title.normalize('NFC').replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
    let out = '';
    for (const ch of cleaned) {
        if (Buffer.byteLength(out + ch, 'utf8') > 200)
            break;
        out += ch;
    }
    return out.trim().replace(/[. ]+$/, '') || '제목 없는 논문';
}
export function planCollection(existing: ResearchPaper[], candidates: ResearchPaper[]): {
    newPapers: ResearchPaper[];
    skipped: number;
} {
    const seen = [...existing];
    const newPapers: ResearchPaper[] = [];
    let skipped = 0;
    for (const p of candidates) {
        if (seen.some(x => samePaper(x, p))) {
            skipped++;
            continue;
        }
        seen.push(p);
        newPapers.push(p);
    }
    return { newPapers, skipped };
}
