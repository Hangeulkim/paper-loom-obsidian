const zoomLevels = [50, 75, 90, 100, 110, 125, 150, 175, 200];

export function readerZoom(value:unknown):number {
    return typeof value === 'number' && zoomLevels.includes(value) ? value : 100;
}

export function zoomPicker(host:HTMLElement, pane:HTMLElement, label:string, value:number, change:(value:number)=>void) {
    const group=host.createEl('label',{cls:'pl-zoom-picker'});
    group.createSpan({text:label});
    const select=group.createEl('select',{attr:{'aria-label':label}});
    for(const percent of zoomLevels)select.createEl('option',{text:percent+'%',value:String(percent)});
    select.value=String(readerZoom(value));
    select.addEventListener('change',()=>change(readerZoom(Number(select.value))));
    group.title='Ctrl+휠 · 트랙패드 두 손가락 확대/축소';
    let accumulated=0;
    let previousTime=-Infinity;
    pane.addEventListener('wheel',event=>{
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
        const index=select.selectedIndex;
        const next=Math.max(0,Math.min(zoomLevels.length-1,index+Math.sign(accumulated)));
        accumulated=0;
        if(index!==next){
            select.selectedIndex=next;
            change(zoomLevels[next]);
        }
    },{passive:false,capture:true});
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
