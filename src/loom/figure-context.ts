import { tokens, type ResearchPaper } from './domain';
import { figureMention, type FigureRequest } from './figure-question';
import type { SupplementaryPage } from './supplementary-evidence';

type Page = {page:number;text:string};
export function firstFigureQuestion(pages:Page[] = []):string {
    const caption = pages.map(p=>p.text.match(/\bfig(?:ure)?\.?\s*(\d+)\s*[|:–—]|\bfig(?:ure)?\.?\s*(\d+)\.\s+[A-Z]/i)).find(Boolean);
    const subject = caption ? `Figure ${caption[1] || caption[2]}` : '본문에서 처음 설명하는 그림';
    return `${subject}은 왜 넣었나요? 어떤 절차로 얻었는지, 저자가 결과를 어떻게 해석했는지, 어떤 한계를 밝혔는지 원문 페이지와 함께 설명해 주세요.`;
}

type Role = 'result' | 'design' | 'procedure' | 'statistics' | 'definition' | 'interpretation' | 'limit';
type Section = Role | 'references' | undefined;
const roles:Role[] = ['result','design','procedure','definition','interpretation','limit'];
const statisticalQuestion=/통계|검정|유의|신뢰|믿을|타당|신빙|p\s*값|상관|\b(?:statistic\w*|bootstrapp?\w*|permutation|correlation|reliab\w*|robust\w*|validity|significan\w*|confidence interval)\b/i;
const inferenceDetails=[
    /\b(?:area\s+under\s+(?:(?:the|an?)\s+)?(?:ROC|curve)|effect\s+size|test\s+statistic)\b/i,
    /\b(?:resampl\w*\s+(?:subjects|animals|participants|sessions|trials)|exchangeability)\b/i,
    /\b(?:condition\s+labels|trial\s+labels|label\s+permutation)\b/i,
    /\b(?:two.sided|one.sided|p.values?|false discovery rate|multiple comparisons)\b/i,
    /\b(?:observed (?:values|statistic|AUC)|null (?:counterparts|distribution|hypothesis))\b/i,
];
const trainingTopic=/\b(?:pre[- ]?train\w*|re[- ]?train\w*|train\w*|shaping|habituation|acclimati\w*)\b|훈련|학습\s*단계|과제\s*습득|적응\s*절차/i;
const trainingDetail=/\b(?:criterion|criteria|stag(?:e|es)|transition\w*|advance\w*|correct|accuracy|performance|sessions?|trials?|rewards?|cue|warmup)\b/gi;
const trainingHeading=/\b(?:behavioral shaping|task training|training procedure|habituation protocol)\b/i;
const detailedQuestion=/자세히|상세|최대한|단계별|어떻게|각\s*(?:패널|figure)|\b(?:detail(?:ed)?|step.by.step|each panel|walk through)\b/i;
const headings = /(?:^|[\r\n]+|[ \t]{2,})((?:(?:results and )?discussion)|(?:(?:star |online |materials (?:and|&) |supplementary )?methods)|(?:results)|(?:conclusions?)|(?:limitations(?: of the study)?)|(?:references|bibliography))(?=[ \t]{2,}|\s+[A-Z]|[\r\n]|$)/gi;
const cues:Record<Role,RegExp> = {
    result: /\b(?:we (?:found|observed|showed)|results? (?:show|revealed)|increased|decreased|compared|significant)\b/i,
    design: /\b(?:to (?:test|distinguish|determine|control for|isolate|avoid)|we (?:chose|designed|used .{1,90} to)|in order to|rationale|so that)\b/i,
    procedure: /\b(?:methods|procedures|acquisition|recorded|sampled|collected|measured|calculated|normalized|computed|filtered|aligned|instrumentation|shaping|training|habituation)\b/i,
    statistics: /\b(?:hierarchical bootstrapp?\w*|resampl\w*|ROC curve|null distribution|randomly permut\w*|permutation test|cross.validat\w*|held.out|mixed.effects model|multiple comparisons|confidence intervals?)\b/i,
    definition: /\b(?:(?:defined|expressed|denoted|referred to) as|refers? to|consisted of|was to\s+\w+|(?:group|condition|context|cue|rule|variable|score)\s+(?:was|were|is|are|meant|required)\b|where\s+\S{1,20}\s+(?:is|denotes|represents))\b/i,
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
interface Passage {page:number;offset:number;text:string;section:Section;sectionStart:boolean;matches:Role[];score:number;training:number}

export type ArticleFocus = {question?:string;focus?:string;skipPage?:number;figure?:FigureRequest;referencePages?:readonly number[]};

function articlePassages(paper:ResearchPaper, question:string, focus:string, skipPage:number, figure?:FigureRequest,referencePages:readonly number[]=[]){
    // Korean particles can be attached to the English condition name.
    const queryTerms=(text:string)=>new Set(tokens(text.replace(/(?<=\p{Script=Latin})(?=\p{Script=Hangul})|(?<=\p{Script=Hangul})(?=\p{Script=Latin})/gu,' ')));
    const query=queryTerms(question),context=queryTerms(focus);
    const searchesTraining=trainingTopic.test(question+' '+focus)||(detailedQuestion.test(question)&&(!figure||trainingTopic.test(focus)));
    const parts:Passage[]=[];
    let section:Section;
    for (const page of paper.pdfIndex?.pages || []) {
        const exact=referencePages.includes(page.page);
        const adjacent=referencePages.includes(page.page-1)||referencePages.includes(page.page+1);
        const boundaries=[...page.text.matchAll(headings)].map((m)=>({offset:m.index!+m[0].indexOf(m[1]),section:sectionOf(m[1])}));
        const slices=[{offset:0,section},...boundaries];
        for (let i=0; i<slices.length; i++) {
            const slice=slices[i], end=slices[i+1]?.offset??page.text.length;
            section=slice.section;
            if (page.page===skipPage || section==='references') continue;
            for (let offset=slice.offset; offset<end;) {
                const target=Math.min(end,offset+1000);
                const sentenceEnd=page.text.lastIndexOf('. ',target);
                const breakAt=sentenceEnd>offset+(target-offset)*.65?sentenceEnd+1:page.text.lastIndexOf(' ',target);
                const next=target===end||breakAt<=offset ? target : breakAt+1;
                const text=page.text.slice(offset,next).trim();
                const terms=new Set(tokens(text));
                const overlap=Array.from(terms).filter(term=>query.has(term)).length;
                const contextOverlap=Array.from(terms).filter(term=>context.has(term)&&!query.has(term)).length;
                const matches=[...roles,'statistics' as const].filter((role)=>cues[role].test(text));
                const training=searchesTraining
                    ? new Set((text.match(trainingDetail)||[]).map(word=>word.toLowerCase())).size
                        * (trainingTopic.test(text)||section==='procedure'?1:.5) + (trainingHeading.test(text)?12:0)
                    : 0;
                const referenceScore=overlap||contextOverlap ? exact?7:adjacent?3:0 :0;
                if(text)parts.push({page:page.page,offset,text,section,sectionStart:i>0&&offset===slice.offset,matches,
                    score:2*overlap+contextOverlap+referenceScore+(figure&&figureMention(text,figure)?8:0),training});
                offset=next;
            }
        }
    }
    return parts;
}

export function articleEvidence(paper:ResearchPaper, options:ArticleFocus&{limit:number}) {
    const {question='',focus='',skipPage=0,figure,referencePages,limit}=options;
    const parts=articlePassages(paper,question,focus,skipPage,figure,referencePages);
    const selected=new Map<Passage,string>();
    let remaining=limit||Infinity;
    const add=(part:Passage, allowance=remaining)=>{
        if (selected.has(part)) return;
        const header=`[PDF p.${part.page}]\n`;
        const room=Math.min(allowance,remaining)-header.length-2;
        if (room<1) return;
        const match=part.matches.map((role)=>part.text.search(cues[role])).filter((pos)=>pos>=0);
        const anchor=part.text.length>room&&match.length?Math.max(0,Math.min(...match)-Math.floor(room/4)):0;
        const boundary=anchor?part.text.lastIndexOf('. ',anchor):-1;
        const start=boundary>=0?boundary+2:0;
        const text=part.text.slice(start,start+room);
        selected.set(part,header+text);
        remaining-=header.length+text.length+2;
    };
    if (limit) {
        const evidenceRoles=statisticalQuestion.test(question)?(['statistics',...roles] as const):roles;
        const best=evidenceRoles.flatMap((role)=>{
            // Section membership locates unstated interpretation prose. Author cues can locate it even in older flat indexes.
            const inSection=parts.filter((part)=>part.section===role);
            const matches=parts.filter((part)=>part.matches.includes(role));
            const candidates=role==='interpretation' && inSection.length ? inSection : [...new Set([...inSection,...matches])];
            const part=candidates.sort((a,b)=>rank(b,role)-rank(a,role))[0];
            return part ? [part] : [];
        });
        const discussionStart=parts.find((part)=>part.section==='interpretation'&&part.sectionStart);
        const protocolStart=parts.filter(part=>part.training&&trainingHeading.test(part.text))
            .sort((a,b)=>b.training-a.training||b.score-a.score)[0];
        if(protocolStart){
            let protocolRoom=Math.floor(limit/2);
            let contiguousRoom=Math.floor(protocolRoom*.75);
            let lastPage=protocolStart.page;
            for(const part of parts.slice(parts.indexOf(protocolStart))){
                if(contiguousRoom<300||part.page>lastPage+1)break;
                const before=remaining;
                add(part,contiguousRoom);
                const used=before-remaining;
                protocolRoom-=used;
                contiguousRoom-=used;
                lastPage=part.page;
            }
            const following=parts.filter(part=>part.training&&part.page>=protocolStart.page);
            const rankProtocol=(part:Passage)=>part.training/(1+Math.abs(part.page-protocolStart.page));
            following.sort((a,b)=>rankProtocol(b)-rankProtocol(a)||b.score-a.score);
            const leading=new Map([[protocolStart.page,protocolStart]]);
            for(const part of following)if(!leading.has(part.page))leading.set(part.page,part);
            const protocol=[...new Set([...leading.values(),...following])];
            for(const part of protocol){
                if(protocolRoom<300)break;
                const before=remaining;
                add(part,protocolRoom);
                protocolRoom-=before-remaining;
            }
        }
        const priority=[...new Set(discussionStart?[...best,discussionStart]:best)];
        for (let i=0;i<priority.length;i++) add(priority[i],Math.floor(remaining/(priority.length-i)));
    }
    for (const part of [...parts].sort((a,b)=>b.score-a.score||a.page-b.page||a.offset-b.offset)) add(part);
    const used=[...selected.keys()].sort((a,b)=>a.page-b.page||a.offset-b.offset);
    const pages:SupplementaryPage[]=paper.pdfPath?[...new Set(used.map(p=>p.page))].map((page)=>({tag:`PDF p.${page}`,path:paper.pdfPath!,label:'원문 PDF',page})):[];
    return {text:used.map((part)=>selected.get(part)).join('\n\n'),pages};
}

function rank(part:Passage, role:Role) {
    return part.score+(part.section===role?5:0)+(part.matches.includes(role)?4:0)
        +(role==='procedure'?part.training+(part.section==='procedure'?3:0):0)+(role==='statistics'
            ?inferenceDetails.filter(pattern=>pattern.test(part.text)).length*6+(part.section==='procedure'?6:0):0);
}
