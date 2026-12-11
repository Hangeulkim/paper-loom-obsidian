/** Pair only exact normalized filenames; never guess that different papers share a conversation. */
export function importStem(name: string): string {
    return name.replace(/\.[^.]+$/, '').replace(/(?:[\s._—-]+(?:discussion|conversation|chat|대화))(?:[\s._—-]*\d+)?$/i, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
export function matchImport(name: string, pdfNames: string[]): number | undefined {
    const matches=pdfNames.map((n,i)=>importStem(n)===importStem(name)?i:-1).filter(i=>i>=0);
    return matches.length===1?matches[0]:undefined;
}
export function importFileTitle(name: string): string {return name.replace(/\.[^.]+$/, '').normalize('NFC').trim();}
export interface MoonlightInput {localPdf?:boolean;paperId?:string;title:string;doi:string;url:string;keywords:string;conversation:string;conversationTitle?:string;conversationKey?:string;
 conversationTurns?:{role:'user'|'assistant';text:string}[];pdf?:ArrayBuffer}

export interface ConversationFile {size:number;text():Promise<string>}
export function checkConversationFileSize(file:ConversationFile,maxMb:number):void {
    if(!Number.isFinite(maxMb)||maxMb<0)throw new Error('대화 파일 크기 한도는 0 이상의 숫자로 지정하세요.');
    if(!Number.isSafeInteger(file.size)||file.size<0)throw new Error('대화 파일 크기를 확인할 수 없습니다.');
    if(maxMb>0&&file.size>maxMb*1024*1024)throw new Error('대화 파일이 설정한 크기 한도를 초과했습니다. 설정에서 한도를 변경하거나 0(제한 없음)을 지정하세요.');
}
export async function readConversationFile(file:ConversationFile,maxMb:number,signal:AbortSignal):Promise<string> {
    signal.throwIfAborted();checkConversationFileSize(file,maxMb);
    const text=await file.text();signal.throwIfAborted();return text;
}
