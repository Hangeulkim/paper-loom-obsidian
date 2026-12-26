import {getDocument,PDFWorker,type PDFDocumentProxy,type PDFPageProxy,type RenderTask} from 'pdfjs-dist';
import type {TextItem} from 'pdfjs-dist/types/src/display/api';
import workerSource from 'pdfjs-dist/build/pdf.worker.mjs?text';
import {captionHeading,figureCaption,figureMention,textLines,type FigureRequest} from './figure-question';
import type {PdfIndex} from './pdf-index';
import {figureCrop,labeledFigureCrop,precedingPageFigureCrop,startsWithFigureCaption} from './figure-crop';
import type {NormalRect} from './geometry';
import type {AnswerPhase,AnswerTiming} from './answer-timing';
export class FigureLocationError extends Error {
    constructor(message:string, readonly reason:'missing'|'ambiguous') { super(message); }
}
async function withFigurePdf<T>(data:ArrayBuffer,signal:AbortSignal,resourceBase:string,
    work:(pdf:PDFDocumentProxy,cancelled:Promise<never>,render:(task:RenderTask)=>Promise<void>)=>Promise<T>,timing?:AnswerTiming){
    signal.throwIfAborted();
    const url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'})),worker=new Worker(url,{type:'module'}),pdfWorker=PDFWorker.create({port:worker});
    const loading=getDocument({data:new Uint8Array(data.slice(0)),worker:pdfWorker,...(resourceBase?{cMapUrl:`${resourceBase}cmaps/`,cMapPacked:true,standardFontDataUrl:`${resourceBase}standard_fonts/`,wasmUrl:`${resourceBase}wasm/`,iccUrl:`${resourceBase}iccs/`}:{})});
    let task:RenderTask|undefined;let rejectAbort:(error:unknown)=>void=()=>{};
    const cancelled=new Promise<never>((_,reject)=>rejectAbort=reject);
    const abort=()=>{rejectAbort(new DOMException('Figure 찾기 취소','AbortError'));task?.cancel();void loading.destroy().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
    try{
        const open=()=>Promise.race([loading.promise,cancelled]);
        const pdf=await (timing?timing.measure('pdf-open',signal,open):open());
        return await work(pdf,cancelled,async next=>{task=next;await Promise.race([task.promise,cancelled]);});
    }finally{signal.removeEventListener('abort',abort);task?.cancel();const timer=setTimeout(()=>{pdfWorker.destroy();worker.terminate();},1000);void loading.destroy().catch(()=>{}).finally(()=>{clearTimeout(timer);pdfWorker.destroy();worker.terminate();});URL.revokeObjectURL(url);}
}

async function renderCrop(page:PDFPageProxy,rect:NormalRect,canvas:HTMLCanvasElement,render:(task:RenderTask)=>Promise<void>,signal:AbortSignal,scale=4){
    const viewport=page.getViewport({scale});
    const left=Math.floor(rect.x*viewport.width),top=Math.floor(rect.y*viewport.height);
    canvas.width=Math.ceil((rect.x+rect.width)*viewport.width)-left;
    canvas.height=Math.ceil((rect.y+rect.height)*viewport.height)-top;
    await render(page.render({canvas,viewport,intent:'print',transform:[1,0,0,1,-left,-top]}));
    signal.throwIfAborted();
    return Buffer.from(canvas.toDataURL('image/png').split(',')[1],'base64');
}

export function figureFromSavedRegion(data:ArrayBuffer,pageNumber:number,region:NormalRect,request:FigureRequest,signal:AbortSignal,resourceBase:string){
    return withFigurePdf(data,signal,resourceBase,async(pdf,cancelled,render)=>{
        const page=await Promise.race([pdf.getPage(pageNumber),cancelled]);
        const canvas=document.createElement('canvas');
        let panel:NormalRect|undefined;
        if(request.panel&&page.rotate%360===0){
            const viewport=page.getViewport({scale:1});
            const content=await Promise.race([page.getTextContent(),cancelled]);
            canvas.width=Math.ceil(viewport.width);
            canvas.height=Math.ceil(viewport.height);
            await render(page.render({canvas,viewport,intent:'print'}));
            const pixels=canvas.getContext('2d')?.getImageData(0,0,canvas.width,canvas.height);
            const left=Math.max(0,region.x-.012),right=Math.min(1,region.x+region.width+.012);
            const bounds={...region,x:left,width:right-left};
            if(pixels)panel=labeledFigureCrop(content.items.filter((item):item is TextItem=>'str' in item),viewport,request,pixels,true,bounds);
        }
        return {image:await renderCrop(page,panel||region,canvas,render,signal),wholeFigure:!!request.panel&&!panel,page:pageNumber};
    });
}

export function numberedFigure(data:ArrayBuffer,index:PdfIndex|number,request:FigureRequest,signal:AbortSignal,resourceBase='',cropOnly=false,timing?:AnswerTiming,preferPanel=false,scale=4){
    const measure=<T>(phase:AnswerPhase,work:()=>Promise<T>)=>timing?timing.measure(phase,signal,work):work();
    signal.throwIfAborted();
    const candidates=typeof index==='number'?[index]:index.pages.filter(page=>figureMention(page.text,request)).map(page=>page.page);
    if(!candidates.length)return Promise.reject(new FigureLocationError(`${request.label}을 색인된 PDF에서 찾지 못했습니다.`,'missing'));
    return withFigurePdf(data,signal,resourceBase,async(pdf,cancelled,render)=>{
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
            if(!matches.length&&typeof index==='number'&&index<pdf.numPages){
                const next=await Promise.race([pdf.getPage(index+1),cancelled]);
                const content=await Promise.race([next.getTextContent(),cancelled]);
                const items=content.items.filter((item):item is TextItem=>'str' in item);
                const caption=figureCaption(textLines(items),request);
                if(caption&&startsWithFigureCaption(items,next.getViewport({scale:1}),request))matches.push({page:next,caption,items});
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
            // These canvases are offscreen. Print intent does not wait for a window animation frame.
            await render(page.render({canvas,viewport:preview,intent:'print',recordImages:true}));
            signal.throwIfAborted();
            const pixels=()=>{
                const context=canvas.getContext('2d',{willReadFrequently:true});
                if(!context)throw new Error('Figure 미리보기에서 그림 영역을 읽지 못했습니다.');
                return context.getImageData(0,0,canvas.width,canvas.height);
            };
            let panelCrop=preferPanel&&request.panel&&page.rotate%360===0?labeledFigureCrop(items,preview,request,pixels(),true):undefined;
            let crop=page.rotate%360===0?(panelCrop||labeledFigureCrop(items,preview,request,pixels(),false)
                ||figureCrop(items,preview,request,page.imageCoordinates,pixels)):undefined;
            let drawingPage=page;
            if(!crop&&page.pageNumber>1&&page.rotate%360===0&&startsWithFigureCaption(items,preview,request)){
                const previous=await Promise.race([pdf.getPage(page.pageNumber-1),cancelled]);
                if(previous.rotate%360===0){
                    const viewport=previous.getViewport({scale:1});
                    const content=await Promise.race([previous.getTextContent(),cancelled]);
                    canvas.width=Math.ceil(viewport.width);
                    canvas.height=Math.ceil(viewport.height);
                    await render(previous.render({canvas,viewport,intent:'print'}));
                    const earlierItems=content.items.filter((item):item is TextItem=>'str' in item);
                    const bitmap=pixels();
                    crop=precedingPageFigureCrop(earlierItems,viewport,bitmap);
                    if(crop){
                        drawingPage=previous;
                        if(preferPanel&&request.panel)panelCrop=labeledFigureCrop(earlierItems,viewport,request,bitmap,true,crop);
                        if(panelCrop)crop=panelCrop;
                    }
                }
            }
            const rect=crop||{x:0,y:0,width:1,height:1};
            const figure={page:drawingPage.pageNumber,...(drawingPage===page?{}:{captionPage:page.pageNumber}),...(panelCrop?{panelCropped:true}:{}),
                caption,text:items.map(item=>item.str).join(' '),label:request.label,panel:request.panel,rects:[rect]};
            if(cropOnly&&!crop)return {...figure,image:undefined};
            return {...figure,image:await renderCrop(drawingPage,rect,canvas,render,signal,scale)};
        });
    },timing);
}
