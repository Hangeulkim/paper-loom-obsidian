import { tokens, type ResearchPaper } from './domain';
import { figureMention, type FigureRequest } from './figure-question';
import type { SupplementaryPage } from './supplementary-evidence';

type Page = {page:number;text:string};
export function firstFigureQuestion(pages:Page[] = []):string {
    const caption = pages.map(p=>p.text.match(/\bfig(?:ure)?\.?\s*(\d+)\s*[|:–—]|\bfig(?:ure)?\.?\s*(\d+)\.\s+[A-Z]/i)).find(Boolean);
    const subject = caption ? `Figure ${caption[1] || caption[2]}` : '본문에서 처음 설명하는 그림';
    return `${subject}은 왜 넣었나요? 어떤 절차로 얻었는지, 저자가 결과를 어떻게 해석했는지, 어떤 한계를 밝혔는지 원문 페이지와 함께 설명해 주세요.`;
}

type Role = 'result' | 'design' | 'procedure' | 'interpretation' | 'limit';
type Section = Role | 'references' | undefined;
const roles:Role[] = ['result','design','procedure','interpretation','limit'];
const headings = /(?:^|[\r\n]+|[ \t]{2,})((?:(?:results and )?discussion)|(?:(?:star |online |materials and |supplementary )?methods)|(?:results)|(?:conclusions?)|(?:limitations(?: of the study)?)|(?:references|bibliography))(?=[ \t]{2,}|\s+[A-Z]|[\r\n]|$)/gi;
const cues:Record<Role,RegExp> = {
    result: /\b(?:we (?:found|observed|showed)|results? (?:show|revealed)|increased|decreased|compared|significant)\b/i,
    design: /\b(?:to (?:test|distinguish|determine|control for|isolate|avoid)|we (?:chose|designed|used .{1,90} to)|in order to|rationale|so that)\b/i,
    procedure: /\b(?:methods|procedures|acquisition|recorded|sampled|collected|measured|calculated|normalized|computed|filtered|aligned|instrumentation)\b/i,
    interpretation: /\b(?:(?:results?|findings|data|observations|we) (?:suggest|indicate|interpret|propose|infer|hypothesize)|may (?:reflect|explain|underlie|arise)|are consistent with|could (?:reflect|explain|account for))\b/i,
    limit: /\b(?:limitations?|caveats?|cannot (?:rule out|exclude|distinguish|determine|establish|disambiguate)|were unable to|was not (?:measured|tested)|did not (?:test|directly|measure)|remains? (?:unknown|unclear)|future work)\b/i,
};
function sectionOf(heading:string):Section {
    const title=heading.toLowerCase();
    if (title.includes('discussion') || title.startsWith('conclusion')) return 'interpretation';
    if (title.includes('method')) return 'procedure';
    if (title.startsWith('limitation')) return 'limit';
    if (title==='results') return 'result';
    return 'references';
}
interface Passage {page:number;offset:number;text:string;section:Section;sectionStart:boolean;matches:Role[];score:number}

function articlePassages(paper:ResearchPaper, question:string, focus:string, skipPage:number, figure?:FigureRequest) {
    const query=new Set(tokens(question+' '+focus));
    const parts:Passage[]=[];
    let section:Section;
    for (const page of paper.pdfIndex?.pages || []) {
        const boundaries=[...page.text.matchAll(headings)].map((m)=>({offset:m.index!+m[0].indexOf(m[1]),section:sectionOf(m[1])}));
        const slices=[{offset:0,section},...boundaries];
        for (let i=0; i<slices.length; i++) {
            const slice=slices[i], end=slices[i+1]?.offset??page.text.length;
            section=slice.section;
            if (page.page===skipPage || section==='references') continue;
            for (let offset=slice.offset; offset<end;) {
                const target=Math.min(end,offset+1000);
                const breakAt=page.text.lastIndexOf(' ',target);
                const next=target===end||breakAt<=offset ? target : breakAt+1;
                const text=page.text.slice(offset,next).trim();
                const overlap=new Set(tokens(text).filter((term)=>query.has(term))).size;
                const matches=roles.filter((role)=>cues[role].test(text));
                if (text) parts.push({page:page.page,offset,text,section,sectionStart:i>0&&offset===slice.offset,matches,score:overlap+(figure&&figureMention(text,figure)?8:0)});
                offset=next;
            }
        }
    }
    return parts;
}

export function articleEvidence(paper:ResearchPaper, options:{question?:string;focus?:string;skipPage?:number;figure?:FigureRequest;limit:number}) {
    const {question='',focus='',skipPage=0,figure,limit}=options;
    const parts=articlePassages(paper,question,focus,skipPage,figure);
    const selected=new Map<Passage,string>();
    let remaining=limit||Infinity;
    const add=(part:Passage, allowance=remaining)=>{
        if (selected.has(part)) return;
        const header=`[PDF p.${part.page}]\n`;
        const room=Math.min(allowance,remaining)-header.length-2;
        if (room<1) return;
        const match=part.matches.map((role)=>part.text.search(cues[role])).filter((pos)=>pos>=0);
        const start=part.text.length>room && match.length ? Math.max(0,Math.min(...match)-Math.floor(room/4)) : 0;
        const text=part.text.slice(start,start+room);
        selected.set(part,header+text);
        remaining-=header.length+text.length+2;
    };
    if (limit) {
        const best=roles.flatMap((role)=>{
            // Section membership locates unstated interpretation prose. Author cues can locate it even in older flat indexes.
            const inSection=parts.filter((part)=>part.section===role);
            const matches=parts.filter((part)=>part.matches.includes(role));
            const candidates=role==='interpretation' && inSection.length ? inSection : [...new Set([...inSection,...matches])];
            const part=candidates.sort((a,b)=>rank(b,role)-rank(a,role))[0];
            return part ? [part] : [];
        });
        const discussionStart=parts.find((part)=>part.section==='interpretation'&&part.sectionStart);
        const priority=[...new Set(discussionStart?[...best,discussionStart]:best)];
        for (let i=0;i<priority.length;i++) add(priority[i],Math.floor(remaining/(priority.length-i)));
    }
    for (const part of [...parts].sort((a,b)=>b.score-a.score||a.page-b.page||a.offset-b.offset)) add(part);
    const used=[...selected.keys()].sort((a,b)=>a.page-b.page||a.offset-b.offset);
    const pages:SupplementaryPage[]=paper.pdfPath?[...new Set(used.map(p=>p.page))].map((page)=>({tag:`PDF p.${page}`,path:paper.pdfPath!,label:'원문 PDF',page})):[];
    return {text:used.map((part)=>selected.get(part)).join('\n\n'),pages};
}

function rank(part:Passage, role:Role) {
    return part.score+(part.section===role?5:0)+(part.matches.includes(role)?4:0);
}
