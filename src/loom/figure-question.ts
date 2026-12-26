export interface FigureRequest {label:string;number:string;panel?:string}
// PDF small caps may be extracted as separate letter items.
const pdfFigureLabel='(?:f\\s*i\\s*g(?:\\s*u\\s*r\\s*e)?\\.?\\s*|그림\\s*)';
function plainFigureText(text:string){
    return text.replace(/(\*{1,2}|_{1,2}|`)([^\r\n]+?)\1/g,'$2');
}
export function figureRequests(text:string):FigureRequest[] {
    text=plainFigureText(text);
    const requests=new Map<string,FigureRequest>();
    const multiplePanels=new Set<string>();
    for(const match of text.matchAll(/(?:(\bsupplement(?:ary|al)?\s+)?\bfig(?:ure)?\.?\s*|그림\s*)(S?\d+)(?:\s*[-–]?\s*([a-z])(?!\w))?(?![\w\d])/gi)){
        const number=(match[1]?'S'+match[2].replace(/^S/i,''):match[2]).toUpperCase();
        const panel=match[3]?.toUpperCase();
        const request=requests.get(number);
        if(request?.panel&&panel&&request.panel!==panel)multiplePanels.add(number);
        const after=text.slice((match.index??0)+match[0].length);
        if(panel&&/^\s*(?:[-–—~&·,/]|및|와|과|이랑|랑|부터|하고|and\b)\s*(?:S?\d+\s*)?[a-z](?!\w)/i.test(after))multiplePanels.add(number);
        if(!request||(!request.panel&&panel))requests.set(number,{label:`Figure ${number}`,number,panel});
    }
    for(const number of multiplePanels)requests.get(number)!.panel=undefined;
    return [...requests.values()];
}
export function figureRequest(question:string):FigureRequest|undefined {
    const requests=figureRequests(question);
    if(requests.length>1)throw new Error('한 번에 설명할 Figure 번호 하나를 지정하세요. 여러 그림은 각각 질문할 수 있습니다.');
    return requests[0];
}
export function figuresInQuestion(question:string) {
    return new Map(figureRequests(question).map(request=>[request.number,request]));
}
export function answerFigureReferences(text:string):{request:FigureRequest;offset:number}[] {
    text=plainFigureText(text);
    const references:{request:FigureRequest;offset:number}[]=[];
    const pattern=/(?:(\bsupplement(?:ary|al)?\s+)?\bfig(?:ure)?\.?\s*|그림\s*)(S?\d+)(?:\s*[-–]?\s*([a-z])(?!\w))?(?!\w)/gi;
    for(const match of text.matchAll(pattern)){
        const first=(match[1]?'S'+match[2].replace(/^S/i,''):match[2]).toUpperCase();
        const add=(number:string,panel:string|undefined,offset:number)=>references.push({request:{label:`Figure ${number}`,number,panel:panel?.toUpperCase()},offset});
        add(first,match[3],match.index);
        let offset=match.index+match[0].length;
        while(match[3]){
            const next=/^\s*[·,/&]\s*(?:(S?\d+)\s*)?([a-z])(?!\w)/i.exec(text.slice(offset));
            if(!next)break;
            const number=next[1]?.toUpperCase();
            add(number&&first.startsWith('S')&&!number.startsWith('S')?'S'+number:number||first,next[2],offset);
            offset+=next[0].length;
        }
    }
    return references;
}
export function readAnswerFigures(text:string) {
    const line=text.match(/^PAPER_FIGURES:[ \t]*(.*)$/m);
    if(!line)return {answer:text,figures:[] as FigureRequest[]};
    const answer=text.replace(line[0],'').trim();
    const body=answer.split(/^FOLLOW_UPS:/m,1)[0];
    const mentions=figureRequests(body);
    try{
        const labels:unknown=JSON.parse(line[1]);
        if(Array.isArray(labels)){
            const requested=labels.flatMap(label=>typeof label==='string'?answerFigureReferences(label).map(ref=>ref.request):[]);
            const explicitPanels=new Set(requested.filter(request=>request.panel).map(request=>request.number));
            const chosen=new Map<string,FigureRequest>();
            for(const request of requested){
                if(!request.panel&&explicitPanels.has(request.number))continue;
                const mention=request.panel
                    ? figurePanelMention(body,request)?request:undefined
                    : mentions.find(item=>item.number===request.number);
                if(mention)chosen.set(mention.label+(mention.panel||''),mention);
            }
            const references=answerFigureReferences(body);
            const order=(request:FigureRequest)=>references.find(ref=>ref.request.number===request.number&&(!request.panel||request.panel===ref.request.panel))?.offset??Infinity;
            return {answer,figures:[...chosen.values()].sort((a,b)=>order(a)-order(b))};
        }
    }catch{/* A missing figure list must not hide the answer. */}
    return {answer,figures:[] as FigureRequest[]};
}
function figurePattern(request:FigureRequest) {
    if (!request.number.startsWith('S')) return pdfFigureLabel+request.number;
    const number=request.number.slice(1);
    return `(?:${pdfFigureLabel}S\\s*${number}|supplement(?:ary|al)?\\s+${pdfFigureLabel}(?:S\\s*)?${number})`;
}
export function figureMention(text:string,request:FigureRequest):boolean {
    return new RegExp(`(?:\\b|(?=그림))${figurePattern(request)}(?![\\d])`,'i').test(text);
}
export function figurePanelMention(text:string,request:FigureRequest):boolean {
    text=plainFigureText(text);
    if(!request.panel)return figureMention(text,request);
    return answerFigureReferences(text).some(ref=>ref.request.number===request.number&&ref.request.panel===request.panel)
        ||new RegExp(`(?:\\b|(?=그림))${figurePattern(request)}\\s*[-–]?\\s*${request.panel}(?![\\da-z])`,'i').test(text);
}
export function captionHeading(line:string,request:FigureRequest):boolean {
    return new RegExp(`^\\s*${figurePattern(request)}\\s*[.:|–—-]`,'i').test(line);
}
export function figureCaption(lines:string[],request:FigureRequest):string|undefined {
    const pattern=new RegExp(`^\\s*${figurePattern(request)}(?![\\da-z])(?:\\s*[.:|–—-]|\\s+)`,'i');
    return lines.find(line=>captionHeading(line,request))??lines.find(line=>pattern.test(line));
}
export function indexedFigureHeadings(text:string) {
    const heading=new RegExp(`(?:\\b|(?=그림))(?:supplement(?:ary|al)?\\s+)?${pdfFigureLabel}(?:S\\s*)?\\d+\\s*[.:|–—-]\\s+`,'gi');
    return [...text.matchAll(heading)].flatMap(match=>{
        const label=match[0].replace(/f\s*i\s*g(?:\s*u\s*r\s*e)?\.?/i,'Figure ').replace(/\bS\s+(?=\d)/i,'S');
        const figure=figureRequests(label)[0];
        const title=text.slice(match.index!+match[0].length).match(/^[^\r\n.!?]{8,160}/)?.[0].replace(/\s+/g,' ').trim();
        return figure&&title ? [{figure,title}] : [];
    });
}
export function textLines(items:{str:string;transform:number[]}[]):string[]{
    const lines:{y:number;parts:{x:number;text:string}[]}[]=[];
    for(const item of items){if(!item.str.trim())continue;const y=item.transform[5];let line=lines.find(row=>Math.abs(row.y-y)<2);if(!line){line={y,parts:[]};lines.push(line);}line.parts.push({x:item.transform[4],text:item.str});}
    return lines.sort((a,b)=>b.y-a.y).map(line=>line.parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(' '));
}
