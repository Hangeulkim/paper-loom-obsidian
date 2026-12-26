import { researchMarkdown, repairImportedMarkdown } from './markdown';
import { tokens, type ResearchPaper } from './domain';
import {keywordGroups,keywordOccurs} from './research-keywords';
import {withoutSentenceCountInstructions} from './answer-format';
import {linkSupplementaryCitations,originalPdfPages,supplementaryPageLink,type SupplementaryPage} from './supplementary-evidence';
import {figureRequests,figuresInQuestion} from './figure-question';
export interface ChatSource { pdfPath:string; page:number; rects:{x:number;y:number;width:number;height:number}[]; imagePath:string; pdfHash:string; supplementaryLabel?:string; figureLabel?:string; automaticFigure?:boolean; panel?:{label:string;imagePath:string} }
export type AnswerFigure = Pick<ChatSource,'pdfPath'|'page'|'imagePath'|'supplementaryLabel'> & {label:string; fullPage:boolean};
export function chatSourceMarkdown(source?:ChatSource,question=''):string {
    if(!source)return '';
    const link=(path:string)=>path.replace(/[\[\]<>\r\n]/g,'');
    const location = source.supplementaryLabel
        ? '보충 PDF 위치 · '+supplementaryPageLink({path:source.pdfPath,page:source.page,label:source.supplementaryLabel})
        : `원문 위치: [[${link(source.pdfPath)}#page=${source.page}|PDF p.${source.page}]]`;
    const requested=figureRequests(question);
    const target=requested.length===1?requested[0]:undefined;
    if(target?.panel&&source.panel?.label!==target.label+target.panel)return location;
    const imagePath=source.panel?.imagePath||source.imagePath;
    return imagePath?`${location}\n\n${source.panel?.label||'선택 그림'}: ![[${link(imagePath)}]]`:location;
}
export interface ChatTurn { sourceReport?:string; attachedImagePath?:string; attachedPdfNames?:string[]; usageId?:string; usagePartial?:boolean; continuation?:{prompt:string;offset:number;supplementaryPages?:SupplementaryPage[];supplementaryText?:string}; followUps?:string[]; source?:ChatSource; figures?:AnswerFigure[]; role: 'user' | 'assistant'; text: string; at: string; imported?:boolean }

export function answerFigurePreviews(question:ChatTurn|undefined,answer:ChatTurn,panelExists:(path:string)=>boolean):AnswerFigure[] {
    const requested=figuresInQuestion(question?.text||'');
    const listed=answer.figures||[];
    const source=question?.role==='user'?question.source:undefined;
    const sourceFigure=source?.figureLabel?figureRequests(source.figureLabel)[0]:undefined;
    const target=sourceFigure?requested.get(sourceFigure.number):requested.size===1?[...requested.values()][0]:undefined;
    const panel=source?.panel&&(!target?.panel||source.panel.label===target.label+target.panel)
        &&panelExists(source.panel.imagePath)?source.panel:undefined;
    const original=source&&(!requested.size||target)?[{
        pdfPath:source.pdfPath,page:source.page,supplementaryLabel:source.supplementaryLabel,
        label:target?.panel?target.label+target.panel:panel?.label||source.figureLabel||target?.label||'선택 그림',
        imagePath:panel?.imagePath||(target?.panel?'':source.imagePath),
        fullPage:!target?.panel&&!panel&&source.rects.length===1&&source.rects[0].x===0&&source.rects[0].y===0
            &&source.rects[0].width===1&&source.rects[0].height===1,
    }]:[];
    const matching=listed.filter(figure=>{
        if(!requested.size)return true;
        const entry=figureRequests(figure.label)[0];
        const exact=entry&&requested.get(entry.number);
        return exact&&(!exact.panel||entry.panel===exact.panel);
    });
    const previews=new Map<string,AnswerFigure>();
    for(const figure of [...original,...matching]){
        const key=JSON.stringify([figure.pdfPath,figure.page,figure.label]);
        const previous=previews.get(key);
        if(!previous||((previous.fullPage||!panelExists(previous.imagePath))&&
            !figure.fullPage&&panelExists(figure.imagePath)))previews.set(key,figure);
    }
    return [...previews.values()];
}
interface RemovedExchange { start:number; turns:ChatTurn[]; replacementUsageId?:string }
export interface PaperChat { id: string; paperId: string; title: string; turns: ChatTurn[]; removedExchanges?:RemovedExchange[]; path?: string; imported?:boolean; sourceUrl?:string; rawPath?:string; sourceKey?:string; derivedFrom?:{chatId:string;start:number;end:number;path?:string}[] }

