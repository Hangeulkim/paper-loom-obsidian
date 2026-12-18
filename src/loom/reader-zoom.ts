import {readerKeys} from './reader-shortcuts';

const zoomLevels = [50, 75, 90, 100, 110, 125, 150, 175, 200];

export function readerZoom(value:unknown):number {
    return typeof value === 'number' && zoomLevels.includes(value) ? value : 100;
}

function zoomWheel(pane:HTMLElement,step:(direction:number,event:WheelEvent)=>void) {
    let accumulated=0;
    let previousTime=-Infinity;
    const wheel=(event:WheelEvent)=>{
        // Chromium exposes a trackpad pinch as a pixel-mode Ctrl+wheel.
        if(!(event.ctrlKey||event.metaKey)||!event.deltaY)return;
        event.preventDefault();
        event.stopPropagation();
        const unit=event.deltaMode===1?16:event.deltaMode===2?pane.clientHeight:1;
        const delta=-event.deltaY*unit;
        if(event.timeStamp-previousTime>250||Math.sign(delta)!==Math.sign(accumulated))accumulated=0;
        previousTime=event.timeStamp;
        accumulated+=delta;
        if(Math.abs(accumulated)<12)return;
        const direction=Math.sign(accumulated);
        accumulated=0;
        step(direction,event);
    };
    pane.addEventListener('wheel',wheel,{passive:false});
    return ()=>pane.removeEventListener('wheel',wheel);
}

export function zoomPicker(host:HTMLElement, pane:HTMLElement, label:string, value:number, change:(value:number)=>void, keyboard=false) {
    const group=host.createEl('label',{cls:'pl-zoom-picker'});
    group.createSpan({text:label});
    const select=group.createEl('select',{attr:{'aria-label':label}});
    for(const percent of zoomLevels)select.createEl('option',{text:percent+'%',value:String(percent)});
    select.value=String(readerZoom(value));
    select.addEventListener('change',()=>change(readerZoom(Number(select.value))));
    group.title='Ctrl+휠 · 트랙패드 두 손가락 확대/축소';
    if(keyboard)group.title+=` · ${readerKeys.zoomOut}/${readerKeys.zoomIn} 배율 조절 · ${readerKeys.resetZoom} 초기화`;
    const setIndex=(next:number)=>{
        if(next===select.selectedIndex)return;
        select.selectedIndex=next;
        change(zoomLevels[next]);
    };
    const step=(direction:number)=>setIndex(Math.max(0,Math.min(zoomLevels.length-1,select.selectedIndex+direction)));
    const destroy=zoomWheel(pane,step);
    return {step,reset:()=>setIndex(zoomLevels.indexOf(100)),destroy};
}

export type FigureScale=number|'contain';
const figureLevels=[25,50,75,90,100,125,150,200,250,300,400,600,800];

