import {getDocument,PDFWorker,type PDFPageProxy,type RenderTask} from 'pdfjs-dist';
import type {TextItem} from 'pdfjs-dist/types/src/display/api';
import workerSource from 'pdfjs-dist/build/pdf.worker.mjs?text';
import {captionHeading,figureCaption,figureMention,textLines,type FigureRequest} from './figure-question';
import type {PdfIndex} from './pdf-index';
import {figureCrop} from './figure-crop';
import type {AnswerPhase,AnswerTiming} from './answer-timing';
export class FigureLocationError extends Error {
    constructor(message:string, readonly reason:'missing'|'ambiguous') { super(message); }
}
export async function numberedFigure(data:ArrayBuffer,index:PdfIndex|number,request:FigureRequest,signal:AbortSignal,resourceBase='',cropOnly=false,timing?:AnswerTiming,scale=4){
    const measure=<T>(phase:AnswerPhase,work:()=>Promise<T>)=>timing?timing.measure(phase,signal,work):work();
    signal.throwIfAborted();
    const candidates=typeof index==='number'?[index]:index.pages.filter(page=>figureMention(page.text,request)).map(page=>page.page);
    if(!candidates.length)throw new FigureLocationError(`${request.label}을 색인된 PDF에서 찾지 못했습니다.`,'missing');
    const url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'})),worker=new Worker(url,{type:'module'}),pdfWorker=PDFWorker.create({port:worker});
    const loading=getDocument({data:new Uint8Array(data.slice(0)),worker:pdfWorker,...(resourceBase?{cMapUrl:`${resourceBase}cmaps/`,cMapPacked:true,standardFontDataUrl:`${resourceBase}standard_fonts/`,wasmUrl:`${resourceBase}wasm/`,iccUrl:`${resourceBase}iccs/`}:{})});
    let task:RenderTask|undefined;let rejectAbort:(error:unknown)=>void=()=>{};
    const cancelled=new Promise<never>((_,reject)=>rejectAbort=reject);
    const abort=()=>{rejectAbort(new DOMException('Figure 찾기 취소','AbortError'));task?.cancel();void loading.destroy().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
    try{
        const pdf=await measure('pdf-open',()=>Promise.race([loading.promise,cancelled]));
        const found=await measure('pdf-caption-scan',async()=>{
            const matches:{page:PDFPageProxy;caption:string;items:TextItem[]}[]=[];
            for(const candidate of candidates){
                signal.throwIfAborted();
                const page=await Promise.race([pdf.getPage(candidate),cancelled]);
                const content=await Promise.race([page.getTextContent(),cancelled]);
                const items=content.items.filter((item):item is TextItem=>'str' in item);
                const caption=figureCaption(textLines(items),request);
                if(caption)matches.push({page,caption,items});
            }
            return matches;
        });
        if(!found.length)throw new FigureLocationError(`${request.label}의 본문 언급은 있지만 그림 캡션 위치를 확인하지 못했습니다.`,'missing');
        const headings=found.filter(candidate=>captionHeading(candidate.caption,request));
        const matches=headings.length?headings:found;
        if(matches.length!==1)throw new FigureLocationError(`${request.label} 캡션 후보가 PDF p.${found.map(x=>x.page.pageNumber).join(', ')}에 있습니다. 해당 그림 영역을 선택해 질문하세요.`,'ambiguous');
        const {page,items,caption}=matches[0];
        return await measure('pdf-render',async()=>{
            const preview=page.getViewport({scale:1});
            const canvas=document.createElement('canvas');
            canvas.width=Math.ceil(preview.width);
            canvas.height=Math.ceil(preview.height);
            task=page.render({canvas,viewport:preview,recordImages:true});
            await Promise.race([task.promise,cancelled]);
            signal.throwIfAborted();
            const crop=page.rotate%360===0 ? figureCrop(items,preview,request,page.imageCoordinates,()=>{
                const context=canvas.getContext('2d',{willReadFrequently:true});
                if(!context)throw new Error('Figure 미리보기에서 그림 영역을 읽지 못했습니다.');
                return context.getImageData(0,0,canvas.width,canvas.height);
            }) : undefined;
            const rect=crop||{x:0,y:0,width:1,height:1};
            const figure={page:page.pageNumber,caption,text:items.map(item=>item.str).join(' '),label:request.label,panel:request.panel,rects:[rect]};
            if(cropOnly&&!crop)return {...figure,image:undefined};
            const viewport=page.getViewport({scale});
            const left=Math.floor(rect.x*viewport.width),top=Math.floor(rect.y*viewport.height);
            canvas.width=Math.ceil((rect.x+rect.width)*viewport.width)-left;
            canvas.height=Math.ceil((rect.y+rect.height)*viewport.height)-top;
            task=page.render({canvas,viewport,transform:[1,0,0,1,-left,-top]});
            await Promise.race([task.promise,cancelled]);
            signal.throwIfAborted();
            return {...figure,image:Buffer.from(canvas.toDataURL('image/png').split(',')[1],'base64')};
        });
    }finally{signal.removeEventListener('abort',abort);task?.cancel();const timer=setTimeout(()=>{pdfWorker.destroy();worker.terminate();},1000);void loading.destroy().catch(()=>{}).finally(()=>{clearTimeout(timer);pdfWorker.destroy();worker.terminate();});URL.revokeObjectURL(url);}
}
