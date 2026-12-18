import { setIcon } from 'obsidian';
import {zoomPicker} from './reader-zoom';
import {readerKeys} from './reader-shortcuts';
import {highlightParts} from './search-highlight';
import { pdfErrorMessage } from './pdf-support';
import { getDocument, PDFWorker, TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerSource from 'pdfjs-dist/build/pdf.worker.mjs?text';
import { normalRect, type NormalRect } from './geometry';
export interface Annotation { id: string; page: number; quote: string; rects: NormalRect[]; note?: string; translation?: string; at: string }
export interface PdfSelection { page: number; quote: string; rects: NormalRect[]; image?: Buffer }
interface PdfPageView { number:number; el:HTMLElement; canvas:HTMLCanvasElement; layer:HTMLElement; overlays:HTMLElement; textLayer?:TextLayer; task?:RenderTask; rendered:boolean; pending?:Promise<void> }
export class PaperPdfViewer {
    private worker: Worker;
    private workerUrl: string;
    private loading;
    private ready:Promise<void>;
    private zoom:ReturnType<typeof zoomPicker>;
    private pdfWorker: PDFWorker;
    private pdf: PDFDocumentProxy | null = null;
    private figureRenderTasks=new Set<RenderTask>();
    private figureGeneration=0;
    private closed = false;
    private generation = 0;
    private resizeObserver?: ResizeObserver;
    private observer?: IntersectionObserver;
    private renderedWidth = 0;
    private get pageWidth(){return Math.round(this.host.clientWidth*this.zoomPercent/100);}
    private resizing=false;
    private resizeAnchor?:number;
    private jumpDuringResize?:number;
    private pageNumber = 1;
    private pages = new Map<number,PdfPageView>();
    private status: HTMLElement;
    private pageCount:HTMLElement;
    private pageInput: HTMLInputElement;
    private toolbar:HTMLElement;
    private get current(){return this.pages.get(this.pageNumber)!;}
    private get pageEl(){return this.current.el;}
    private get layer(){return this.current.layer;}
    private get canvas(){return this.current.canvas;}
    private get overlays(){return this.current.overlays;}
    private get textLayer(){return this.current?.textLayer;}
    private figureMode = false;
    private selection: PdfSelection | null = null;
    private searchTerms:string[]=[];
    setSearchTerms(terms:string[]){this.searchTerms=terms;this.paintSearch();}
    private paintSearch(){for(const state of this.pages.values())for(const span of Array.from(state.layer.querySelectorAll<HTMLElement>("span[role=presentation]"))){const text=span.textContent||"";span.replaceChildren();for(const part of highlightParts(text,this.searchTerms)){const node=part.match?this.host.ownerDocument.createElement("mark"):this.host.ownerDocument.createTextNode(part.text);if(part.match)node.textContent=part.text;span.appendChild(node);}}}
    private start: {x:number;y:number} | null = null;
    constructor(private host: HTMLElement, data: ArrayBuffer, private annotations: () => Annotation[], private selected: (selection: PdfSelection) => void, private initialPage = 1, private moved: (page:number) => void = () => {}, resourceBase = '', focus?:{active:boolean;toggle:()=>void}, private zoomPercent=100, zoomChanged?:(value:number)=>void, source?:{label:string;back?:()=>void}) {
        this.workerUrl = URL.createObjectURL(new Blob([workerSource], {type:'text/javascript'}));
        this.worker = new Worker(this.workerUrl, {type:'module'});
        const pdfWorker = this.pdfWorker = PDFWorker.create({port:this.worker});
        this.loading = getDocument({data:new Uint8Array(data.slice(0)),worker:pdfWorker,ownerDocument:host.ownerDocument,...(resourceBase?{cMapUrl:`${resourceBase}cmaps/`,cMapPacked:true,standardFontDataUrl:`${resourceBase}standard_fonts/`,wasmUrl:`${resourceBase}wasm/`,iccUrl:`${resourceBase}iccs/`}:{})});
        this.resizeObserver=new ResizeObserver(()=>{if(this.pdf&&!this.closed&&this.pageWidth!==this.renderedWidth)void this.relayout();});
        this.resizeObserver.observe(host);
        const toolbar = this.toolbar=host.createDiv({cls:'pl-pdf-tools'});
        toolbar.setAttribute('role','toolbar');
        toolbar.setAttribute('aria-label','PDF 탐색');
        const navigation=toolbar.createDiv({cls:'pl-pdf-tool-group'});
        const iconButton=(label:string,icon:string,action:()=>unknown)=>{
            const button=navigation.createEl('button',{cls:'pl-reader-icon',attr:{'aria-label':label,title:label}});
            setIcon(button,icon);
            button.onclick=()=>{void action();};
            return button;
        };
        const previous=iconButton('이전 페이지','chevron-left',()=>this.stepPage(-1));
        previous.title+=` (${readerKeys.previous} / ←)`;
        previous.setAttribute('aria-keyshortcuts',readerKeys.previous+' ArrowLeft');
        const input=this.pageInput=navigation.createEl('input',{type:'number',attr:{'aria-label':'이동할 PDF 페이지',title:'페이지 번호를 입력하고 Enter'}});
        input.min='1';input.value=String(this.initialPage);
        this.pageCount=navigation.createSpan({cls:'pl-pdf-page-count'});
        const jump=()=>this.show(Number(input.value));
        input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void jump();}});
        iconButton('페이지 이동','corner-down-left',jump);
        const next=iconButton('다음 페이지','chevron-right',()=>this.stepPage(1));
        next.title+=` (${readerKeys.next} / →)`;
        next.setAttribute('aria-keyshortcuts',readerKeys.next+' ArrowRight');
        this.zoom=zoomPicker(toolbar,host,'논문 배율',this.zoomPercent,value=>{
            this.zoomPercent=value;
            zoomChanged?.(value);
            void this.relayout();
        },true);
        const options=toolbar.createEl('details',{cls:'pl-pdf-options'});
        options.createEl('summary',{text:'PDF 도구'});
        const selection=options.createDiv({cls:'pl-pdf-options-body'});
        const button=(label:string,action:()=>unknown)=>{
            const control=selection.createEl('button',{text:label});
            control.onclick=()=>{options.open=false;void action();};
            return control;
        };
        if(!source){
            const figure=button('그림 영역 선택',()=>{this.figureMode=!this.figureMode;figure.textContent=this.figureMode?'그림 선택 끝내기':'그림 영역 선택';toolbar.toggleClass('is-selecting-figure',this.figureMode);for(const state of this.pages.values())state.el.toggleClass('pl-figure-mode',this.figureMode);});
            button('선택 문장 가져오기',()=>this.capture());
        }
        if(focus){let active=focus.active;const b=button(active?'도우미 함께 보기':'논문만 보기',()=>{this.resizeAnchor=this.pageNumber;active=!active;b.textContent=active?'도우미 함께 보기':'논문만 보기';focus.toggle();void this.relayout();});b.dataset.readerFocus='true';b.title=`논문만 보기 전환 (${readerKeys.focusMode})`;b.setAttribute('aria-keyshortcuts',readerKeys.focusMode);}
        selection.createEl('small',{text:`${readerKeys.previous}/${readerKeys.next} 페이지 · ${readerKeys.up}/${readerKeys.down} 스크롤 · ${readerKeys.zoomOut}/${readerKeys.zoomIn} 배율 · ${readerKeys.resetZoom} 초기화 · ${readerKeys.question} 질문 입력`});
        if(source){
            const location=toolbar.createDiv({cls:'pl-pdf-source pl-control-row'});
            location.createEl('span',{text:source.label,attr:{title:source.label}});
            if(source.back)location.createEl('button',{text:'원문으로 돌아가기',attr:{type:'button'}}).onclick=source.back;
        }
        this.status=toolbar.createEl('span',{cls:'pl-pdf-status',text:'PDF 불러오는 중…'});
        host.addEventListener('scroll',this.onScroll,{passive:true});
        this.ready=this.loading.promise.then(async pdf=>{if(this.closed)return;this.pdf=pdf;await this.createPages();}).catch(e=>{if(!this.closed)this.status.textContent=`PDF 표시 실패: ${pdfErrorMessage(e)} · 목록의 PDF 열기를 사용하세요.`;});
        void this.show(this.initialPage);
    }
    private activate(n:number){if(!this.pdf)return;this.pageNumber=n;this.pageInput.value=String(n);this.pageInput.max=String(this.pdf.numPages);this.moved(n);this.pageCount.textContent=`/ ${this.pdf.numPages}`;this.status.textContent='';}
    private onScroll=()=>{
        if(this.closed||this.resizing||!this.pdf||this.pageWidth!==this.renderedWidth)return;
        const bounds=this.host.getBoundingClientRect(),target=bounds.top+this.toolbar.offsetHeight+Math.min(60,this.host.clientHeight/6);
        let best=this.pageNumber,distance=Infinity;
        for(const state of this.pages.values()){const r=state.el.getBoundingClientRect(),d=target<r.top?r.top-target:target>r.bottom?target-r.bottom:0;if(d<distance){best=state.number;distance=d;}if(r.bottom>bounds.top-600&&r.top<bounds.bottom+600)void this.renderPage(state.number);}
        if(best!==this.pageNumber)this.activate(best);
        for(const state of this.pages.values())if(Math.abs(state.number-best)>3&&state.rendered){state.textLayer?.cancel();state.textLayer=undefined;state.layer.empty();state.canvas.width=0;state.rendered=false;}

    };
    private async createPages(){
        if(!this.pdf)return;
        const first=await this.pdf.getPage(1);if(this.closed)return;
        const original=first.getViewport({scale:1});this.renderedWidth=this.pageWidth;
        const width=Math.max(1,this.pageWidth);
        this.observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting)void this.renderPage(Number((entry.target as HTMLElement).dataset.page));},{root:this.host,rootMargin:'600px'});
        for(let n=1;n<=this.pdf.numPages;n++){
            const el=this.host.createDiv({cls:'pl-pdf-page'});el.dataset.page=String(n);el.setAttribute('aria-label',`PDF 페이지 ${n}`);el.style.width=`${width}px`;el.style.height=`${width*original.height/original.width}px`;
            const state:PdfPageView={number:n,el,canvas:el.createEl('canvas'),layer:el.createDiv({cls:'textLayer'}),overlays:el.createDiv({cls:'pl-pdf-overlays'}),rendered:false};state.canvas.width=0;this.pages.set(n,state);
            state.layer.addEventListener('mouseup',()=>{this.activate(n);if(!this.figureMode)this.capture();});
            el.addEventListener('pointerdown',e=>{if(!this.figureMode)return;this.activate(n);this.start={x:e.clientX,y:e.clientY};el.setPointerCapture(e.pointerId);e.preventDefault();});
            el.addEventListener('pointerup',e=>{if(!this.figureMode||!this.start)return;const bounds=el.getBoundingClientRect();const rect=normalRect({x:Math.min(this.start.x,e.clientX),y:Math.min(this.start.y,e.clientY),width:Math.abs(e.clientX-this.start.x),height:Math.abs(e.clientY-this.start.y)},bounds);this.start=null;if(rect.width<.02||rect.height<.02)return;void this.captureFigure(rect);});
            this.observer.observe(el);
        }
    }
    private async relayout(){
        if(!this.pdf||this.closed||this.resizing||!this.pages.size||!this.host.clientWidth)return;
        this.resizing=true;
        try {
        const anchor=this.resizeAnchor??this.pageNumber,anchorEl=(this.pages.get(anchor)??this.pages.get(1)!).el,progress=Math.max(0,Math.min(1,(this.host.getBoundingClientRect().top+this.toolbar.offsetHeight-anchorEl.getBoundingClientRect().top)/anchorEl.getBoundingClientRect().height));
        this.generation++;
        const pending=Array.from(this.pages.values()).map(state=>state.pending).filter(Boolean);for(const state of this.pages.values()){state.task?.cancel();state.textLayer?.cancel();}
        await Promise.allSettled(pending);if(this.closed)return;
        const width=this.pageWidth;
        if(!width)return;
        this.renderedWidth=width;
        for(const state of this.pages.values()){state.task?.cancel();state.textLayer?.cancel();state.rendered=false;state.pending=undefined;state.canvas.width=0;state.layer.empty();const oldWidth=parseFloat(state.el.style.width),oldHeight=parseFloat(state.el.style.height);state.el.style.width=`${width}px`;state.el.style.height=`${width*oldHeight/oldWidth}px`;}
        this.activate(anchor);await this.renderPage(anchor,true);
        this.host.scrollTop+=anchorEl.getBoundingClientRect().top-this.host.getBoundingClientRect().top-this.toolbar.offsetHeight+progress*anchorEl.getBoundingClientRect().height;
        this.resizeAnchor=undefined;
        } finally {
            this.resizing=false;
            const jump=this.jumpDuringResize;
            this.jumpDuringResize=undefined;
            if(jump!==undefined)void this.show(jump);
            if(!this.closed && this.host.clientWidth && this.pageWidth!==this.renderedWidth)void this.relayout();
            else this.onScroll();
        }
    }
    private async renderPage(n:number,force=false){
        const state=this.pages.get(n);if(!state||state.rendered||this.closed||!this.host.clientWidth||!this.pdf||(this.resizing&&!force))return;
        if(state.pending)return state.pending;
        const generation=this.generation;
        const work=async()=>{try{
            const page=await this.pdf!.getPage(n);if(this.closed||generation!==this.generation)return;
            const original=page.getViewport({scale:1}),width=Math.max(1,this.renderedWidth),scale=width/original.width;
            const viewport=page.getViewport({scale}),ratio=Math.min(2,this.host.ownerDocument.defaultView?.devicePixelRatio||1);
            state.canvas.width=Math.ceil(viewport.width*ratio);state.canvas.height=Math.ceil(viewport.height*ratio);state.canvas.style.width=`${viewport.width}px`;state.canvas.style.height=`${viewport.height}px`;
            state.el.style.width=`${viewport.width}px`;state.el.style.height=`${viewport.height}px`;state.el.style.setProperty('--total-scale-factor',String(scale));state.el.style.setProperty('--scale-factor',String(scale));
            state.layer.empty();state.layer.style.width=`${viewport.width}px`;state.layer.style.height=`${viewport.height}px`;
            state.task=page.render({canvas:state.canvas,viewport,transform:[ratio,0,0,ratio,0,0]});await state.task.promise;
            if(this.closed||generation!==this.generation)return;
            state.textLayer=new TextLayer({textContentSource:await page.getTextContent(),container:state.layer,viewport});await state.textLayer.render();state.rendered=true;this.paint();this.paintSearch();
        }catch(e){if(!this.closed&&generation===this.generation)this.status.textContent=`PDF 페이지 ${n} 오류: ${pdfErrorMessage(e)}`;}};
        const pending=work();state.pending=pending;await pending;if(state.pending===pending)state.pending=undefined;
    }
    async show(n:number){
        if(!this.pages.size)await this.ready;
        const target=this.pages.get(n);
        if(this.closed||!target)return;
        if(this.resizing){this.jumpDuringResize=n;return;}
        this.activate(n);this.host.scrollTop+=target.el.getBoundingClientRect().top-this.host.getBoundingClientRect().top-this.toolbar.offsetHeight;await this.renderPage(n);
    }
    async stepPage(direction:number){
        await this.show((this.jumpDuringResize??this.pageNumber)+direction);
    }
    stepZoom(direction:number){this.zoom.step(direction);}
    resetZoom(){this.zoom.reset();}
    private async captureFigure(rect:NormalRect) {
        if(!this.pdf||this.closed)return;
        const pageNumber=this.pageNumber,generation=this.generation,figureGeneration=++this.figureGeneration;
        for(const pending of this.figureRenderTasks)pending.cancel();
        let task:RenderTask|undefined;
        try {
            const page=await this.pdf.getPage(pageNumber);
            if(this.closed||generation!==this.generation)return;
            // Render the selected PDF region directly; display-canvas pixels are too small for statistical labels.
            const viewport=page.getViewport({scale:4}),crop=this.host.ownerDocument.createElement('canvas');
            crop.width=Math.ceil(rect.width*viewport.width);crop.height=Math.ceil(rect.height*viewport.height);
            task=page.render({canvas:crop,viewport,transform:[1,0,0,1,-rect.x*viewport.width,-rect.y*viewport.height]});this.figureRenderTasks.add(task);
            await task.promise;
            if(this.closed||generation!==this.generation||figureGeneration!==this.figureGeneration||this.pageNumber!==pageNumber)return;
            this.selection={page:pageNumber,quote:'선택한 그림 영역',rects:[rect],image:Buffer.from(crop.toDataURL('image/png').split(',')[1],'base64')};this.selected(this.selection);this.paint();
        } catch(e) {if(!this.closed&&generation===this.generation&&figureGeneration===this.figureGeneration)this.status.textContent=`그림 선택 오류: ${pdfErrorMessage(e)}`;}
        finally {if(task)this.figureRenderTasks.delete(task);}
    }
    async reveal(annotation: Annotation) {
        const render=this.show(annotation.page), generation=this.generation;
        await render;
        if(this.closed||generation!==this.generation||this.pageNumber!==annotation.page)return;
        const highlight=Array.from(this.overlays.children).find(node=>(node as HTMLElement).dataset.annotationId===annotation.id);
        (highlight||this.pageEl).scrollIntoView({block:'center',inline:'nearest'});
    }
    capture() {
        const selection=this.host.ownerDocument.getSelection();if(!selection?.rangeCount||!selection.toString().trim())return;
        const range=selection.getRangeAt(0);if(!this.layer.contains(range.commonAncestorContainer))return;
        const bounds=this.pageEl.getBoundingClientRect();const rects=Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0).map(r=>normalRect(r,bounds));
        this.selection={page:this.pageNumber,quote:selection.toString(),rects};this.selected(this.selection);this.paint();
    }
    paint() {
        for(const state of this.pages.values()){state.overlays.empty();
        const items=[...this.annotations().filter(a=>a.page===state.number),...(this.selection?.page===state.number?[{...this.selection,id:'selection',at:''}]:[])];
        for(const a of items)for(const r of a.rects){const box=state.overlays.createDiv({cls:'pl-pdf-highlight'});box.style.left=`${r.x*100}%`;box.style.top=`${r.y*100}%`;box.style.width=`${r.width*100}%`;box.style.height=`${r.height*100}%`;box.title=a.quote;box.dataset.annotationId=a.id;}}
    }
    setSelectionHandler(selected:(selection:PdfSelection)=>void){this.selected=selected;}
    get currentPage() {return this.pageNumber;}
    async pageText(): Promise<{page:number;text:string}> {
        if(!this.pdf)throw new Error('PDF가 아직 로딩 중입니다.');
        const page=this.pageNumber, content=await (await this.pdf.getPage(page)).getTextContent();
        return {page,text:content.items.filter((item): item is typeof item & {str:string} => 'str' in item).map(item=>item.str).join(' ')};
    }
    quoteRects(quote:string): NormalRect[] {
        if(!this.textLayer)return [];
        const strings=this.textLayer.textContentItemsStr;
        const text=strings.join(' '), start=text.indexOf(quote);
        if(start<0)return [];
        const end=start+quote.length,bounds=this.pageEl.getBoundingClientRect();let offset=0;
        const result:NormalRect[]=[];
        for(let i=0;i<strings.length;i++){
            if(offset<end&&offset+strings[i].length>start){
                const div=this.textLayer.textDivs[i];
                if(div){
                    const from=Math.max(0,start-offset),to=Math.min(strings[i].length,end-offset);
                    // Search marks split text nodes, so locate character boundaries across all descendants.
                    const walker=div.ownerDocument.createTreeWalker(div,4),nodes:Text[]=[];
                    for(let node=walker.nextNode();node;node=walker.nextNode())nodes.push(node as Text);
                    const boundary=(position:number)=>{let at=0;for(const node of nodes){const next=at+node.length;if(position<=next)return {node,offset:position-at};at=next;}return null;};
                    const first=boundary(from),last=boundary(to);
                    if(first&&last){
                        const range=div.ownerDocument.createRange();range.setStart(first.node,first.offset);range.setEnd(last.node,last.offset);
                        for(const rect of Array.from(range.getClientRects()))if(rect.width>0&&rect.height>0)result.push(normalRect(rect,bounds));
                    }
                }
            }
            offset+=strings[i].length+1;
        }
        return result.filter((rect,index)=>result.findIndex(other=>other.x===rect.x&&other.y===rect.y&&other.width===rect.width&&other.height===rect.height)===index);
    }
    destroy() {for(const task of this.figureRenderTasks)task.cancel();this.resizeObserver?.disconnect();this.observer?.disconnect();this.zoom.destroy();this.host.removeEventListener('scroll',this.onScroll);this.closed=true;this.generation++;for(const state of this.pages.values()){state.task?.cancel();state.textLayer?.cancel();state.canvas.width=0;}const timer=setTimeout(()=>this.worker.terminate(),1000);void this.loading.destroy().catch(()=>{}).finally(()=>{clearTimeout(timer);this.pdfWorker.destroy();this.worker.terminate();});URL.revokeObjectURL(this.workerUrl);}
}
