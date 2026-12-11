import { pageWithinBudget, pdfErrorMessage } from './pdf-support';
import { createHash } from 'node:crypto';
import { getDocument, PDFWorker } from 'pdfjs-dist';
import workerSource from 'pdfjs-dist/build/pdf.worker.mjs?text';
export interface PdfIndex { hash:string; pages:{page:number;text:string}[]; totalPages:number; truncated:boolean; metadataTitle?:string }
export async function indexPdf(data:ArrayBuffer, signal:AbortSignal, progress:(page:number,total:number)=>void,resourceBase='',maxPages=0,maxCharacters=0):Promise<PdfIndex> {
    signal.throwIfAborted();
    const hash=createHash('sha256').update(Buffer.from(data)).digest('hex');
    const url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
    const worker=new Worker(url,{type:'module'}), pdfWorker=PDFWorker.create({port:worker});
    const loading=getDocument({data:new Uint8Array(data.slice(0)),worker:pdfWorker,...(resourceBase?{cMapUrl:`${resourceBase}cmaps/`,cMapPacked:true,standardFontDataUrl:`${resourceBase}standard_fonts/`,wasmUrl:`${resourceBase}wasm/`,iccUrl:`${resourceBase}iccs/`}:{})});
    let rejectAbort:(reason:unknown)=>void = () => {};
    const cancelled=new Promise<never>((_,reject)=>rejectAbort=reject);
    const abort=()=>{rejectAbort(new DOMException('원문 색인 취소','AbortError'));void loading.destroy().catch(()=>{});pdfWorker.destroy();worker.terminate();};
    signal.addEventListener('abort',abort,{once:true});
    try {
        const pdf=await Promise.race([loading.promise,cancelled]); signal.throwIfAborted();
        if(!Number.isSafeInteger(maxPages)||maxPages<0||!Number.isSafeInteger(maxCharacters)||maxCharacters<0)throw new Error('PDF 색인 한도는 0 이상의 정수로 지정하세요.');
        const limit=maxPages||pdf.numPages,charLimit=maxCharacters||Infinity;
        const result:PdfIndex={hash,pages:[],totalPages:pdf.numPages,truncated:pdf.numPages>limit};let characters=0;
        try{const metadata=await Promise.race([pdf.getMetadata(),cancelled]);const title=(metadata.info as {Title?:unknown})?.Title;if(typeof title==='string'&&title.trim())result.metadataTitle=title.trim();}catch{signal.throwIfAborted();}
        for(let page=1;page<=Math.min(pdf.numPages,limit);page++) {
            signal.throwIfAborted();progress(page,pdf.numPages);
            const proxy=await Promise.race([pdf.getPage(page),cancelled]);
            const content=await Promise.race([proxy.getTextContent(),cancelled]);signal.throwIfAborted();
            const text=content.items.filter((item):item is typeof item & {str:string}=>'str' in item).map(item=>item.str).join(' ');
            const bounded=pageWithinBudget(text,charLimit-characters);
            if(bounded.text.length)result.pages.push({page,text:bounded.text});characters+=bounded.text.length;
            if(bounded.truncated || (characters>=charLimit && page<pdf.numPages)){result.truncated=true;break;}
        }
        return result;
    } catch(error) {
        signal.throwIfAborted();
        throw new Error(pdfErrorMessage(error));
    } finally {
        signal.removeEventListener('abort',abort);
        const timer=setTimeout(()=>{pdfWorker.destroy();worker.terminate();},1000);
        void loading.destroy().catch(()=>{}).finally(()=>{clearTimeout(timer);pdfWorker.destroy();worker.terminate();});
        URL.revokeObjectURL(url);
    }
}
