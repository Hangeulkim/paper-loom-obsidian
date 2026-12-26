import { tokens } from './domain';
import { figureMention, type FigureRequest } from './figure-question';
import type { PdfIndex } from './pdf-index';
import {mapResearchProse} from './markdown';

export interface SupplementaryDocument {label:string;path:string;index:PdfIndex}
export interface SupplementaryPage {label:string;path:string;page:number;tag:string}
export interface OriginalPdfPages {path:string;totalPages:number}
export function originalPdfPages(paper:{pdfPath?:string;pdfIndex?:PdfIndex}):OriginalPdfPages|undefined {
    if(paper.pdfPath&&paper.pdfIndex)return {path:paper.pdfPath,totalPages:paper.pdfIndex.totalPages};
}

const supplementMention=/\b(?:supplement(?:ary|al)?\s+(?:info(?:rmation)?|data|materials?|methods?|fig(?:ure)?s?|tables?|appendix|files?|notes?|videos?|movies?)|supporting\s+(?:information|materials?|data)|additional\s+file\s*\d+|(?:fig(?:ure)?s?|tables?)\.?\s*S\.?\s*\d+[a-z]?|SI\s+Appendix)\b/i;
export function mentionsSupplement(text:string){
    return supplementMention.test(text)||/보충\s*(?:자료|그림|표|실험|방법)|부록|서플|(?:^|\s)supp(?:l)?\b/i.test(text);
}

export const supplementaryMethodsRequest = /\b(?:supplement(?:ary|al)?|supporting|extended)\s+(?:materials?\s+and\s+)?methods?\b|보충\s*(?:자료(?:의|에 있는)?\s*)?(?:method|방법|실험)/i;
const methodsEvidence = /\b(?:methods?|procedure|acquisition|recorded|calibrat\w*|measured|computed|collected|analysis|preprocessing)\b/gi;
const methodsHeading = /\b(?:supplement(?:ary|al)?|extended|supporting)\s+(?:materials?\s+and\s+)?methods?\b/i;

export function supplementaryEvidence(documents:SupplementaryDocument[], query:string, limit:number, figure?:FigureRequest) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('근거 발췌 한도는 0 이상의 정수로 지정하세요.');
    const terms = new Set(tokens(query));
    const methods = supplementaryMethodsRequest.test(query);
    const candidates = documents.flatMap((doc, i) => doc.index.pages.filter((page) => page.text.trim()).map((page) => {
        const tag = `SUP${i+1} p.${page.page}`;
        const matches = figure && figureMention(page.text, figure);
        const heading = methods ? methodsHeading.exec(page.text) : null;
        const overlap = [...new Set(tokens(page.text))].filter((term) => terms.has(term)).length;
        const procedures = methods ? (page.text.match(methodsEvidence)?.length || 0) : 0;
        return {...page, tag, label:doc.label,path:doc.path, rank:Number(Boolean(matches))*2 + Number(Boolean(heading)), score:overlap + procedures, order:i, heading:heading?.index};
    }));
    if (query.trim()) candidates.sort((a,b) => b.rank-a.rank || b.score-a.score || a.page-b.page || a.order-b.order);
    else candidates.sort((a,b) => a.page-b.page || a.order-b.order);
    let remaining = limit || Infinity;
    const perDocument = !query.trim() && limit && documents.length>1
        ? documents.map(()=>Math.floor(limit/documents.length))
        : undefined;
    // Overview tasks need evidence from later pages even when the cover fills the budget.
    const pageBudget=new Map<string,number>();
    if(!query.trim()&&limit){
        for(const [index] of documents.entries()){
            const pages=candidates.filter(page=>page.order===index);
            const budget=perDocument?.[index]??limit;
            if(pages.reduce((total,page)=>total+page.text.length+page.tag.length+5,0)<=budget)continue;
            const count=Math.min(pages.length,Math.max(1,Math.floor(budget/800)));
            const selected=new Set<number>();
            for(let i=0;i<count;i++)selected.add(Math.round(i*(pages.length-1)/Math.max(1,count-1)));
            let left=budget;
            const prioritized=[...selected].map(i=>pages[i]).sort((a,b)=>a.text.length-b.text.length);
            for(const [i,page] of prioritized.entries()){
                const allowance=Math.min(page.text.length+page.tag.length+5,Math.floor(left/(count-i)));
                pageBudget.set(page.tag,allowance);
                left-=allowance;
            }
            for(const page of pages)if(!pageBudget.has(page.tag))pageBudget.set(page.tag,0);
        }
    }
    const pages:SupplementaryPage[] = [];
    const blocks:string[] = [];
    for (const {tag, text, path, page, label, order, heading} of candidates) {
        const header = `[${tag}]\n`;
        if (remaining <= header.length + 2) break;
        const room = Math.min(remaining,perDocument?.[order]??Infinity,pageBudget.get(tag)??Infinity) - header.length - 2;
        if (room <= 0) continue;
        const start=heading===undefined ? 0 : Math.max(0,heading-Math.floor(room/5));
        const excerpt = text.slice(start, start+room);
        pages.push({tag,path,page,label});
        blocks.push(header + excerpt);
        remaining -= header.length + excerpt.length + 2;
        if (perDocument) perDocument[order] -= header.length + excerpt.length + 2;
    }
    return {text:blocks.join('\n\n'),pages};
}

