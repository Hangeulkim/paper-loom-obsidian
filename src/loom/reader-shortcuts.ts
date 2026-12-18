export const readerKeys = {
    previous:'A',
    next:'D',
    up:'W',
    down:'S',
    zoomOut:'Q',
    zoomIn:'E',
    resetZoom:'R',
    focusMode:'F',
    question:'C',
    source:'G',
    close:'Escape',
} as const;

type Action = keyof typeof readerKeys;
type Bindings = Partial<Record<Action, () => void>>;

const letterActions = new Map<string, Action>();
for (const [action,key] of Object.entries(readerKeys)) {
    if (key.length===1) letterActions.set('Key'+key,action as Action);
}

export function bindReaderShortcuts(pane:HTMLElement, actions:Bindings, options:{arrows?:boolean;unfocusedArrows?:()=>boolean;signal?:AbortSignal}={}) {
    const doc=pane.ownerDocument;
    const listener=options.unfocusedArrows?doc:pane;
    listener.addEventListener('keydown',(event:KeyboardEvent)=>{
        if(pane.hidden||!pane.isConnected)return;
        if (event.defaultPrevented||event.isComposing||event.keyCode===229
            ||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey) return;
        const arrow=event.key==='ArrowLeft'||event.key==='ArrowRight';
        const target=event.target as HTMLElement|null;
        const inPane=pane.contains(target);
        if(!inPane&&!(arrow&&target?.contains(pane)&&options.unfocusedArrows?.()))return;
        if (target?.isContentEditable||target?.closest?.('input, textarea, select, [role="textbox"], [role="combobox"], [role="separator"], dialog')) return;
        const selection=arrow?doc.getSelection():null;
        if(selection&&!selection.isCollapsed&&(!inPane||pane.contains(selection.anchorNode)))return;

        const action=event.key==='Escape'?'close'
            :event.key==='ArrowLeft'&&options.arrows?'previous'
            :event.key==='ArrowRight'&&options.arrows?'next'
            :letterActions.get(event.code||'Key'+event.key.toUpperCase());
        const run=action&&actions[action];
        if (!run) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat||action==='up'||action==='down') run();
    },{capture:true,signal:options.signal});
}

export function scrollReader(pane:HTMLElement,direction:number) {
    pane.scrollBy(0,direction*Math.max(40,Math.round(pane.clientHeight*.12)));
}
