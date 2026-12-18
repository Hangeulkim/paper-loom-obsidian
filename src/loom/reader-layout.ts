export const defaultQuestionHeight=88;
export const minimumQuestionHeight=52;

export function questionHeight(value:unknown):number{
    return typeof value==='number'&&Number.isFinite(value)?Math.max(minimumQuestionHeight,Math.round(value)):defaultQuestionHeight;
}

export function dragReaderDivider(
    handle:HTMLElement,
    begin:(event:PointerEvent)=>(event:PointerEvent)=>void,
    commit:()=>void
){
    let move:((event:PointerEvent)=>void)|undefined;
    handle.addEventListener('pointerdown',event=>{
        if(event.button!==0||!event.isPrimary)return;
        event.preventDefault();
        handle.focus({preventScroll:true});
        handle.setPointerCapture(event.pointerId);
        move=begin(event);
        handle.classList.add('is-resizing');
    });
    handle.addEventListener('pointermove',event=>{
        if(handle.hasPointerCapture(event.pointerId))move?.(event);
    });
    handle.addEventListener('lostpointercapture',()=>{
        move=undefined;
        handle.classList.remove('is-resizing');
        commit();
    });
}
export function pickerPreview(text:string,limit=40):string {
    const label=text.replace(/\s+/g,' ').trim();
    const characters=Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(label),part=>part.segment);
    return characters.length>limit?characters.slice(0,limit-1).join('').trimEnd()+'…':label;
}