export function supplementaryCitationGuide(pages:SupplementaryPage[]):string {
    const documents = [...new Map(pages.map((p)=>[p.tag.split(' ')[0], p.label]))];
    const labels=documents.map(([id,label])=>`${id} = ${label}`).join(' · ');
    return (labels?`PDF 자료 안내 · ${labels}\n`:'')
        +'원문 PDF와 보충 PDF의 페이지 번호는 따로 셉니다. 문장에 실제로 사용한 페이지를 각각 [PDF p.2] [PDF p.3]처럼 표시하세요. [원문 페이지 2]라고 적힌 발췌는 [PDF p.2], 보충 PDF 발췌는 [SUP1 p.2] 형식으로 인용합니다. 표의 셀 안에도 같은 형식을 씁니다. 파일 경로나 링크 주소는 출력하지 마세요. 페이지를 확인하지 못했으면 절이나 Figure를 인용하세요. 캡션과 본문으로 읽은 내용은 그 근거를 밝히세요.';
}

const safeLabel = (value:string) => value.replace(/[\[\]<>|\r\n]/g,'');
export function supplementaryPageLink(page:Pick<SupplementaryPage,'path'|'page'|'label'>):string {
    return `[[${safeLabel(page.path)}#page=${page.page}|${safeLabel(page.label)} · PDF p.${page.page}]]`;
}
export function linkSupplementaryCitations(answer:string, pages:SupplementaryPage[], original?:OriginalPdfPages):string {
    if (!pages.length&&!original) return answer;
    const links = new Map(pages.map((page)=>[page.tag,supplementaryPageLink(page)]));
    return mapResearchProse(answer,text=>text.replace(/(?<![\\\[!])\[(SUP\d+|PDF)\s+p\.\s*(\d+)\](?![\](])/gi,(match,id:string,digits:string)=>{
        const tag=id.toUpperCase(),page=Number(digits);
        const linked=links.get(`${tag} p.${page}`);
        if(linked)return linked;
        if(tag!=='PDF')return pages.length?'(보충 PDF 인용 위치 확인 불가)':match;
        if(original&&page>0&&page<=original.totalPages)return supplementaryPageLink({...original,page,label:'원문 PDF'});
        return match;
    }));
}
export function supplementaryCoverage(pages:SupplementaryPage[]):string {
    pages=pages.filter((page)=>page.tag.startsWith('SUP'));
    if (!pages.length) return '';
    const files = new Map<string, SupplementaryPage[]>();
    for (const p of pages) {
        const atPath = files.get(p.path) || [];
        atPath.push(p);
        files.set(p.path,atPath);
    }
    return '\n\n### 확인한 보충 PDF 범위\n\n' + [...files.values()].map((group)=>
        `- ${safeLabel(group[0].label)} · ${group.sort((a,b)=>a.page-b.page).map((p)=>`[[${safeLabel(p.path)}#page=${p.page}|p.${p.page}]]`).join(', ')}`
    ).join('\n');
}
