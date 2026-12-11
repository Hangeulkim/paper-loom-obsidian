import {getDocument,PDFWorker,type RenderTask} from 'pdfjs-dist';
import workerSource from 'pdfjs-dist/build/pdf.worker.mjs?text';
import {captionHeading,figureCaption,figureMention,textLines,type FigureRequest} from './figure-question';
import type {PdfIndex} from './pdf-index';
export class FigureLocationError extends Error {
    constructor(message:string, readonly reason:'missing'|'ambiguous') { super(message); }
}
export async function numberedFigure(data:ArrayBuffer,index:PdfIndex,request:FigureRequest,signal:AbortSignal,resourceBase=''){
    signal.throwIfAborted();
    const candidates=index.pages.filter(page=>figureMention(page.text,request));
    if(!candidates.length)throw new FigureLocationError(`${request.label}을 색인된 PDF에서 찾지 못했습니다.`,'missing');
    const url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'})),worker=new Worker(url,{type:'module'}),pdfWorker=PDFWorker.create({port:worker});
    const loading=getDocument({data:new Uint8Array(data.slice(0)),worker:pdfWorker,...(resourceBase?{cMapUrl:`${resourceBase}cmaps/`,cMapPacked:true,standardFontDataUrl:`${resourceBase}standard_fonts/`,wasmUrl:`${resourceBase}wasm/`,iccUrl:`${resourceBase}iccs/`}:{})});
    let task:RenderTask|undefined;let rejectAbort:(error:unknown)=>void=()=>{};
    const cancelled=new Promise<never>((_,reject)=>rejectAbort=reject);
    const abort=()=>{rejectAbort(new DOMException('Figure 찾기 취소','AbortError'));task?.cancel();void loading.destroy().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
    try{
        const pdf=await Promise.race([loading.promise,cancelled]);const found:{page:number;caption:string;text:string}[]=[];
        for(const candidate of candidates){signal.throwIfAborted();const page=await Promise.race([pdf.getPage(candidate.page),cancelled]),content=await Promise.race([page.getTextContent(),cancelled]);const items=content.items.filter((x):x is typeof x & {str:string;transform:number[]}=>'str' in x);const caption=figureCaption(textLines(items),request);if(caption)found.push({page:candidate.page,caption,text:items.map(x=>x.str).join(' ')});}
        if(!found.length)throw new FigureLocationError(`${request.label}의 본문 언급은 있지만 그림 캡션 위치를 확인하지 못했습니다.`,'missing');
        const headings=found.filter(candidate=>captionHeading(candidate.caption,request));
        const matches=headings.length?headings:found;
        if(matches.length!==1)throw new FigureLocationError(`${request.label} 캡션 후보가 PDF p.${found.map(x=>x.page).join(', ')}에 있습니다. 해당 그림 영역을 선택해 질문하세요.`,'ambiguous');
        const match=matches[0],page=await Promise.race([pdf.getPage(match.page),cancelled]),viewport=page.getViewport({scale:4}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        task=page.render({canvas,viewport});await Promise.race([task.promise,cancelled]);signal.throwIfAborted();
        return {...match,image:Buffer.from(canvas.toDataURL('image/png').split(',')[1],'base64'),label:request.label,panel:request.panel,rects:[{x:0,y:0,width:1,height:1}]};
    }finally{signal.removeEventListener('abort',abort);task?.cancel();const timer=setTimeout(()=>{pdfWorker.destroy();worker.terminate();},1000);void loading.destroy().catch(()=>{}).finally(()=>{clearTimeout(timer);pdfWorker.destroy();worker.terminate();});URL.revokeObjectURL(url);}
}