export function figureZoom(controls:HTMLElement,pane:HTMLElement,label:string,initial:FigureScale,remember:(value:FigureScale)=>void,gallery?:HTMLElement) {
    let scale=initial==='contain'&&gallery?initial:typeof initial==='number'&&figureLevels.includes(initial)?initial:100;
    const minus=controls.createEl('button',{text:'−',attr:{type:'button','aria-label':label+' 축소',title:'그림 축소'}});
    const fit=controls.createEl('button',{text:'너비 맞춤',attr:{type:'button','aria-label':label+' 너비 맞춤',title:'그림 너비 맞춤'}});
    const whole=gallery
        ?controls.createEl('button',{text:'전체 맞춤',attr:{type:'button','aria-label':label+' 전체 맞춤',title:'그림이 화면에 모두 들어오도록 맞춤'}})
        :undefined;
    const plus=controls.createEl('button',{text:'+',attr:{type:'button','aria-label':label+' 확대',title:'그림 확대'}});
    if(gallery){
        for(const [button,key] of [[minus,readerKeys.zoomOut],[fit,readerKeys.resetZoom],[plus,readerKeys.zoomIn]] as const){
            button.title+=` (${key})`;
            button.setAttribute('aria-keyshortcuts',key);
        }
    }
    const hint=controls.createEl('small');
    const percent=()=>{
        if(typeof scale==='number')return scale;
        const image=pane.querySelector('img');
        return image?.naturalWidth&&image.naturalHeight&&pane.clientWidth&&pane.clientHeight
            ?Math.min(100,100*pane.clientHeight*image.naturalWidth/(pane.clientWidth*image.naturalHeight)):100;
    };
    const display=()=>{
        const zoomed=typeof scale==='number'&&scale>100;
        pane.style.setProperty('--pl-figure-width',(typeof scale==='number'?scale:100)+'%');
        pane.classList.toggle('is-zoomed',zoomed);
        pane.classList.toggle('is-fit-area',scale==='contain');
        pane.tabIndex=zoomed?0:-1;
        fit.setAttribute('aria-pressed',String(scale===100));
        whole?.setAttribute('aria-pressed',String(scale==='contain'));
        hint.textContent=typeof scale==='number'&&scale!==100?scale+'%'+(zoomed?' · 드래그로 이동':''):'';
        hint.hidden=!hint.textContent;
        minus.disabled=scale===figureLevels[0];
        plus.disabled=scale===figureLevels.at(-1);
    };
    const fitTo=(mode:100|'contain')=>{
        scale=mode;
        display();
        pane.scrollLeft=pane.scrollTop=0;
        if(gallery)gallery.scrollTop=0;
        remember(scale);
    };
    const step=(direction:number,event?:WheelEvent)=>{
        const current=percent();
        const next=direction>0?figureLevels.find(level=>level>current+.5):figureLevels.filter(level=>level<current-.5).at(-1);
        if(next===undefined)return;
        const bounds=pane.getBoundingClientRect();
        const x=event&&bounds.width ? (event.clientX-bounds.left)*pane.clientWidth/bounds.width : pane.clientWidth/2;
        const y=event&&bounds.height ? (event.clientY-bounds.top)*pane.clientHeight/bounds.height : 0;
        const ratio=next/current;
        const left=(pane.scrollLeft+x)*ratio,top=(pane.scrollTop+y)*ratio;
        scale=next;
        display();
        pane.scrollLeft=next>100?left-Math.min(x,pane.clientWidth):0;
        pane.scrollTop=next>100?top-Math.min(y,pane.clientHeight):0;
        remember(scale);
    };
    minus.onclick=()=>step(-1);
    fit.onclick=()=>fitTo(100);
    if(whole)whole.onclick=()=>fitTo('contain');
    plus.onclick=()=>step(1);
    pane.title='확대된 그림은 드래그하거나 방향키로 이동 · Ctrl+휠 / 트랙패드 핀치로 확대·축소';
    zoomWheel(pane,step);
    panFigure(pane);
    display();
    return {step,reset:()=>fitTo(100)};
}

function panFigure(pane:HTMLElement) {
    let drag:{x:number;y:number;left:number;top:number;scaleX:number;scaleY:number}|undefined;
    const canPan=()=>pane.classList.contains('is-zoomed');
    pane.addEventListener('pointerdown',event=>{
        if(!canPan()||event.button!==0||!event.isPrimary||event.pointerType==='touch')return;
        event.preventDefault();
        pane.focus({preventScroll:true});
        pane.setPointerCapture(event.pointerId);
        const bounds=pane.getBoundingClientRect();
        drag={x:event.clientX,y:event.clientY,left:pane.scrollLeft,top:pane.scrollTop,
            scaleX:bounds.width?pane.clientWidth/bounds.width:1,scaleY:bounds.height?pane.clientHeight/bounds.height:1};
        pane.classList.add('is-panning');
    });
    pane.addEventListener('pointermove',event=>{
        if(!drag||!canPan()||!pane.hasPointerCapture(event.pointerId))return;
        pane.scrollLeft=drag.left-(event.clientX-drag.x)*drag.scaleX;
        pane.scrollTop=drag.top-(event.clientY-drag.y)*drag.scaleY;
    });
    pane.addEventListener('lostpointercapture',()=>{
        drag=undefined;
        pane.classList.remove('is-panning');
    });
    pane.addEventListener('keydown',event=>{
        if(!canPan()||event.ctrlKey||event.metaKey||event.altKey)return;
        const x=Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft');
        const y=Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp');
        if(!x&&!y)return;
        event.preventDefault();
        pane.scrollBy(x*40,y*40);
    });
}

// Anchor the visible line inside a long paragraph, including after it wraps.
export function visibleChatLine(panel:HTMLElement):Range|undefined {
    const doc=panel.ownerDocument as Document & {caretRangeFromPoint?:(x:number,y:number)=>Range|null};
    const bounds=panel.getBoundingClientRect();
    for(const y of [8,24,40]){
        for(const x of [.12,.35,.6]){
            const range=doc.caretRangeFromPoint?.(bounds.left+bounds.width*x,bounds.top+y);
            if(!range||range.startContainer.nodeType!==Node.TEXT_NODE)continue;
            const body=range.startContainer.parentElement?.closest('.pl-turn-body');
            if(!body||!panel.contains(body))continue;
            const rect=range.getBoundingClientRect();
            if(rect.height&&Math.abs(rect.top-bounds.top)<60)return range;
        }
    }
}
