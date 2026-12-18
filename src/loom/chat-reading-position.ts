import type { App } from 'obsidian';

interface Position { turn:number; key?:string; fraction:number; block?:number; blockFraction?:number }
const blocks='.pl-turn-body :is(p,li,h1,h2,h3,h4,h5,h6,pre,tr)';

export function chatReadingPosition(app:App,paperId:string,chatId:string,panel:HTMLElement,scroller:HTMLElement) {
    const paperKey='paper-loom:reading:'+paperId;
    const key=paperKey+':turn:'+chatId;
    const stored=app.loadLocalStorage(key) as Position|null;
    const win=panel.ownerDocument.defaultView!;
    let restoring=false,ready=false,timer:number|undefined;
    let pending:Position|undefined;
    let observer:ResizeObserver|undefined;
    let anchor=stored;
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
        pending={turn:Number(turn.dataset.chatTurn),key:turn.dataset.chatTurnKey,fraction:Math.max(0,(bounds.top-rect.top)/rect.height)};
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
        const position=anchor;
        if(!restoring||!position||!visible())return;
        const turn=(position.key&&Array.from(panel.querySelectorAll<HTMLElement>('[data-chat-turn-key]')).find(el=>el.dataset.chatTurnKey===position.key))
            ||panel.querySelector<HTMLElement>(`[data-chat-turn="${position.turn}"]`);
        if(!turn)return;
        const block=position.block===undefined?undefined:turn.querySelectorAll(blocks)[position.block];
        const rect=(block??turn).getBoundingClientRect();
        const fraction=block?(position.blockFraction??0):position.fraction;
        if(rect.height)scroller.scrollTop+=rect.top-scroller.getBoundingClientRect().top-scroller.clientTop+rect.height*fraction;
    };
    // Startup can render a hidden tab and later resize it when the PDF and
    // images finish loading. Keep the saved anchor until the reader acts.
    let interacted=false;
    const release=()=>{interacted=true;restoring=false;observer?.disconnect();};
    const layoutEvents=['wheel','pointerdown','touchstart','keydown'] as const;
    const interactionRoot=panel.closest('.pl-assistant')??scroller;
    for(const event of layoutEvents)interactionRoot.addEventListener(event,release,{capture:true,passive:true});
    const checkpoint=()=>{capture();flush();};
    const visibility=()=>{if(panel.ownerDocument.visibilityState==='hidden')checkpoint();};
    win.addEventListener('pagehide',checkpoint);
    panel.ownerDocument.addEventListener('visibilitychange',visibility);
    return {
        turn:stored?.turn,
        ready(question?:HTMLElement){
            if(!panel.isConnected)return;
            ready=true;
            if(question&&!interacted){
                anchor={turn:Number(question.dataset.chatTurn),key:question.dataset.chatTurnKey,fraction:0};
                // A job can redraw the pane again before its Markdown has acquired its final height.
                pending=anchor;
                flush();
            }
            restoring=!!(!interacted&&anchor&&Number.isInteger(anchor.turn)&&Number.isFinite(anchor.fraction));
            if(restoring){
                observer=new ResizeObserver(restore);
                observer.observe(scroller);
                panel.querySelectorAll('[data-chat-turn]').forEach(turn=>observer!.observe(turn));
                restore();
            }
            if(visible())app.saveLocalStorage(paperKey,chatId);
            scroller.addEventListener('scroll',capture,{passive:true});
        },
        close(){
            checkpoint();
            win.clearTimeout(timer);flush();
            ready=false;release();
            win.removeEventListener('pagehide',checkpoint);
            panel.ownerDocument.removeEventListener('visibilitychange',visibility);
            for(const event of layoutEvents)interactionRoot.removeEventListener(event,release,true);
            scroller.removeEventListener('scroll',capture);
        }
    };
}

export function watchChatReading(panel:HTMLElement,scroller:HTMLElement,signal:AbortSignal,onRead:()=>void) {
    let start:number|undefined;
    let expires=0;
    const intent=()=>{
        start=scroller.scrollTop;
        expires=performance.now()+400;
    };
    const options={passive:true,signal};
    panel.addEventListener('wheel',intent,options);
    panel.addEventListener('touchmove',intent,options);
    panel.addEventListener('pointerdown',event=>{
        if(event.target===panel)intent();
    },options);
    panel.addEventListener('keydown',event=>{
        if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))intent();
    },options);
    scroller.addEventListener('scroll',()=>{
        if(panel.isConnected&&start!==undefined&&performance.now()<=expires&&Math.abs(scroller.scrollTop-start)>1)onRead();
    },options);
}
export function lastReadChat(app:App,paperId:string):unknown {
    return app.loadLocalStorage('paper-loom:reading:'+paperId);
}
