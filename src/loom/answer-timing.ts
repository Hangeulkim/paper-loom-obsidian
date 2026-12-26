import {randomUUID} from 'node:crypto';
import type {DataAdapter} from 'obsidian';

export const answerTimingFile='answer-timing.jsonl';
const maxLogBytes=1_000_000;

export type AnswerPhase='request'|'search-keywords'|'search-europepmc'|'search-crossref'|'search-web'
    |'topic-routing'|'supplement-index'|'source-retrieval'|'answer-model'|'answer-repair'|'answer-save'|'answer-ready'
    |'figure-previews'|'figure-pdf'|'pdf-open'|'pdf-caption-scan'|'pdf-render'|'panel-model'|'figure-image-save'|'figure-link-save'
    |'figure-not-found'|'panel-no-coordinates'
    |'codex-login'|'codex-run'|'codex-thread-started'|'codex-turn-started'|'codex-first-reasoning'
    |'codex-first-message'|'codex-turn-completed'|'codex-process-exit'|'codex-usage-save';
type EndState='ok'|'failed'|'cancelled'|'timeout';
type Provider='openai'|'anthropic'|'codex'|'claude-code'|'compatible'|'local'|'remote-mcp';
type Event={
    at:string;requestId:string;provider:Provider;origin:'question'|'continuation'|'diagnostic';
    phase:AnswerPhase;event:'start'|'finish'|'mark';span?:string;parent?:string;figure?:string;
    elapsedMs?:number;result?:EndState;
};

export class AnswerTimingLog {
    private pending=Promise.resolve();
    constructor(private adapter:Pick<DataAdapter,'append'|'stat'|'exists'|'remove'|'rename'>,private path:string) {}

    record(entry:Event) {
        this.pending=this.pending.then(async()=>{
            const stat=await this.adapter.stat(this.path);
            if(stat&&stat.size>=maxLogBytes){
                const previous=this.path+'.1';
                if(await this.adapter.exists(previous))await this.adapter.remove(previous);
                await this.adapter.rename(this.path,previous);
            }
            await this.adapter.append(this.path,JSON.stringify(entry)+'\n');
        }).catch(()=>console.warn('Paper Loom: 답변 시간 로그를 저장하지 못했습니다.'));
    }

    flush(){return this.pending;}
}

export class AnswerTiming {
    constructor(private log:AnswerTimingLog,private provider:Provider,private origin:Event['origin']='question',
        readonly requestId=randomUUID(),private parent?:string,private figure?:string) {}

    forFigure(label:string){
        const figure=/^Figure S?\d+[A-Z]?$/.test(label)?label:undefined;
        return new AnswerTiming(this.log,this.provider,this.origin,this.requestId,this.parent,figure);
    }

    mark(phase:AnswerPhase){this.emit({phase,event:'mark'});}

    async measure<T>(phase:AnswerPhase,signal:AbortSignal,work:(timing:AnswerTiming)=>Promise<T>):Promise<T>{
        const start=performance.now();
        const span=randomUUID();
        const context=new AnswerTiming(this.log,this.provider,this.origin,this.requestId,span,this.figure);
        this.emit({phase,event:'start',span});
        let result:EndState='ok';
        try{
            const value=await work(context);
            if(signal.aborted)result='cancelled';
            return value;
        }
        catch(error){
            const name=error instanceof Error?error.name:'';
            result=name==='TimeoutError'||name==='HttpTimeoutError'?'timeout':signal.aborted||name==='AbortError'?'cancelled':'failed';
            throw error;
        }finally{
            this.emit({phase,event:'finish',span,result,elapsedMs:Math.round(performance.now()-start)});
        }
    }

    private emit(fields:Pick<Event,'phase'|'event'|'span'|'result'|'elapsedMs'>){
        this.log.record({at:new Date().toISOString(),requestId:this.requestId,provider:this.provider,
            origin:this.origin,parent:this.parent,figure:this.figure,...fields});
    }
}
