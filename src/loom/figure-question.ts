export interface FigureRequest {label:string;number:string;panel?:string}
// PDF small caps may be extracted as separate letter items.
const pdfFigureLabel='(?:f\\s*i\\s*g(?:\\s*u\\s*r\\s*e)?\\.?\\s*|그림\\s*)';
export function figureRequest(question:string):FigureRequest|undefined {
    const matches=[...question.matchAll(/(?:(\bsupplement(?:ary|al)?\s+)?\bfig(?:ure)?\.?\s*|그림\s*)(S?\d+)(?:\s*[-–]\s*([a-z])|([a-z]))?(?![\w\d])/gi)];
    if(!matches.length)return;
    const labels=[...new Set(matches.map(m=>(m[1] ? 'S'+m[2].replace(/^S/i,'') : m[2]).toUpperCase()))];
    if(labels.length!==1)throw new Error('한 번에 설명할 Figure 번호 하나를 지정하세요. 여러 그림은 각각 질문할 수 있습니다.');
    return {label:`Figure ${labels[0]}`,number:labels[0],panel:(matches[0][3]||matches[0][4])?.toUpperCase()};
}
function figurePattern(request:FigureRequest) {
    if (!request.number.startsWith('S')) return pdfFigureLabel+request.number;
    const number=request.number.slice(1);
    return `(?:${pdfFigureLabel}S\\s*${number}|supplement(?:ary|al)?\\s+${pdfFigureLabel}(?:S\\s*)?${number})`;
}
export function figureMention(text:string,request:FigureRequest):boolean {
    return new RegExp(`(?:\\b|(?=그림))${figurePattern(request)}(?![\\d])`,'i').test(text);
}
export function captionHeading(line:string,request:FigureRequest):boolean {
    return new RegExp(`^\\s*${figurePattern(request)}\\s*[.:|–—-]`,'i').test(line);
}
export function figureCaption(lines:string[],request:FigureRequest):string|undefined {
    const pattern=new RegExp(`^\\s*${figurePattern(request)}(?![\\da-z])(?:\\s*[.:|–—-]|\\s+)`,'i');
    return lines.find(line=>captionHeading(line,request))??lines.find(line=>pattern.test(line));
}
export function textLines(items:{str:string;transform:number[]}[]):string[]{
    const lines:{y:number;parts:{x:number;text:string}[]}[]=[];
    for(const item of items){if(!item.str.trim())continue;const y=item.transform[5];let line=lines.find(row=>Math.abs(row.y-y)<2);if(!line){line={y,parts:[]};lines.push(line);}line.parts.push({x:item.transform[4],text:item.str});}
    return lines.sort((a,b)=>b.y-a.y).map(line=>line.parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(' '));
}