export function exchangeBounds(chat:PaperChat,question:ChatTurn){
    const start=chat.turns.indexOf(question);
    if(start<0||question.role!=='user')throw new Error('질문을 다시 선택하세요. 대화가 변경됐습니다.');
    const next=chat.turns.findIndex((turn,index)=>index>start&&turn.role==='user');
    return {start,end:next<0?chat.turns.length:next};
}

export function editExchange(chat:PaperChat,question:ChatTurn,replacement:ChatTurn[]=[]):PaperChat {
    const {start,end}=exchangeBounds(chat,question);
    const removed={start,turns:chat.turns.slice(start,end),replacementUsageId:replacement[1]?.usageId};
    return {...chat,turns:[...chat.turns.slice(0,start),...replacement,...chat.turns.slice(end)],
        removedExchanges:[...(chat.removedExchanges||[]),removed]};
}

export function restoreExchange(chat:PaperChat):PaperChat {
    const record=chat.removedExchanges?.at(-1);
    if(!record)throw new Error('복원할 질문이 없습니다.');
    let start=Math.min(record.start,chat.turns.length),end=start;
    if(record.replacementUsageId){
        const answer=chat.turns.findIndex(turn=>turn.usageId===record.replacementUsageId);
        if(answer<1)throw new Error('새 답변의 위치가 바뀌었습니다. 먼저 최근 변경을 복원하세요.');
        ({start,end}=exchangeBounds(chat,chat.turns[answer-1]));
    }
    const remaining=chat.removedExchanges!.slice(0,-1);
    return {...chat,turns:[...chat.turns.slice(0,start),...record.turns,...chat.turns.slice(end)],
        removedExchanges:remaining.length?remaining:undefined};
}
const answerAppendices=/^(?:### |>\s*\[!cite\]- )(?:자동으로 함께 참고한 논문|추가 확보 추천|외부 자료 검색|확인한 보충 PDF 범위|질문에 첨부한 자료|AI가 표시한 위치)(?=[ \t]*(?:·|$))/m;

export function previousSourceReport(turn?:ChatTurn){
    if(!turn||turn.role!=='assistant'||turn.imported)return '';
    if(turn.sourceReport)return turn.sourceReport;
    if(!turn.text.startsWith('분석 입력:'))return '';
    const body=turn.text.split(/^### AI가 표시한 위치/m,1)[0];
    const start=body.search(answerAppendices);
    return start<0?'':body.slice(start).trim();
}

export function readerAnswer(turn:ChatTurn){
    if(turn.sourceReport||turn.imported||!turn.text.startsWith('분석 입력:'))return turn.text;
    const marks=turn.text.match(/^### AI가 표시한 위치[\s\S]*/m)?.[0];
    return [answerContext(turn.text),marks].filter(Boolean).join('\n\n');
}

export function requestsSources(question:string){
    const source=/(?:참고\s*(?:한\s*)?(?:논문|문헌|자료)|관련\s*(?:논문|연구|문헌)|인용\s*논문|출처|검색\s*(?:결과|내역|목록)|자료\s*목록|레퍼런스|references?|bibliography|sources?)/i;
    if(!source.test(question)||/(?:표시|표기|나열|출력|적지|보여주지|쓰지|목록).{0,8}(?:말|마|빼|생략|제외)|(?:출처|목록|참고\s*문헌)\s*(?:없이|빼|제외|생략)/.test(question))return false;
    if(/(?:참고|검색|활용|참조|찾아)(?:도\s*)?(?:해(?:서|가지고)|하고|해서|보고|서|해서라도).*(?:설명|분석|답변|해석)/.test(question)&&!/목록|표시|나열|보여|출처도/.test(question))return false;
    return /보여|알려|제시|명시|표시|표기|나열|붙여|뽑아|적어|달아|찾아|추천|목록|리스트|정리|뭐|어디|어떤|무슨|(?:논문|문헌|출처|자료|결과)\s*(?:줘|주세요)|list|show|cite|provide|include/i.test(question)||question.trim().replace(source,'').match(/^[\s?？]*$/)!==null;
}

export function answerContext(text:string):string {
    return text.split(answerAppendices,1)[0].replace(/^분석 입력:[^\r\n]*(?:\r?\n)+/,'').trim();
}

export function chatContext(chat: PaperChat, limit = 24000, question = ''): string {
    if(!Number.isSafeInteger(limit)||limit<0)throw new Error('대화 문맥 길이는 0 이상의 정수입니다. 0은 전체입니다.');
    const turns=chat.turns.map(turn=>({
        role:turn.role,text:turn.role==='assistant'?answerContext(turn.text):turn.text,
    }));
    const blocks: string[] = []; let size = 0;
    for (let i = turns.length - 1; i >= 0; i--) {
        const t = turns[i], block = `${t.role === 'user' ? '사용자' : 'AI'}: ${t.text}`;
        if (limit>0 && size + block.length + (blocks.length?2:0) > limit) break;
        size += block.length + (blocks.length?2:0); blocks.unshift(block);
    }
    const older=turns.slice(0,turns.length-blocks.length);
    if(limit>0 && older.length && question.trim()){
        const terms=new Set(tokens(question));
        const budget=blocks.length ? Math.floor(limit/3) : limit;
        const excerpts=older.flatMap((turn,i)=>turn.text.split(/(?<=[.!?。])\s+|\n+/).filter(Boolean).map((text,j)=>({
            i,j,text:(turn.role==='user'?'사용자: ':'AI: ')+text,
            score:tokens(text).filter(t=>terms.has(t)).length
        }))).sort((a,b)=>b.score-a.score||b.i-a.i||a.j-b.j);
        const picked:typeof excerpts=[];
        let left=budget-24;
        for(const part of excerpts){if(left<20)break;const text=part.text.length>left?part.text.slice(0,left-1)+'…':part.text;picked.push({...part,text});left-=text.length+1;}
        if(picked.length){
            const summary='이전 대화 발췌(일부 생략)\n'+picked.sort((a,b)=>a.i-b.i||a.j-b.j).map(p=>p.text).join('\n');
            const recent=blocks.join('\n\n');
            const room=limit-summary.length-2;
            return [summary,room>0?recent.slice(-room):''].filter(Boolean).join('\n\n');
        }
    }
    return blocks.join('\n\n');
}
// Output formatting and generic task instructions are not research topics.
const referenceInstructionWords=new Set([
    'pdf','html','details','summary','summaries','page','pages','fig','figure','figures','panel','panels','table','tables',
    'question','questions','answer','answers','quiz','quizzes','choice','choices','korean',
    'study','research','method','methods','result','results','conclusion','conclusions',
    '논문','논문의','이','이것','이렇게','연구','질문','질문과','방법','방법을','방법과','결과','한계',
    '한국어','객관식','퀴즈','문항','문항은','선택지','정답','정답과','근거','페이지','원문','원문에서',
    '그대로','복사한','문장을','확인하는','만들어줘','만들어','설명해줘','설명','요약','요약해줘',
    '각','및','안에','넣어','처음에는','접어서','보여줘',
    '이해도','실험','해석','본문','현재','다른','짧은','정확히','문장','문항',
    '만드세요','쓰고','쓰세요','접으세요','복사하고','명시하세요','만들지','마세요',
    '앞서','설명한','이어서','설명해','주세요','통계값','추가하지','무엇','뜻하는지','증가했다는','감소했다는'
]);
const instructionParticles=/^(.*?)(?:에서|으로|에는|마다|까지|부터|을|를|의|에|은|는|과|와|로|만|도|이|가)$/;
function instructionToken(word:string):boolean {
    if(referenceInstructionWords.has(word)||/^\d+(?:개|문항|번째)?(?:을|를|은|는|에|씩)?$/.test(word))return true;
    const base=word.match(instructionParticles)?.[1];
    return !!base&&referenceInstructionWords.has(base);
}
export function referenceQueryTokens(question:string):string[] {
    const text=withoutSentenceCountInstructions(question.normalize('NFKC').replace(/<\/?[a-z][^>]*>/gi,''))
        .replace(/^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:explain|summari[sz]e|describe)\b\s*/i,'')
        .replace(/\b(?:this|the current)\s+(?:paper|article|study)\b/gi,'');
    // Reading a numbered figure's measurements is a request about this paper,
    // not a search topic shared by every experiment counting trials or errors.
    const figureReading=/(?:\bfig(?:ure)?\.?\s*|그림\s*)S?\d+/i.test(text);
    const measurements=new Set(['시행','수가','패널','trials','errors','accuracy','increase','decrease']);
    return tokens(text.replace(/(?:\bfig(?:ure)?\.?\s*|그림\s*)S?\d+[a-z]?(?:의)?/gi,''))
        .filter(word=>!instructionToken(word)&&!(figureReading&&measurements.has(word)));
}
export function relevantPapers(papers: ResearchPaper[], current: ResearchPaper, question: string, cap = 3): ResearchPaper[] {
    if(!Number.isSafeInteger(cap)||cap<0)throw new Error('관련 논문 수는 0 이상의 정수입니다. 0은 관련 후보 전체입니다.');
    const query = new Set(referenceQueryTokens(question)),requested=new Set(query);
    // Keep known multiword concepts intact: "perirhinal cortex" must not
    // retrieve every paper mentioning only "cortex".
    const phrases=[...new Set(papers.flatMap(p=>keywordGroups(p).flat()).filter(name=>{
        const words=tokens(name);return words.length>1&&words.every(word=>requested.has(word))&&keywordOccurs(question,name);
    }))];
    const phraseWords=new Set(phrases.flatMap(name=>tokens(name)));
    const shortDefinitions=new Map<string,Set<string>>();
    // Expand only explicitly stored names/aliases, never infer a conceptual synonym.
    for(const paper of papers)for(const term of paper.terms||[]){
        const names=[term.term,...term.aliases];
        if(names.some(name=>{const parts=tokens(name.normalize('NFKC'));return parts.length>0&&parts.every(word=>requested.has(word));}))
            for(const name of names)for(const word of tokens(name.normalize('NFKC'))){query.add(word);if(/^[A-Z]{2,3}$/.test(name.trim())){const definitions=shortDefinitions.get(word)||new Set<string>();definitions.add(term.term.normalize('NFKC').toLowerCase());shortDefinitions.set(word,definitions);}}
    }
    const ranked = papers.filter(p => p.id !== current.id).map(p => {
        const fields=[{text:p.title,weight:4},{text:p.abstract||'',weight:2},{text:[p.keywords||'',...(p.researchKeywords||[]),...(p.topics||[])].join(' '),weight:2},
            {text:(p.terms||[]).map(t=>[t.term,...t.aliases,t.meaning,t.evidence].join(' ')).join(' '),weight:3},
            {text:p.pdfIndex?.pages.map(page=>page.text).join(' ')||'',weight:1}];
        const localQuery=[...query].filter(word=>!shortDefinitions.has(word)||(p.terms||[]).some(term=>[term.term,...term.aliases].some(name=>shortDefinitions.get(word)!.has(name.normalize('NFKC').toLowerCase()))));
        const score=fields.reduce((score,field)=>{const words=new Set(tokens(field.text.normalize('NFKC')));return score+(localQuery.filter(t=>!phraseWords.has(t)&&words.has(t)).length+phrases.filter(name=>keywordOccurs(field.text,name)).reduce((n,name)=>n+tokens(name).length,0))*field.weight;},0);
        return { p, score };
    }).filter(x => x.score > 0).sort((a,b) => b.score - a.score||a.p.title.localeCompare(b.p.title)).map(x => x.p);
    return cap===0?ranked:ranked.slice(0,cap);
}
export function chatMarkdown(chat: PaperChat, paper: ResearchPaper,disclosures:'callout'|'html'|'plain'='callout',normalizeMath=true,formatPdfCitations=true): string {
    const original=formatPdfCitations?originalPdfPages(paper):undefined;
    const turnBody=(turn:ChatTurn)=>turn.imported?repairImportedMarkdown(turn.text)
        :turn.role==='assistant'?linkSupplementaryCitations(turn.text,[],original):turn.text;
    return `# ${chat.title}\n\n논문: [[${paper.notePath}]]\n\n${chat.imported?'문라이트에서 가져온 대화 · 원본 메시지 순서 유지':'AI 대화 기록'} · 주장과 인용은 원문 확인이 필요합니다.\n\n` + (chat.rawPath?`원본: [[${chat.rawPath}]]\n\n`:'') + (chat.sourceUrl?`출처: ${chat.sourceUrl}\n\n`:'') + (chat.derivedFrom?.length ? '원본 대화: '+[...new Set(chat.derivedFrom.map(s=>s.path?`[[${s.path}]]`:s.chatId))].join(', ')+'\n\n' : '') + chat.turns.map(t => `## ${t.role === 'user' ? '사용자' : 'AI'} · ${t.imported?'가져온 메시지':t.at}\n\n${researchMarkdown(turnBody(t),disclosures,normalizeMath,formatPdfCitations)}${t.continuation?'\n\n_출력 한도에서 중단 · 논문 대화에서 이어받을 수 있습니다._':''}${t.source?'\n\n'+chatSourceMarkdown(t.source,formatPdfCitations?t.text:''):''}`).join('\n\n---\n\n');
}

export function isGeneratedChatNote(text:string,chat:PaperChat,paper:ResearchPaper) {
    return text===chatMarkdown(chat,paper)||text===chatMarkdown(chat,paper,'callout',true,false);
}
