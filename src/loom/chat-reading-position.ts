import type { App } from 'obsidian';

interface Position { turn:number; fraction:number; block?:number; blockFraction?:number }
const blocks='.pl-turn-body :is(p,li,h1,h2,h3,h4,h5,h6,pre,tr)';

export function chatReadingPosition(app:App,paperId:string,chatId:string,panel:HTMLElement,scroller:HTMLElement) {
    const paperKey='paper-loom:reading:'+paperId;
    const key=paperKey+':turn:'+chatId;
    const stored=app.loadLocalStorage(key) as Position|null;
    const win=panel.ownerDocument.defaultView!;
    let restoring=false,ready=false,timer:number|undefined;
    let pending:Position|undefined;
    let observer:ResizeObserver|undefined;
    const visible=()=>panel.isConnected&&panel.getBoundingClientRect().height>0&&scroller.clientHeight>0;
    const flush=()=>{
        if(!pending)return;
        app.saveLocalStorage(key,pending);
        app.saveLocalStorage(paperKey,chatId);
        pending=undefined;
    };
    const capture=()=>{
        if(restoring||!ready||!visible())return;
        const bounds=scroller.getBoundingClientRect();
        const turn=Array.from(panel.querySelectorAll<HTMLElement>('[data-chat-turn]')).find(el=>el.getBoundingClientRect().bottom>bounds.top);
        if(!turn)return;
        const rect=turn.getBoundingClientRect();
        if(!rect.height||rect.top>=bounds.bottom)return;
        pending={turn:Number(turn.dataset.chatTurn),fraction:Math.max(0,(bounds.top-rect.top)/rect.height)};
        const items=Array.from(turn.querySelectorAll<HTMLElement>(blocks));
        const index=items.findIndex(el=>{const r=el.getBoundingClientRect();return r.top<=bounds.top&&r.bottom>bounds.top;});
        if(index>=0){
            const block=items[index].getBoundingClientRect();
            pending.block=index;
            pending.blockFraction=(bounds.top-block.top)/block.height;
        }
        win.clearTimeout(timer);
        timer=win.setTimeout(flush,120);
    };
    const restore=()=>{
        if(!restoring||!stored||!visible())return;
        const turn=panel.querySelector<HTMLElement>(`[data-chat-turn="${stored.turn}"]`);
        if(!turn)return;
        const block=stored.block===undefined?undefined:turn.querySelectorAll(blocks)[stored.block];
        const rect=(block??turn).getBoundingClientRect();
        const fraction=block?(stored.blockFraction??0):stored.fraction;
        if(rect.height)scroller.scrollTop+=rect.top-scroller.getBoundingClientRect().top+rect.height*fraction;
    };
    // Startup can render a hidden tab and later resize it when the PDF and
    // images finish loading. Keep the saved anchor until the reader acts.
    let interacted=false;
    const release=()=>{interacted=true;restoring=false;observer?.disconnect();};
    const layoutEvents=['wheel','pointerdown','touchstart','keydown'] as const;
    const interactionRoot=panel.closest('.pl-assistant')??scroller;
    for(const event of layoutEvents)interactionRoot.addEventListener(event,release,{capture:true,passive:true});
    return {
        turn:stored?.turn,
        ready(shouldRestore:boolean){
            if(!panel.isConnected)return;
            ready=true;
            restoring=!!(shouldRestore&&!interacted&&stored&&Number.isInteger(stored.turn)&&Number.isFinite(stored.fraction));
            if(restoring){
                observer=new ResizeObserver(restore);
                observer.observe(scroller);
                panel.querySelectorAll('[data-chat-turn]').forEach(turn=>observer!.observe(turn));
                restore();
            }
            if(visible())app.saveLocalStorage(paperKey,chatId);
            scroller.addEventListener('scroll',capture,{passive:true});
            if(!shouldRestore)capture();
        },
        close(){
            if(!restoring&&panel.ownerDocument.hasFocus())capture();
            win.clearTimeout(timer);flush();
            ready=false;release();
            for(const event of layoutEvents)interactionRoot.removeEventListener(event,release,true);
            scroller.removeEventListener('scroll',capture);
        }
    };
}
export function lastReadChat(app:App,paperId:string):unknown {
    return app.loadLocalStorage('paper-loom:reading:'+paperId);
}
