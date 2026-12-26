import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, appendFile, rm, readdir, rename, cp } from 'node:fs/promises';
import { existsSync, statSync, readdirSync } from 'node:fs';
import { join, dirname, basename, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import type { App, PluginManifest } from 'obsidian';
const {askMock}=vi.hoisted(()=>({askMock:vi.fn()}));
vi.mock('./published-metadata',()=>({findPublishedMetadata:vi.fn().mockResolvedValue(null)}));
vi.mock('./published-abstract',()=>({findPublishedAbstract:vi.fn().mockResolvedValue(null)}));
vi.mock('./ai',()=>({ask:askMock,summaryPrompt:(p:{title:string})=>`Summarize ${p.title}`}));
vi.mock('./pdf-viewer',()=>({PaperPdfViewer:class{}}));
vi.mock('./pdf-index',()=>({indexPdf:vi.fn()}));
vi.mock('obsidian',async importOriginal=>{
    const original=await importOriginal<Record<string,unknown>>();
    class Plugin {
        register(){}
        registerDomEvent(target:EventTarget,event:string,listener:EventListener){
            target.addEventListener(event,listener);
        }
    }
    return {...original,Plugin,ItemView:class{},PluginSettingTab:class{},MarkdownView:class{},FileSystemAdapter:class{},MarkdownRenderer:{render:vi.fn()}};
});
import PaperLoom from '../main';
import {localAnalysisContract} from './local-analysis';
import {analysisSource} from './analysis-source';
import { TFile } from 'obsidian';
import {findPublishedAbstract} from './published-abstract';
import { HttpError } from './network';
import * as network from './network';
import * as accountUsage from './account-usage';
import {questionSearchWarning} from './question-research';
import {indexPdf} from './pdf-index';
import type { ResearchPaper } from './domain';
import {chatMarkdown} from './chat';
import * as searchExtra from './search-extra';
import * as citationMetadata from './citation-metadata';
import * as pdfFigure from './pdf-figure';
import * as figurePanel from './figure-panel';
import * as supplements from './supplementary-materials';
let root:string,plugin:PaperLoom;
const paper=(id:string):ResearchPaper=>({id,title:`Hippocampal spatial memory research ${id}`,authors:['Kim'],year:2025,doi:`10.1234/${id}`,arxiv:null,citekey:null,semanticScholarId:null,abstract:'Spatial memory circuits',citationCount:0,notePath:null,source:'Test fixture',url:'https://example.org',pdfUrl:null,refs:[]});
beforeEach(async()=>{
    root=await mkdtemp(join(tmpdir(),'paper-loom-storage-'));askMock.mockReset();
    const file=(path:string)=>{const full=join(root,path);if(!existsSync(full)||!statSync(full).isFile())return null;return Object.assign(new TFile(),{path,basename:basename(path,extname(path)),extension:extname(path).slice(1)});};
    const append=async(path:string,body:string)=>{
        await mkdir(dirname(join(root,path)),{recursive:true});
        await appendFile(join(root,path),body);
    };
    const stat=async(path:string)=>existsSync(join(root,path))?statSync(join(root,path)):null;
    const renamePath=async(from:string,to:string)=>rename(join(root,from),join(root,to));
    const app={
        vault:{configDir:".obsidian",adapter:{append,stat,rename:renamePath,mkdir:async(path:string)=>mkdir(join(root,path),{recursive:true}),remove:async(path:string)=>rm(join(root,path)),getResourcePath:(path:string)=>`app://vault/${path}`,exists:async(path:string)=>existsSync(join(root,path)),list:async(path:string)=>{const entries=await readdir(join(root,path),{withFileTypes:true}),name=(entry:{name:string})=>path?path+'/'+entry.name:entry.name;return {files:entries.filter(e=>e.isFile()).map(name),folders:entries.filter(e=>e.isDirectory()).map(name)};},read:async(path:string)=>readFile(join(root,path),'utf8'),write:async(path:string,body:string)=>{await mkdir(dirname(join(root,path)),{recursive:true});await writeFile(join(root,path),body)}},getAbstractFileByPath:file,getMarkdownFiles:()=>[],getFiles:()=>{const scan=(dir:string):TFile[]=>readdirSync(join(root,dir),{withFileTypes:true}).flatMap(e=>e.isDirectory()?scan(dir?dir+'/'+e.name:e.name):[file(dir?dir+'/'+e.name:e.name)!]);return scan('');},createFolder:async(path:string)=>mkdir(join(root,path),{recursive:true}),create:async(path:string,body:string)=>{await writeFile(join(root,path),body,{flag:'wx'});return file(path);},createBinary:async(path:string,body:ArrayBuffer)=>{await writeFile(join(root,path),Buffer.from(body),{flag:'wx'});return file(path);},read:async(f:TFile)=>(await readFile(join(root,f.path))).toString('utf8'),readBinary:async(f:TFile)=>{const b=await readFile(join(root,f.path));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);},modify:async(f:TFile,body:string)=>writeFile(join(root,f.path),body)},
        fileManager:{renameFile:async(f:TFile,target:string)=>{await rename(join(root,f.path),join(root,target));f.path=target;}},
        secretStorage:{getSecret:()=> 'fixture-key-never-transmitted'},metadataCache:{getFileCache:()=>null},workspace:{on:vi.fn(()=>({})),onLayoutReady:(callback:()=>void)=>callback(),getLeavesOfType:()=>[],openLinkText:vi.fn(),revealLeaf:vi.fn()}
    };
    plugin=new PaperLoom(app as unknown as App,{id:'paper-loom'} as PluginManifest);
    Object.assign(plugin,{app,manifest:{id:"paper-loom"},saveData:async(data:unknown)=>writeFile(join(root,'data.json'),JSON.stringify(data))});
    plugin.state.config.model='fixture-model';
});
afterEach(async()=>{await plugin["answerTimingLog"]?.flush();vi.restoreAllMocks();vi.unstubAllGlobals();vi.mocked(indexPdf).mockReset();await rm(root,{recursive:true,force:true});});
it('refreshes Codex quota without an answer job and retains the last reading on failure',async()=>{
    plugin.state.config.provider='codex';
    const updated=accountUsage.parseAccountUsage({rateLimits:{primary:{usedPercent:48,windowDurationMins:300},secondary:{usedPercent:23,windowDurationMins:10080}}},null);
    const read=vi.spyOn(accountUsage,'readCodexAccountUsage').mockResolvedValueOnce(updated).mockRejectedValueOnce(new Error('Provider unavailable'));
    const refresh=plugin.refreshCodexQuota();
    expect(plugin.refreshCodexQuota(true)).toBe(refresh);
    expect(plugin.controller).toBeNull();
    await refresh;
    expect(read).toHaveBeenCalledTimes(1);
    expect(plugin.usageBrief()).toContain('5시간 한도 52% 남음 · 7일 한도 77% 남음');
    expect(JSON.parse(await readFile(join(root,'data.json'),'utf8')).accountUsage).toEqual(updated);
    expect(plugin.refreshCodexQuota()).toBeUndefined();
    await plugin.refreshCodexQuota(true);
    expect(plugin.state.accountUsage).toEqual(updated);
    expect(plugin.usageBrief()).toContain('최신 한도 확인 실패');
    expect(askMock).not.toHaveBeenCalled();
});
it('persists DOI reference enrichment and directed map edges without calling AI or altering PDFs',async()=>{
 const source=paper('source'),target=paper('target');source.pdfPath='original.pdf';await writeFile(join(root,source.pdfPath),'%PDF-1.7 unchanged');plugin.state.papers=[source,target];
 vi.spyOn(citationMetadata,'lookupCitationMetadata').mockImplementation(async p=>({refs:p.id==='source'?['https://doi.org/'+target.doi]:[],provider:'Crossref',url:'https://api.crossref.org/works/'+p.doi,at:'test',count:p.id==='source'?1:0}));
 const result=await plugin.refreshCitationMetadata(new AbortController().signal);expect(result.checked).toBe(2);expect(result.missing).toBe(1);expect(askMock).not.toHaveBeenCalled();
 const saved=JSON.parse(await readFile(join(root,'data.json'),'utf8'));expect(saved.papers[0].refs).toContain('https://doi.org/'+target.doi);expect(saved.relations.filter((r:any)=>r.kind==='citation').map((r:any)=>[r.from,r.to])).toEqual([['source','target']]);
 const map=JSON.parse(await readFile(join(root,saved.autoMapPath),'utf8'));expect(map.edges.some((e:any)=>e.label==='인용'&&e.toEnd==='arrow')).toBe(true);expect(await readFile(join(root,source.pdfPath),'utf8')).toBe('%PDF-1.7 unchanged');
});
it('preserves existing citation links on failure and stops on rate limit or cancellation',async()=>{
 const source=paper('source'),target=paper('target'),unqueried=paper('unqueried');source.refs=[target.id];plugin.state.papers=[source,target,unqueried];
 const lookup=vi.spyOn(citationMetadata,'lookupCitationMetadata').mockRejectedValue(new HttpError(429));const result=await plugin.refreshCitationMetadata(new AbortController().signal);expect(lookup).toHaveBeenCalledOnce();expect(result.warnings).toHaveLength(1);expect(source.refs).toEqual([target.id]);expect(plugin.state.relations.find(r=>r.kind==='citation')?.to).toBe(target.id);
 await expect(plugin.refreshCitationMetadata(AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});expect(lookup).toHaveBeenCalledOnce();expect(askMock).not.toHaveBeenCalled();
});
it('rebuilds stored incoming Moonlight citations when the citing paper is added later',async()=>{
 const source=paper('stored-cited'),id='c'.repeat(40);source.moonlightCitationCards={groups:{Citations:[{title:'Later citing paper',semanticScholarId:id,url:'https://www.semanticscholar.org/paper/'+id,authors:[],year:'',abstractPreview:''}]},path:'cards.md',at:'test'};plugin.state.papers=[source];plugin.rebuild();expect(plugin.state.relations).toEqual([]);
 const citing=await plugin.add({...paper('later'),semanticScholarId:id},'',false,new AbortController().signal);expect(plugin.state.relations.some(r=>r.kind==='citation'&&r.from===citing.id&&r.to===source.id)).toBe(true);expect(askMock).not.toHaveBeenCalled();
});
it('reconnects only removed generated section predecessors to their existing restored note',async()=>{
 const removed=paper('removed-section'),kept=paper('kept-section'),absent=paper('absent-section');
 for(const p of [removed,kept,absent]){p.moonlightSectionsPath=`${p.id} — 문라이트 정리 양식 복구.md`;p.analysisPaths=[`${p.id} — 문라이트 정리.md`,'user note.md'];}
 await writeFile(join(root,removed.moonlightSectionsPath!),'restored removed');await writeFile(join(root,kept.moonlightSectionsPath!),'restored kept');await writeFile(join(root,kept.analysisPaths![0]),'original kept');plugin.state.papers=[removed,kept,absent];
 expect(await plugin.reconcileImportedSectionPaths(new AbortController().signal)).toBe(1);
 expect(removed.analysisPaths).toEqual([removed.moonlightSectionsPath,'user note.md']);expect(kept.analysisPaths![0]).toBe(`${kept.id} — 문라이트 정리.md`);expect(absent.analysisPaths![0]).toBe(`${absent.id} — 문라이트 정리.md`);
 expect(await readFile(join(root,kept.analysisPaths![0]),'utf8')).toBe('original kept');expect(await readFile(join(root,removed.moonlightSectionsPath!),'utf8')).toBe('restored removed');expect(await plugin.reconcileImportedSectionPaths(new AbortController().signal)).toBe(0);
 const signal=AbortSignal.abort();await expect(plugin.reconcileImportedSectionPaths(signal)).rejects.toThrow();
});
it('summarizes a directly imported address when requested and persists the result with no pending duplicate',async()=>{
 const candidate=paper('direct-summary');vi.spyOn(searchExtra,'resolvePaper').mockResolvedValue(candidate);askMock.mockResolvedValue('Evidence-based direct import summary');
 const record=await plugin.importAddress(candidate.url,candidate.title,{query:'memory',download:false,index:true,summary:true,summaryLimit:1},new AbortController().signal);
 expect(record.summary).toBe('Evidence-based direct import summary');expect(askMock).toHaveBeenCalledTimes(1);expect(await readFile(join(root,record.summaryPath!),'utf8')).toContain(record.summary);
 expect(plugin.state.pendingSummaries).toEqual([]);expect(plugin.state.papers).toHaveLength(1);
 plugin.state.config.model=''; // Existing papers must PASS even when AI is disconnected.
 await plugin.importAddress(candidate.url,candidate.title,{query:'memory',download:false,index:true,summary:true,summaryLimit:1},new AbortController().signal);
 expect(askMock).toHaveBeenCalledTimes(1);expect(plugin.state.papers).toHaveLength(1);expect(plugin.status).toContain('PASS');
});
it.each([false,true])('honors direct-import summary disabled or zero limit without calling AI (requested=%s)',async requested=>{
 const candidate=paper('direct-limit');vi.spyOn(searchExtra,'resolvePaper').mockResolvedValue(candidate);
 const record=await plugin.importAddress(candidate.url,candidate.title,{query:'',download:false,index:false,summary:requested,summaryLimit:0},new AbortController().signal);
 expect(askMock).not.toHaveBeenCalled();expect(record.summary).toBeUndefined();expect(plugin.state.pendingSummaries||[]).toEqual(requested?[record.id]:[]);
});
it('preserves a directly imported paper and queues retry when AI fails; cancellation still propagates',async()=>{
 const candidate=paper('direct-failure');vi.spyOn(searchExtra,'resolvePaper').mockResolvedValue(candidate);askMock.mockRejectedValue(new Error('AI service unavailable'));
 const record=await plugin.importAddress(candidate.url,candidate.title,{query:'',download:false,index:false,summary:true,summaryLimit:1},new AbortController().signal);
 expect(existsSync(join(root,record.notePath!))).toBe(true);expect(plugin.state.pendingSummaries).toEqual([record.id]);expect(plugin.status).toContain('요약 실패');
 const controller=new AbortController();controller.abort();await expect(plugin.importAddress(candidate.url,candidate.title,{query:'',download:false,index:false,summary:true,summaryLimit:1},controller.signal)).rejects.toMatchObject({name:'AbortError'});
 expect(plugin.state.papers).toHaveLength(1);
});
it('rejects invalid direct-import limits or missing AI connection before registering or downloading',async()=>{
 const resolve=vi.spyOn(searchExtra,'resolvePaper').mockResolvedValue(paper('direct-validation'));
 for(const summaryLimit of [-1,0.5,NaN])await expect(plugin.importAddress('https://example.org','Paper',{query:'',download:true,index:true,summary:true,summaryLimit},new AbortController().signal)).rejects.toThrow('한도');
 expect(resolve).not.toHaveBeenCalled();plugin.state.config.model='';await expect(plugin.importAddress('https://example.org','Paper',{query:'',download:true,index:true,summary:true,summaryLimit:1},new AbortController().signal)).rejects.toThrow('AI 연결');
 expect(resolve).toHaveBeenCalledTimes(1);expect(plugin.state.papers).toHaveLength(0);
});
it('retains a directly imported note for retry when cancellation interrupts its AI summary',async()=>{
 const candidate=paper('direct-cancel'),controller=new AbortController();vi.spyOn(searchExtra,'resolvePaper').mockResolvedValue(candidate);
 askMock.mockImplementation(async()=>{controller.abort();throw new DOMException('Cancelled','AbortError');});
 await expect(plugin.importAddress(candidate.url,candidate.title,{query:'',download:false,index:false,summary:true,summaryLimit:1},controller.signal)).rejects.toMatchObject({name:'AbortError'});
 const record=plugin.state.papers[0];expect(existsSync(join(root,record.notePath!))).toBe(true);expect(record.summaryPath).toBeUndefined();expect(plugin.state.pendingSummaries).toEqual([record.id]);
});
it('continues saving repeated conversation titles beyond 100 without changing prior files',async()=>{
 const dir='대화',title='같은 질문';await mkdir(join(root,dir));
 for(let i=1;i<=120;i++)await writeFile(join(root,dir,`${title}${i===1?'':` (${i})`}.md`),`Original conversation ${i}`);
 const path=await plugin.namedPath(dir,title,'md');expect(path).toBe(`${dir}/${title} (121).md`);
 await plugin.app.vault.create(path,'New conversation');
 expect(await readFile(join(root,dir,`${title} (120).md`),'utf8')).toBe('Original conversation 120');
 expect(await readdir(join(root,dir))).toHaveLength(121);
});
it('reuses identical PDF content beyond the former filename collision limit',async()=>{
 const dir='원문',title='동일한 논문 제목',bytes=Buffer.from('%PDF-1.7 same original');await mkdir(join(root,dir));
 for(let i=1;i<=120;i++)await writeFile(join(root,dir,`${title}${i===1?'':` (${i})`}.pdf`),i===120?bytes:Buffer.from(`%PDF-1.7 different ${i}`));
 const target=`${dir}/${title} (120).pdf`,before=statSync(join(root,target)).mtimeMs;
 expect(await plugin.namedPath(dir,title,'pdf',bytes)).toBe(target);
 expect(statSync(join(root,target)).mtimeMs).toBe(before);expect(await readdir(join(root,dir))).toHaveLength(120);
});
it.each(['',' · AI 생성 초록 아님'])('repairs missing links in managed notes and preserves user edits and raw imports (legacy suffix %j)',async suffix=>{
 const p=paper('links');p.notePath='paper.md';p.abstractSource={url:'https://example.org/abstract',provider:'Europe PMC',matchedBy:'doi',at:'2026-10-01',path:'abstract.md'};plugin.state.papers=[p];
 const editedPaper={...p,id:'edited-abstract',abstractSource:{...p.abstractSource,path:'edited-abstract.md'}};plugin.state.papers.push(editedPaper);
 const chat={id:'links-chat',paperId:p.id,title:'Links',path:'chat.md',rawPath:'original.txt',turns:[{role:'assistant' as const,at:'2026-10-01',text:'[PDF 확보](<https://example.org/paper.pdf>)'}]};
 const edited={...chat,id:'edited',path:'edited.md'};plugin.state.chats=[chat,edited];
 const current=chatMarkdown(chat,p),old=current.replace(/<\/?[a-z][^>]*>/gi,'');
 await writeFile(join(root,'chat.md'),old);await writeFile(join(root,'edited.md'),old+'\n내 메모');await writeFile(join(root,'original.txt'),'original <https://example.org/paper.pdf>');
 const abstract=`# 공개 초록\n\n논문: [[paper.md]]\n\n## 공개 초록\n\n${p.abstract}\n\n출처: [Europe PMC](<https://example.org/abstract>)\n\n논문 일치 확인: doi`;
 const brokenAbstract=abstract.replace('(<https://example.org/abstract>)','()')+suffix;
 await writeFile(join(root,'abstract.md'),brokenAbstract);
 await writeFile(join(root,'edited-abstract.md'),brokenAbstract+'\n내 초록 메모');
 await plugin.repairManagedLinks(new AbortController().signal);
 expect(await readFile(join(root,'chat.md'),'utf8')).toBe(current);expect(await readFile(join(root,'abstract.md'),'utf8')).toBe(abstract);
 expect(await readFile(join(root,'edited-abstract.md'),'utf8')).toBe(brokenAbstract+'\n내 초록 메모');
 expect(await readFile(join(root,'edited.md'),'utf8')).toBe(old+'\n내 메모');expect(await readFile(join(root,'original.txt'),'utf8')).toBe('original <https://example.org/paper.pdf>');
 const names=await readdir(root);expect(names.filter(n=>n.includes('링크 복구 전 보존'))).toHaveLength(2);
 await plugin.repairManagedLinks(new AbortController().signal);expect(await readdir(root)).toEqual(names);
 const signal=AbortSignal.abort();await expect(plugin.repairManagedLinks(signal)).rejects.toMatchObject({name:'AbortError'});
});
it('keeps failed Moonlight entries searchable with access links and retries without duplicating or losing a connected PDF',async()=>{
    const entry={title:'Unavailable paper',url:'https://www.themoonlight.io/paper/unavailable'},signal=new AbortController().signal;
    const first=await plugin.recordMoonlightFailure(entry,new Error('내용을 읽지 못했습니다'),signal);
    expect(first.url).toBe(entry.url);expect(first.moonlightImportedComplete).toBe(false);
    expect(await readFile(join(root,first.notePath!),'utf8')).toContain(entry.url);
    first.pdfPath='user-connected.pdf';
    const second=await plugin.recordMoonlightFailure(entry,new Error('다시 확인 필요'),signal);
    expect(second).toBe(first);expect(second.pdfPath).toBe('user-connected.pdf');expect(plugin.state.papers).toHaveLength(1);
    expect(JSON.parse(await readFile(join(root,'data.json'),'utf8')).papers[0].moonlightImportError).toBe('다시 확인 필요');
});
it('does not register a failed entry when the import was cancelled',async()=>{
    const c=new AbortController();c.abort();await expect(plugin.recordMoonlightFailure({title:'Cancelled paper',url:'https://www.themoonlight.io/paper/cancelled'},new Error('cancel'),c.signal)).rejects.toMatchObject({name:'AbortError'});expect(plugin.state.papers).toHaveLength(0);
});
it('isolates a failed explicit refresh from the completed import, PDF, saved sections and original conversations',async()=>{
 const signal=new AbortController().signal,entry={title:'Completed paper',url:'https://www.themoonlight.io/paper/completed'};
 const p=await plugin.recordMoonlightFailure(entry,new Error('old'),signal);p.moonlightImportedComplete=true;delete p.moonlightImportError;p.pdfPath='original.pdf';p.moonlightSections={Summary:'Saved summary'};p.conversationPaths=['original.md'];const before=JSON.stringify({sections:p.moonlightSections,chats:plugin.state.chats});
 await plugin.recordMoonlightFailure(entry,new Error('refresh failed'),signal,true);expect(p.moonlightImportedComplete).toBe(true);expect(p.moonlightImportError).toBeUndefined();expect(p.moonlightRefreshError).toBe('refresh failed');expect(p.pdfPath).toBe('original.pdf');expect(p.conversationPaths).toEqual(['original.md']);expect(JSON.stringify({sections:p.moonlightSections,chats:plugin.state.chats})).toBe(before);
});
it('keeps identical Moonlight sections and edited notes without copies, while merging a partial refresh into a new preserved note',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('section-refresh'),'',false,signal);p.moonlightSections={Summary:'Saved summary','Keyword Dictionary':'Saved terms'};p.moonlightSectionsPath='saved-sections.md';await writeFile(join(root,p.moonlightSectionsPath),'Original note plus user edits');
 const files=await readdir(root);await plugin.saveMoonlightSections(p,{Summary:'Saved summary'},p.url,signal);expect(await readdir(root)).toEqual(files);expect(p.moonlightSectionsPath).toBe('saved-sections.md');
 await plugin.saveMoonlightSections(p,{Summary:'Updated summary'},p.url,signal);expect(p.moonlightSections).toEqual({Summary:'Updated summary','Keyword Dictionary':'Saved terms'});expect(p.moonlightSectionsPath).not.toBe('saved-sections.md');expect(await readFile(join(root,'saved-sections.md'),'utf8')).toBe('Original note plus user edits');expect(await readFile(join(root,p.moonlightSectionsPath!),'utf8')).toContain('Saved terms');
 const controller=new AbortController();controller.abort();await expect(plugin.saveMoonlightSections(p,{Summary:'Cancelled'},p.url,controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(p.moonlightSections.Summary).toBe('Updated summary');
});
it('skips uninitialized views during progress updates and loads the deferred leaf before revealing it',async()=>{
    const order:string[]=[],leaf={view:{},getViewState:()=>({state:{tab:'library'}}),loadIfDeferred:async()=>{order.push('load');}};
    const workspace=plugin.app.workspace as any;workspace.getLeavesOfType=()=>[leaf];workspace.setActiveLeaf=()=>{order.push('activate');};workspace.revealLeaf=async()=>{order.push('reveal');};
    expect(()=>plugin.refresh()).not.toThrow();expect(()=>plugin.refreshStatus()).not.toThrow();
    await plugin.open();expect(order).toEqual(['load','reveal','activate']);
});
it('reports the automatic time limit distinctly and permits a subsequent job',async()=>{
    vi.useFakeTimers();try{
        const job=plugin.job(signal=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('cancel','AbortError')),{once:true})),50);
        await vi.advanceTimersByTimeAsync(50);await job;
        expect(plugin.status).toContain('시간 제한');expect(plugin.controller).toBeNull();
        let ran=false;await plugin.job(async()=>{ran=true;});expect(ran).toBe(true);
    }finally{vi.useRealTimers();}
});
it('keeps relationships unchanged on malformed provider output and saves a subsequent evidence-backed comparison',async()=>{
    const a=paper('a'),b=paper('b'),signal=new AbortController().signal;
    const before=JSON.stringify(plugin.state.relations);
    askMock.mockResolvedValueOnce('{"kind":"extends","reason":"invalid".replace}');
    await expect(plugin.compare(a,b,signal)).rejects.toThrow('비교 응답 형식이 올바르지 않습니다');
    expect(JSON.stringify(plugin.state.relations)).toBe(before);
    askMock.mockResolvedValueOnce(JSON.stringify({kind:'supports',reason:'근거를 대조한 후보',quoteA:a.abstract,quoteB:b.abstract}));
    await plugin.compare(a,b,signal);
    expect(plugin.state.relations).toHaveLength(1);
    expect(plugin.state.relations[0].status).toBe('candidate');
    expect(JSON.parse(await readFile(join(root,'data.json'),'utf8')).relations).toHaveLength(1);
});
it('keeps prior conversation context and imported originals, backing up user edits before updating a transcript',async()=>{
    const signal=new AbortController().signal,p=await plugin.add(paper('a'),'memory',false,signal);
    p.conversationText='Original imported Moonlight conversation';
    await writeFile(join(root,'original-chat.txt'),p.conversationText);
    askMock.mockResolvedValueOnce('First answer').mockResolvedValueOnce('Second answer');
    const first=await plugin.answer(p,'논문 질문','First question',signal);
    const path=join(root,first.path!);await writeFile(path,(await readFile(path,'utf8'))+'\n사용자가 추가한 메모');
    const second=await plugin.answer(p,'논문 질문','Follow-up question',signal,first.id);
    expect(askMock.mock.calls[1][1]).toContain('First question');expect(askMock.mock.calls[1][1]).toContain('First answer');
    expect(second.turns).toHaveLength(4);expect(plugin.state.chats).toHaveLength(1);
    const names=await readdir(dirname(path));const backup=names.find(n=>n.includes('수정본 보존'))!;
    expect(await readFile(join(dirname(path),backup),'utf8')).toContain('사용자가 추가한 메모');
    expect(await readFile(join(root,'original-chat.txt'),'utf8')).toBe(p.conversationText);
    askMock.mockRejectedValueOnce(new Error('provider failed'));await expect(plugin.answer(p,'논문 질문','failed question',signal,first.id)).rejects.toThrow();
    expect(plugin.state.chats![0].turns).toHaveLength(4);expect(p.aiConversationText).not.toContain('failed question');
    expect(await readFile(join(root,'data.json'),'utf8')).not.toContain('fixture-key-never-transmitted');
});
it('keeps available academic and web links in a reply during an optional search outage',async()=>{
    const signal=new AbortController().signal,p=await plugin.add(paper('a'),'',false,signal);
    const crossref={...paper('crossref-paper'),source:'Crossref'};
    const web={title:'Web evidence',url:'https://example.com/article',snippet:'Related results'};
    const warnings=[questionSearchWarning('europepmc',new HttpError(503))];
    askMock.mockResolvedValue('Answer grounded in the available sources.');
    const chat=await plugin.answer(p,'논문 질문','Compare published findings and show sources',signal,undefined,undefined,undefined,false,{
        query:'spatial memory',papers:[crossref],web:[web],warnings
    });
    const transcript=await readFile(join(root,chat.path!),'utf8');
    expect(transcript).toContain(`[${crossref.title}](<${crossref.url}>) · Crossref`);
    expect(transcript).toContain('> [!cite]- 외부 자료 검색 · spatial memory');
    expect(transcript).toContain('[Web evidence](<https://example.com/article>)');
    expect(transcript).toContain('> [!info]- 일부 검색처 응답 없음\n> - '+warnings[0]);
    expect(askMock.mock.calls[0][1]).toContain(web.title);
    expect(askMock.mock.calls[0][1]).toContain('제1저자 Kim · 2025');
    expect(transcript).toContain('Crossref · 제1저자 Kim · 2025');
});
it('does not persist a billed response arriving after cancellation',async()=>{
    const controller=new AbortController(),p=await plugin.add(paper('a'),'memory',false,controller.signal);
    askMock.mockImplementation(async()=>{controller.abort();return 'arrived after cancel';});
    await expect(plugin.answer(p,'논문 질문','cancel',controller.signal)).rejects.toThrow();
    expect(plugin.state.chats||[]).toHaveLength(0);expect(p.aiConversationText).toBeUndefined();
});
it('continues summary queue under the count cap, skips finished entries, and stops after a global rate limit',async()=>{
    const signal=new AbortController().signal, records=[];
    for(const id of ['a','b','c','d'])records.push(await plugin.add(paper(id),'memory',false,signal));
    records[0].summary='already completed';plugin.state.pendingSummaries=['a','missing','b','b','c','d'];
    askMock.mockResolvedValueOnce('New summary').mockRejectedValueOnce(new HttpError(429));
    await plugin.summarizePending(3,signal);
    expect(askMock).toHaveBeenCalledTimes(2);expect(records[1].summary).toBe('New summary');expect(plugin.state.pendingSummaries).toEqual(['c','d']);
    askMock.mockResolvedValueOnce('Retry summary');await plugin.summarizePending(1,signal);
    expect(plugin.state.pendingSummaries).toEqual(['d']);expect(askMock).toHaveBeenCalledTimes(3);
    expect(plugin.app.workspace.openLinkText).not.toHaveBeenCalled();
});
it('preserves prior PDF bytes and annotations when a different PDF is attached and reuses identical attachments',async()=>{
    const signal=new AbortController().signal,p=await plugin.add(paper('a'),'memory',false,signal);
    const old=Buffer.from('%PDF-1.4\nOriginal test fixture'),fresh=Buffer.from('%PDF-1.4\nReplacement test fixture');
    const array=(b:Buffer)=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer;
    await plugin.attachPdf(p,array(old),signal);const oldPath=p.pdfPath!;
    p.annotations=[{id:'mark',page:1,quote:'original annotation',rects:[],at:'now'}];p.pdfIndex={hash:createHash('sha256').update(old).digest('hex'),pages:[],totalPages:1,truncated:false};
    await plugin.attachPdf(p,array(fresh),signal);
    expect(p.pdfPath).not.toBe(oldPath);expect(await readFile(join(root,oldPath))).toEqual(old);expect(p.pdfIndex).toBeUndefined();expect(p.annotations).toEqual([]);expect(p.annotationArchives![0].annotations[0].quote).toBe('original annotation');
    const newPath=p.pdfPath;p.annotations=[{id:'new',page:1,quote:'new mark',rects:[],at:'now'}];await plugin.attachPdf(p,array(fresh),signal);
    expect(p.pdfPath).toBe(newPath);expect(p.annotations[0].quote).toBe('new mark');expect(await readdir(join(root,p.folder!,'원문'))).toHaveLength(2);
});

it('refreshes only exact owned placeholder notes and duplicate collection never downloads again',async()=>{
    const signal=new AbortController().signal, original=paper('a');
    const p=await plugin.add({...original,year:0,authors:[],abstract:null},'memory',false,signal);
    p.pdfPath='already.pdf';await writeFile(join(root,p.pdfPath),'existing PDF');
    const download=vi.spyOn(plugin,'download');
    await plugin.add(original,'memory',true,signal);
    expect(download).not.toHaveBeenCalled();
    expect(await readFile(join(root,p.notePath!),'utf8')).toContain('Kim · 2025');
    await writeFile(join(root,p.notePath!),plugin.note({...p,year:0,authors:[],abstract:null}));
    await plugin.refreshOwnedNotes();expect(await readFile(join(root,p.notePath!),'utf8')).toContain('Kim · 2025');
    const edited=plugin.note({...p,year:0,authors:[],abstract:null})+'내가 쓴 메모';
    await writeFile(join(root,p.notePath!),edited);await plugin.refreshOwnedNotes();
    expect(await readFile(join(root,p.notePath!),'utf8')).toBe(edited);
});
it('merges collection tags and research keywords for duplicate papers without replacing user notes or originals',async()=>{
 const signal=new AbortController().signal,p=await plugin.add({...paper('collection'),tags:['my tag'],researchKeywords:['memory'],topics:['existing topic']},'old search',false,signal);
 p.pdfPath='already.pdf';p.summary='User summary';await writeFile(join(root,p.pdfPath),'original PDF');await writeFile(join(root,p.notePath!),'User note');
 const download=vi.spyOn(plugin,'download');
 await plugin.add({...paper('collection'),tags:['research collection','my tag'],researchKeywords:['object recognition','memory'],topics:['new topic']},'new search',true,signal);
 expect(plugin.state.papers).toHaveLength(1);expect(p.tags).toEqual(['my tag','research collection']);expect(p.researchKeywords).toEqual(['memory','object recognition']);expect(p.topics).toEqual(['existing topic','new topic']);
 expect(p.keywords).toContain('old search');expect(p.summary).toBe('User summary');expect(download).not.toHaveBeenCalled();expect(await readFile(join(root,p.notePath!),'utf8')).toBe('User note');expect(await readFile(join(root,p.pdfPath),'utf8')).toBe('original PDF');
});
it('batch imports named conversations, reuses identical PDFs and preserves original chat text after renaming',async()=>{
 const signal=new AbortController().signal,bytes=Buffer.from('%PDF-1.7\nfixture bytes'),pdf=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 const input={title:'Batch imported paper',doi:'',url:'',keywords:'memory',conversation:'You: Original unchanged conversation',conversationTitle:'실험 설계',pdf};
 await plugin.importBatch([input],signal);const p=plugin.state.papers[0],path=p.conversationPaths![0],raw=path.replace(/\.md$/,'.txt'),original=await readFile(join(root,raw),'utf8'),wrapper=await readFile(join(root,path),'utf8');
 expect(path).toContain('실험 설계');expect(p.conversationTitles![path]).toBe('실험 설계');
 await plugin.renameConversation(p,path,'결과 해석',signal);await plugin.importBatch([input],signal);
 expect(plugin.state.papers).toHaveLength(1);expect(p.conversationPaths).toHaveLength(1);expect(p.conversationTitles![path]).toBe('결과 해석');expect(await readFile(join(root,raw),'utf8')).toBe(original);expect(await readFile(join(root,path),'utf8')).toBe(wrapper);
});
it('imports more than the former two-million-character ceiling without truncation and applies user limits before saving',async()=>{
 const signal=new AbortController().signal,conversation='논문 대화 원문\n'.repeat(250001),title='길고 상세한 대화 제목 '.repeat(40).trim(),input={title:'Long conversation paper',doi:'',url:'',keywords:'',conversation,conversationTitle:title};
 expect(conversation.length).toBeGreaterThan(2000000);
 plugin.state.config.conversationImportCharacters=100;
 await expect(plugin.importBatch([input],signal)).rejects.toThrow('설정한');expect(plugin.state.papers).toHaveLength(0);
 await expect(plugin.importMoonlight(input,signal)).rejects.toThrow('설정한');expect(plugin.state.papers).toHaveLength(0);
 plugin.state.config.conversationImportCharacters=0;plugin.state.config.conversationTitleCharacters=120;
 await expect(plugin.importBatch([input],signal)).rejects.toThrow('대화 제목');expect(plugin.state.papers).toHaveLength(0);
 plugin.state.config.conversationTitleCharacters=0;await plugin.importBatch([input],signal);const p=plugin.state.papers[0],path=p.conversationPaths![0];
 expect(await readFile(join(root,path.replace(/\.md$/,'.txt')),'utf8')).toBe(conversation);expect(p.conversationTitles![path]).toBe(title);
 await plugin.renameConversation(p,path,title+' 갱신',signal);expect(p.conversationTitles![path]).toBe(title+' 갱신');
 expect(Buffer.byteLength(basename(path),'utf8')).toBeLessThan(255);
 await plugin.importBatch([input],signal);expect(p.conversationPaths).toHaveLength(1);
 plugin.state.config.conversationTitleCharacters=120;await expect(plugin.renameConversation(p,path,title,signal)).rejects.toThrow('대화 제목');expect(p.conversationTitles![path]).toBe(title+' 갱신');
});
it('validates all batch PDF signatures before storing any rows, and cancellation leaves no new records',async()=>{
 const inputs=[{title:'good',doi:'',url:'',keywords:'',conversation:'text'},{title:'bad',doi:'',url:'',keywords:'',conversation:'',pdf:new TextEncoder().encode('not PDF').buffer}];
 await expect(plugin.importBatch(inputs,new AbortController().signal)).rejects.toThrow();expect(plugin.state.papers).toHaveLength(0);
 const c=new AbortController();c.abort();await expect(plugin.importBatch([inputs[0]],c.signal)).rejects.toThrow();expect(plugin.state.papers).toHaveLength(0);
});
it('attaches a batch conversation to an explicit existing metadata paper without creating a duplicate',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('existing'),'memory',false,signal);
 await plugin.importBatch([{paperId:p.id,title:p.title,doi:'',url:'',keywords:'',conversation:'imported existing chat',conversationTitle:'방법 검토'}],signal);
 expect(plugin.state.papers).toHaveLength(1);expect(p.conversationPaths).toHaveLength(1);
});
it('renames generated chats while backing up user edits and preserving turns',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('rename'),'memory',false,signal);askMock.mockResolvedValueOnce('answer');const chat=await plugin.answer(p,'논문 질문','question',signal);
 await writeFile(join(root,chat.path!),(await readFile(join(root,chat.path!),'utf8'))+'\nUser edits');
 await plugin.renameConversation(p,chat.path!,'지정한 제목',signal);expect(chat.title).toBe('지정한 제목');expect(chat.turns).toHaveLength(2);expect(await readFile(join(root,chat.path!),'utf8')).toContain('# 지정한 제목');
 const names=await readdir(dirname(join(root,chat.path!)));expect(names.some(n=>n.includes('수정본 보존'))).toBe(true);
});
it('saves PDF term explanations and all summaries together only after evidence validation',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('terms'),'memory',false,signal);
 const source='The hippocampus supports spatial memory.';p.pdfPath='original.pdf';await writeFile(join(root,p.pdfPath),'%PDF-1.7 fixture');p.pdfIndex={pages:[{page:1,text:source}],totalPages:1,truncated:false} as any;
 askMock.mockResolvedValueOnce(JSON.stringify({threeLines:'Question\nMethod\nResult',summary:'Detailed method and results [p.1]',terms:[{term:'hippocampus',meaning:'해마',aliases:['HPC'],evidence:source}]}));
 await plugin.analyzeUploadedPdf(p,signal);expect(p.terms?.[0].meaning).toBe('해마');expect(p.threeLineSummary).toContain('Method');expect(p.summaryPath).toBeTruthy();expect(await readFile(join(root,p.summaryPath!),'utf8')).toContain('단어 설명');
 askMock.mockResolvedValueOnce(JSON.stringify({threeLines:'Q\nM\nR',summary:'Bad answer',terms:[{term:'fake',meaning:'bad',aliases:[],evidence:'Invented non-source statement.'}]}));
 await expect(plugin.analyzeUploadedPdf(p,signal)).rejects.toThrow('원문');expect(p.summary).toBe('Detailed method and results [p.1]');
});

it('imports a multi-question discussion as one chat in its paper folder and keeps raw bytes',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('thread'),'memory',false,signal);
 const turns=[{role:'user' as const,text:'첫 질문'},{role:'assistant' as const,text:'## 방법\n\n- 대조군\n- 처리군'},{role:'user' as const,text:'후속 질문'},{role:'assistant' as const,text:'| 값 | 결과 |\n| --- | --- |\n| 1 | 2 |'}];
 const conversation=turns.map(t=>`## ${t.role}\n\n${t.text}`).join('\n\n');const input={paperId:p.id,title:p.title,doi:'',url:'https://www.themoonlight.io/paper/03527f1e-63a5-4192-9e5b-b10741d99490',keywords:'',conversation,conversationTitle:'방법 검토',conversationTurns:turns};
 await plugin.importMoonlight(input,signal);await plugin.importMoonlight(input,signal);
 expect(plugin.state.chats).toHaveLength(1);expect(plugin.state.chats![0].turns).toHaveLength(4);expect(p.conversationPaths).toHaveLength(1);
 expect(p.conversationPaths![0]).toContain(`/논문/${p.title}/대화/방법 검토.md`);
 expect(await readFile(join(root,p.conversationPaths![0].replace(/\.md$/,'.txt')),'utf8')).toBe(conversation);
 expect(await readFile(join(root,p.conversationPaths![0]),'utf8')).toContain('| --- | --- |');
});
it('archives legacy direct-import associations without losing original bytes',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('legacy'),'memory',false,signal);
 await plugin.importMoonlight({paperId:p.id,title:p.title,doi:'',url:'https://www.themoonlight.io/paper/03527f1e-63a5-4192-9e5b-b10741d99490',keywords:'',conversation:'Question\nOriginal answer',conversationTitle:'旧 대화'},signal);
 const raw=await readFile(join(root,p.conversationPaths![0].replace(/\.md$/,'.txt')));p.moonlightSectionsPath='legacy.md';
 await plugin.organizeConversations();expect(p.conversationPaths).toHaveLength(0);expect(p.moonlightImportedComplete).toBe(false);
 const dir=join(root,p.conversationFolder!,'이전 가져오기 확인');const files=await readdir(dir);const archive=files.find(x=>x.endsWith('.txt'))!;
 expect(await readFile(join(dir,archive))).toEqual(raw);expect(files).toContain('읽어주세요.md');
 await plugin.organizeConversations();expect(await readdir(dir)).toEqual(files);
});
it('splits and merges question-answer blocks into derived paper conversations while preserving originals and deduplicating repeats',async()=>{
 const {questionBlocks}=await import('./chat-organize');const signal=new AbortController().signal,p=await plugin.add(paper('organized'),'memory',false,signal);
 askMock.mockResolvedValueOnce('方法 **answer**').mockResolvedValueOnce('Results | table');let original=await plugin.answer(p,'질문','방법?',signal);original=await plugin.answer(p,'질문','결과?',signal,original.id);
 const originalBytes=await readFile(join(root,original.path!)),blocks=questionBlocks([original]),groups=blocks.map((b,i)=>({title:`주제 ${i+1}`,ids:[b.id]}));
 const split=await plugin.organizeQuestions(p,blocks,groups,signal);expect(split).toHaveLength(2);expect(split[0].turns).toEqual(original.turns.slice(0,2));expect(split[1].turns).toEqual(original.turns.slice(2));expect(split[0].path).toContain('/대화/');expect(await readFile(join(root,original.path!))).toEqual(originalBytes);
 expect(await readFile(join(root,split[0].path!),'utf8')).toContain(`[[${original.path}]]`);
 await plugin.organizeQuestions(p,blocks,groups,signal);expect(plugin.state.chats).toHaveLength(3);
 const merged=await plugin.organizeQuestions(p,blocks,[{title:'합친 대화',ids:blocks.map(b=>b.id)}],signal);expect(merged[0].turns).toEqual(original.turns);
 await expect(plugin.organizeQuestions(p,blocks,[{title:'누락',ids:[blocks[0].id]}],signal)).rejects.toThrow();expect(plugin.state.chats).toHaveLength(4);
 const c=new AbortController();c.abort();await expect(plugin.organizeQuestions(p,blocks,groups,c.signal)).rejects.toThrow();expect(await readFile(join(root,original.path!))).toEqual(originalBytes);
});
it('refuses a stale grouping plan when source answers change',async()=>{
 const {questionBlocks}=await import('./chat-organize');const signal=new AbortController().signal,p=await plugin.add(paper('stale'),'memory',false,signal);askMock.mockResolvedValue('answer');const chat=await plugin.answer(p,'질문','방법?',signal),blocks=questionBlocks([chat]);chat.turns[1]={...chat.turns[1],text:'changed'};
 await expect(plugin.organizeQuestions(p,blocks,[{title:'주제',ids:blocks.map(b=>b.id)}],signal)).rejects.toThrow('바뀌었습니다');expect(plugin.state.chats).toHaveLength(1);
});
it('updates a source discussion in place and keeps its old raw text, local continuation and custom title on repeated imports',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('revision'),'memory',false,signal);
 const first={paperId:p.id,title:p.title,doi:'',url:'',keywords:'',conversation:'Question\nAnswer',conversationTitle:'원래 제목',conversationKey:'discussion-id',conversationTurns:[{role:'user' as const,text:'Question'},{role:'assistant' as const,text:'Answer'}]};
 await plugin.importMoonlight(first,signal);const source=plugin.state.chats![0],raw=source.rawPath!,path=source.path!;await plugin.renameConversation(p,path,'내 제목',signal);askMock.mockResolvedValue('Local answer');await plugin.answer(p,'질문','Local question',signal,source.id);
 await plugin.importMoonlight(first,signal);expect(plugin.state.chats![0].turns).toHaveLength(4);expect(plugin.state.chats![0].title).toBe('내 제목');
 await plugin.importMoonlight({...first,conversation:'Question\nAnswer\nFollow-up\nNew answer',conversationTurns:[...first.conversationTurns,{role:'user',text:'Follow-up'},{role:'assistant',text:'New answer'}]},signal);
 expect(plugin.state.chats).toHaveLength(1);expect(plugin.state.chats![0].id).toBe(source.id);expect(plugin.state.chats![0].path).toBe(path);expect(plugin.state.chats![0].turns).toHaveLength(6);expect(plugin.state.chats![0].title).toBe('내 제목');expect(await readFile(join(root,raw),'utf8')).toBe(first.conversation);expect(plugin.state.chats![0].rawPath).not.toBe(raw);expect(p.conversationPaths).toHaveLength(1);
});
it('archives an earlier unkeyed duplicate without deleting either original transcript or raw bytes',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('legacydup'),'memory',false,signal),turns=[{role:'user' as const,text:'Question'},{role:'assistant' as const,text:'Answer'}];
 const base={paperId:p.id,title:p.title,doi:'',url:'',keywords:'',conversationTitle:'同じ 대화',conversationTurns:turns};await plugin.importMoonlight({...base,conversation:'old text'},signal);const old=plugin.state.chats![0],raw=await readFile(join(root,old.rawPath!));
 await plugin.importMoonlight({...base,conversation:'new text',conversationTitle:'other',conversationKey:'key'},signal);plugin.state.chats![1].title=old.title;
 await plugin.consolidateImportedConversations();expect(plugin.state.chats).toHaveLength(1);expect(p.conversationPaths).toHaveLength(1);const archive=join(root,p.conversationFolder!,'이전 가져오기 확인');const names=await readdir(archive);expect(await readFile(join(archive,names.find(x=>x.endsWith('.txt'))!))).toEqual(raw);expect(names.some(x=>x.includes('중복 기록 안내'))).toBe(true);
 await plugin.consolidateImportedConversations();expect(await readdir(archive)).toEqual(names);
});
it('recognizes changed answer text in an unkeyed legacy discussion by its question sequence',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('legacykey'),'memory',false,signal),base={paperId:p.id,title:p.title,doi:'',url:'',keywords:'',conversationTitle:'방법',conversationTurns:[{role:'user' as const,text:'Method?'},{role:'assistant' as const,text:'old'}]};
 await plugin.importMoonlight({...base,conversation:'old'},signal);const id=plugin.state.chats![0].id;
 await plugin.importMoonlight({...base,conversation:'new',conversationKey:'stable',conversationTurns:[base.conversationTurns[0],{role:'assistant',text:'new'}]},signal);expect(plugin.state.chats).toHaveLength(1);expect(plugin.state.chats![0].id).toBe(id);expect(plugin.state.chats![0].sourceKey).toBe('stable');
});

it('queues a manual PDF connection behind a running job and executes it once',async()=>{
 let release!:()=>void;const events:string[]=[];const active=plugin.job(async()=>{events.push('start');await new Promise<void>(r=>release=r);events.push('finish');});
 plugin.queuePdf(async()=>{events.push('attach');});expect(events).toEqual(['start']);release();await active;await new Promise(r=>setTimeout(r,10));expect(events).toEqual(['start','finish','attach']);expect(plugin.pdfQueue).toHaveLength(0);
});
it('blocks an attachment mismatch before changing files or references',async()=>{
 const p=paper('wrong'),before=JSON.stringify(p);vi.spyOn(plugin,'inspectPdf').mockResolvedValue({status:'mismatch',method:'title',hash:'different',detectedDois:[],reason:'다른 논문 제목'});
 const bytes=Buffer.from('%PDF-1.7\n'+ 'x'.repeat(150));await expect(plugin.attachPdf(p,bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),new AbortController().signal)).rejects.toThrow('일치하지 않습니다');expect(JSON.stringify(p)).toBe(before);expect(await readdir(root)).toHaveLength(0);
});

it('updates citation relationships on individual additions and duplicate metadata enrichment',async()=>{
 const signal=new AbortController().signal,a=paper('citation-a'),b=paper('citation-b');a.refs=[b.id];await plugin.add(a,'',false,signal);await plugin.add(b,'',false,signal);expect(plugin.state.relations.some(r=>r.from===a.id&&r.to===b.id&&r.kind==='citation')).toBe(true);
 const c=paper('citation-c');await plugin.add(c,'',false,signal);await plugin.add({...b,refs:[c.id]},'',false,signal);expect(plugin.state.relations.some(r=>r.from===b.id&&r.to===c.id&&r.kind==='citation')).toBe(true);
});

it('downloads an available PDF URL automatically and stores its identity evidence',async()=>{
 const p=paper('available');p.pdfUrl='https://example.org/paper.pdf';const bytes=Buffer.from('%PDF-1.7\nfixture');vi.spyOn(network,'http').mockResolvedValue({status:200,bytes,headers:{}});vi.mocked(indexPdf).mockResolvedValue({hash:'fixture',pages:[{page:1,text:`${p.title} DOI ${p.doi}`}],totalPages:1,truncated:false});
 await plugin.download(p,new AbortController().signal);expect(p.pdfPath).toContain(p.title);expect(p.pdfIdentity?.status).toBe('matched');expect(p.downloadError).toBeUndefined();expect(await readFile(join(root,p.pdfPath!))).toEqual(bytes);
});
it('leaves access links and a precise error when all PDF sources deny access',async()=>{
 const p=paper('denied');p.pdfUrl='https://example.org/denied.pdf';vi.spyOn(network,'http').mockResolvedValue({status:403,bytes:Buffer.from('Denied'),headers:{}});vi.spyOn(network,'json').mockRejectedValue(new Error('metadata unavailable'));
 await plugin.download(p,new AbortController().signal);expect(p.pdfPath).toBeUndefined();expect(p.pdfUrl).toBe('https://example.org/denied.pdf');expect(p.downloadError).toContain('403');
});
it('saves a supplement beside the verified original and retains blocked PDFs and external resource links', async () => {
 const p=paper('supplement-download'), signal=new AbortController().signal;
 p.url='https://publisher.example/article';
 p.pdfUrl='https://publisher.example/main.pdf';
 plugin.state.papers=[p];
 const original=Buffer.from('%PDF-1.7\nfixture original'), supplement=Buffer.from('%PDF-1.7\nfixture supplement');
 const landing=Buffer.from(`<article>
  <a href="/main.pdf">Article PDF</a>
  <h2>Supplementary Material</h2>
  <a href="/attachments/s1.pdf">Supplementary figures</a>
  <a href="/attachments/s2.pdf">Supplementary methods</a>
  <a href="/attachments/clip.mp4">Video S1</a>
  <a href="/attachments/s1.pdf#page=2">Figures mirror</a>
  <h2>Data Availability</h2><a href="https://repository.example/record">Dataset</a>
  <h2>References</h2><a href="/unrelated.pdf">Cited paper</a>
 </article>`);
 const fetch=vi.spyOn(network,'http').mockImplementation(async (url) => {
  const response=(bytes:Buffer,status=200)=>({status,bytes,headers:{},finalUrl:url});
  if(url===p.url)return response(landing);
  if(url===p.pdfUrl)return response(original);
  if(url.endsWith('s1.pdf'))return response(supplement);
  if(url.endsWith('s2.pdf'))return response(Buffer.from('restricted'),403);
  throw new Error(`Unexpected request: ${url}`);
 });
 vi.mocked(indexPdf).mockResolvedValue({hash:'fixture',pages:[{page:1,text:`${p.title} DOI ${p.doi}`}],totalPages:1,truncated:false});
 await plugin.download(p,signal);
 const [figures, methods, video, data]=p.supplementaryMaterials!;
 expect(p.supplementaryCheck).toBe('checked');
 expect(figures.path).toBe(`${p.folder}/보충자료/Supplementary figures.pdf`);
 expect(await readFile(join(root,figures.path!))).toEqual(supplement);
 expect(await readFile(join(root,p.pdfPath!))).toEqual(original);
 expect(methods).toMatchObject({kind:'pdf',url:'https://publisher.example/attachments/s2.pdf',error:'서버 응답 403'});
 expect(methods.path).toBeUndefined();
 expect([video,data].map((item)=>item.kind)).toEqual(['link','link']);
 expect(fetch.mock.calls.map(([url])=>url)).toEqual([p.pdfUrl,p.url,figures.url,methods.url]);
 await plugin.refreshSupplementaryMaterials(p,signal,undefined,true);
 expect(fetch.mock.calls.slice(4).map(([url])=>url)).toEqual([p.url,methods.url]);
 expect(JSON.parse(await readFile(join(root,'data.json'),'utf8')).papers[0].supplementaryMaterials).toHaveLength(4);
});
it('keeps a saved original and discovered links if supplement download is canceled', async () => {
 const p=paper('supplement-cancel'), controller=new AbortController();
 p.doi=null;p.url='https://example.org/article';p.pdfUrl='https://example.org/article.pdf';plugin.state.papers=[p];
 const original=Buffer.from('%PDF-1.7\noriginal');
 vi.spyOn(plugin,'inspectPdf').mockResolvedValue({status:'matched',method:'title',hash:'fixture',detectedDois:[],reason:'fixture'});
 vi.spyOn(network,'http').mockImplementation(async (url) => {
  const response=(bytes:Buffer)=>({status:200,bytes,headers:{}});
  if(url===p.pdfUrl)return response(original);
  if(url===p.url)return response(Buffer.from('<article><a href="/supplement.pdf">Supplementary information</a></article>'));
  controller.abort();
  throw controller.signal.reason;
 });
 await expect(plugin.download(p,controller.signal)).rejects.toMatchObject({name:'AbortError'});
 expect(await readFile(join(root,p.pdfPath!))).toEqual(original);
 expect(p.supplementaryCheck).toBeUndefined();
 expect(p.supplementaryMaterials?.[0]).toMatchObject({url:'https://example.org/supplement.pdf'});
});
it('repairs existing imported chat formatting and preserves the raw and prior displayed records',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('repair'),'',false,signal);const raw='- parent\n    \n    \n    - child';
 await plugin.importMoonlight({paperId:p.id,title:p.title,doi:'',url:'',keywords:'',conversation:raw,conversationTitle:'Format',conversationKey:'format',conversationTurns:[{role:'assistant',text:raw}]},signal);
 const chat=plugin.state.chats![0],rawBefore=await readFile(join(root,chat.rawPath!)),displayBefore=await readFile(join(root,chat.path!),'utf8');await plugin.repairImportedChats();expect(chat.turns[0].text).toContain('- parent\n\n    - child');expect(await readFile(join(root,chat.rawPath!))).toEqual(rawBefore);expect((await readdir(dirname(join(root,chat.path!)))).some(x=>x.includes('양식 복구 전 보존'))).toBe(false);
 const recovery=join(root,'.obsidian/plugins/paper-loom/recovery'),entries=await readdir(recovery);expect(entries).toHaveLength(2);const records=await Promise.all(entries.map(async x=>JSON.parse(await readFile(join(recovery,x),'utf8'))));expect(records.some(x=>x.path===chat.path&&x.content===displayBefore)).toBe(true);
});

it('automatically refreshes the managed canvas and preserves user-edited maps',async()=>{
 const signal=new AbortController().signal;await plugin.add(paper('map-a'),'',false,signal);await plugin.add(paper('map-b'),'',false,signal);const first=plugin.state.autoMapPath!;expect(JSON.parse(await readFile(join(root,first),'utf8')).nodes).toHaveLength(2);
 await plugin.add(paper('map-c'),'',false,signal);expect(plugin.state.autoMapPath).toBe(first);expect(JSON.parse(await readFile(join(root,first),'utf8')).nodes).toHaveLength(3);
 const edited='{ "user":"kept" }';await writeFile(join(root,first),edited);await plugin.add(paper('map-d'),'',false,signal);expect(plugin.state.autoMapPath).not.toBe(first);expect(await readFile(join(root,first),'utf8')).toBe(edited);expect(JSON.parse(await readFile(join(root,plugin.state.autoMapPath!),'utf8')).nodes).toHaveLength(4);
});

it('retries a newly found PDF link for a duplicate paper without duplicating the paper',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('retry'),'',false,signal);const download=vi.spyOn(plugin,'download').mockResolvedValue();await plugin.add({...p,pdfUrl:'https://example.org/new.pdf'},'',true,signal);expect(download).toHaveBeenCalledOnce();expect(p.pdfUrl).toBe('https://example.org/new.pdf');expect(plugin.state.papers).toHaveLength(1);
});
it('repairs imported section whitespace into a new note while keeping the previous note unchanged',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('section-repair'),'',false,signal);const original='사용자 메모 포함 이전 정리';p.moonlightSections={Summary:'- item\n    \n    \n    - nested'};p.summary=p.moonlightSections.Summary;p.moonlightSectionsPath='old-section.md';await writeFile(join(root,p.moonlightSectionsPath),original);
 await plugin.repairImportedSections();expect(p.moonlightSections.Summary).toBe('- item\n\n    - nested');expect(p.summary).toBe(p.moonlightSections.Summary);expect(p.moonlightSectionsPath).not.toBe('old-section.md');expect(await readFile(join(root,'old-section.md'),'utf8')).toBe(original);expect(await readFile(join(root,p.moonlightSectionsPath!),'utf8')).toContain('- item\n\n    - nested');
});
it('lets the user select all or a count above 30 without silently clipping',async()=>{
 const {selectedCount}=await import('../main');const rows=Array.from({length:106},(_,i)=>i);
 expect(selectedCount(rows,0)).toHaveLength(106);expect(selectedCount(rows,80)).toHaveLength(80);expect(selectedCount(rows,200)).toHaveLength(106);
 for(const invalid of [-1,NaN,1.5,Infinity])expect(()=>selectedCount(rows,invalid)).toThrow();
});
it('passes user PDF index limits to the indexer and defaults to the whole PDF',async()=>{
 const p=paper('index-limits');await mkdir(join(root,'pdfs'));await writeFile(join(root,'pdfs/paper.pdf'),'%PDF-1.7 sample');p.pdfPath='pdfs/paper.pdf';plugin.state.papers=[p];
 vi.mocked(indexPdf).mockResolvedValue({hash:'hash',totalPages:401,pages:[{page:1,text:'Actual extracted text'}],truncated:false});
 await plugin.buildIndex(p,new AbortController().signal);expect(vi.mocked(indexPdf).mock.calls.at(-1)?.slice(-2)).toEqual([0,0]);
 plugin.state.config.indexPages=401;plugin.state.config.indexCharacters=4000000;await plugin.buildIndex(p,new AbortController().signal);expect(vi.mocked(indexPdf).mock.calls.at(-1)?.slice(-2)).toEqual([401,4000000]);
});
it('reuses evidence-identical comparisons and invalidates the cache when source or model changes',async()=>{
 const a=paper('cache-a'),b=paper('cache-b');plugin.state.papers=[a,b];const signal=new AbortController().signal;
 askMock.mockResolvedValue(JSON.stringify({kind:'supports',reason:'같은 근거의 비교 후보',quoteA:'Spatial memory circuits',quoteB:'Spatial memory circuits'}));
 await plugin.compare(a,b,signal);await plugin.compare(a,b,signal);expect(askMock).toHaveBeenCalledTimes(1);expect(plugin.status).toContain('AI 사용 없음');
 a.abstract+=' changed';await plugin.compare(a,b,signal);expect(askMock).toHaveBeenCalledTimes(2);
 plugin.state.config.model='other-model';await plugin.compare(a,b,signal);expect(askMock).toHaveBeenCalledTimes(3);
});
it('validates manually pasted comparison evidence without an AI call and rejects invented quotes',async()=>{
 const a=paper('manual-a'),b=paper('manual-b');plugin.state.papers=[a,b];const signal=new AbortController().signal;
 await plugin.applyComparison(a,b,JSON.stringify({kind:'supports',reason:'제공된 자료의 같은 주장 후보',quoteA:'Spatial memory circuits',quoteB:'Spatial memory circuits'}),signal);
 expect(askMock).not.toHaveBeenCalled();expect(plugin.state.relations).toHaveLength(1);
 await expect(plugin.applyComparison(a,b,JSON.stringify({kind:'contradicts',reason:'없는 인용문',quoteA:'made up source',quoteB:'Spatial memory circuits'}),signal)).rejects.toThrow();expect(plugin.state.relations).toHaveLength(1);
});
it('moves related notes, PDFs, summaries and raw chats into one paper folder and remains idempotent',async()=>{
 const p=paper('move');p.notePath='Paper Loom/Papers/paper.md';p.pdfPath='Paper Loom/PDFs/paper.pdf';p.summaryPath='Paper Loom/Analysis/summary.md';p.conversationFolder='Paper Loom/Papers/paper/대화';p.conversationPaths=['Paper Loom/Papers/paper/대화/chat.md'];p.conversationTitles={[p.conversationPaths[0]]:'Chat'};
 plugin.state.papers=[p];plugin.state.chats=[{id:'chat',paperId:p.id,title:'Chat',turns:[],path:p.conversationPaths[0],rawPath:p.conversationPaths[0].replace('.md','.txt')}];
 const originals=new Map<string,Buffer>();for(const [path,body] of [[p.notePath,'User note'],[p.pdfPath,'%PDF-original bytes'],[p.summaryPath,`# Summary\n\n논문: [[${p.notePath}]]\n\nSummary`],[p.conversationPaths[0],'Chat content'],[plugin.state.chats[0].rawPath!,'Raw\n  untouched chat']]){await mkdir(dirname(join(root,path)),{recursive:true});await writeFile(join(root,path),body);originals.set(basename(path),Buffer.from(body));}
 await plugin.organizeStorage();expect(p.notePath).toContain('/논문/');expect(p.pdfPath).toContain('/원문/');expect(p.summaryPath).toContain('/요약/');expect(p.conversationPaths[0]).toContain('/대화/');expect(plugin.state.chats[0].rawPath).toContain('/논문/');
 for(const path of [p.notePath!,p.pdfPath!,p.summaryPath!,p.conversationPaths[0],plugin.state.chats[0].rawPath!])expect(await readFile(join(root,path))).toEqual(originals.get(basename(path)));
 const first=JSON.stringify(plugin.state);await plugin.organizeStorage();expect(JSON.stringify(plugin.state)).toBe(first);expect(plugin.state.storageVersion).toBe(2);
});

it('resumes a rename interrupted after moving the file and preserves raw chat bytes',async()=>{
 const p=paper('resume');p.notePath='Paper Loom/Papers/resume.md';plugin.state.papers=[p];
 const raw='Paper Loom/Conversations/original.txt';plugin.state.chats=[{id:'raw',paperId:p.id,title:'raw',turns:[],path:raw,rawPath:raw}];
 for(const [path,body] of [[p.notePath,'Original note'],[raw,'Raw preserved bytes']]){await mkdir(dirname(join(root,path)),{recursive:true});await writeFile(join(root,path),body);}
 const original=plugin.app.fileManager.renameFile.bind(plugin.app.fileManager);let interrupted=false;
 plugin.app.fileManager.renameFile=async(file,target)=>{await original(file,target);if(!interrupted){interrupted=true;throw new Error('simulated interruption');}};
 await expect(plugin.organizeStorage()).rejects.toThrow('simulated interruption');expect(plugin.state.storageVersion).not.toBe(2);
 plugin.state=JSON.parse(await readFile(join(root,'data.json'),'utf8'));plugin.app.fileManager.renameFile=original;
 await plugin.organizeStorage();const moved=plugin.state.chats![0].rawPath!;expect(moved).toContain('/대화/');expect(await readFile(join(root,moved),'utf8')).toBe('Raw preserved bytes');expect(plugin.state.storageVersion).toBe(2);
});

it.skipIf(!process.env.PAPER_LOOM_REAL_VAULT)('migrates a copy of the real collection with every PDF and raw transcript unchanged',async()=>{
 const source=process.env.PAPER_LOOM_REAL_VAULT!;
 await cp(join(source,'Paper Loom'),join(root,'Paper Loom'),{recursive:true});
 plugin.state=JSON.parse(await readFile(join(source,'.obsidian/plugins/paper-loom/data.json'),'utf8'));
 if(plugin.state.config.sync)plugin.state.config.sync.enabled=false;
 const digest=async()=>{const hashes=[] as string[];for(const file of plugin.app.vault.getFiles())if(['pdf','txt'].includes(file.extension))hashes.push(createHash('sha256').update(await readFile(join(root,file.path))).digest('hex'));return hashes.sort();};
 const before=await digest(),start=Date.now();await plugin.organizeStorage();expect(await digest()).toEqual(before);
 for(const paper of plugin.state.papers){expect(paper.folder).toContain('/논문/');for(const path of [paper.notePath,paper.pdfPath,paper.summaryPath,paper.moonlightSectionsPath,...(paper.conversationPaths||[]),...(paper.analysisPaths||[])].filter(Boolean))expect(existsSync(join(root,path!)),path!).toBe(true);}
 const journal=await readFile(join(root,plugin.state.storageJournalPath!),'utf8');await plugin.organizeStorage();expect(await readFile(join(root,plugin.state.storageJournalPath!),'utf8')).toBe(journal);
 const map=JSON.parse(await readFile(join(root,plugin.state.autoMapPath!),'utf8'));expect(map.nodes.length).toBe(plugin.state.papers.length);
 for(let i=0;i<map.nodes.length;i++)for(let j=i+1;j<map.nodes.length;j++){const a=map.nodes[i],b=map.nodes[j];expect(Math.abs(a.x-b.x)>=659||Math.abs(a.y-b.y)>=559).toBe(true);}
 await writeFile(join(process.env.PAPER_LOOM_REAL_REPORT_DIR||root,'storage-real.json'),JSON.stringify({realPapers:plugin.state.papers.length,preservedPdfAndRaw:before.length,moves:JSON.parse(journal).moves.length,milliseconds:Date.now()-start}));
},300000);
it('shows the workspace before initial maintenance finishes and supports cancellation',async()=>{
 const browserWindow=new EventTarget();vi.stubGlobal('window',browserWindow);
 const quota=vi.spyOn(plugin,'refreshCodexQuota');
 const order:string[]=[];Object.assign(plugin,{loadData:async()=>null,registerEvent:()=>{},registerView:()=>order.push('view'),addRibbonIcon:()=>order.push('ribbon'),addCommand:()=>{},addSettingTab:()=>{},initializeStorage:async(signal:AbortSignal)=>{order.push('maintenance');await new Promise<void>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('cancel','AbortError')),{once:true}));}});
 (plugin.app.vault as any).on=()=>({});await plugin.onload();expect(order).toEqual(['view','view','ribbon','maintenance']);expect(plugin.controller).not.toBeNull();
 expect(quota).toHaveBeenCalledOnce();browserWindow.dispatchEvent(new Event('focus'));expect(quota).toHaveBeenCalledTimes(2);
 plugin.controller!.abort();await Promise.resolve();await Promise.resolve();expect(plugin.status).toContain('취소');
});
it('stops a cancelled migration between moves and resumes from its journal',async()=>{
 const p=paper('cancel-migration');p.notePath='Paper Loom/Papers/cancel.md';p.pdfPath='Paper Loom/PDFs/cancel.pdf';plugin.state.papers=[p];for(const path of [p.notePath,p.pdfPath]){await mkdir(dirname(join(root,path)),{recursive:true});await writeFile(join(root,path),'original');}
 const original=plugin.app.fileManager.renameFile.bind(plugin.app.fileManager),controller=new AbortController();plugin.app.fileManager.renameFile=async(file,target)=>{await original(file,target);controller.abort();};
 await expect(plugin.organizeStorage(controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(plugin.state.storageVersion).not.toBe(2);expect(existsSync(join(root,p.notePath))).toBe(true);expect(existsSync(join(root,p.pdfPath!))).toBe(true);
 plugin.app.fileManager.renameFile=original;await plugin.organizeStorage(new AbortController().signal);expect(plugin.state.storageVersion).toBe(2);expect(await readFile(join(root,p.pdfPath!),'utf8')).toBe('original');
});

it('does not send related sources or run external searches for paper-only requests',async()=>{
 const current=paper('current'),other=paper('other');
 other.title='Unrelated vHPC context';other.pdfPath='other.pdf';other.pdfIndex={pages:[{page:1,text:'vHPC forbidden context'}],totalPages:1,truncated:false} as any;
 await writeFile(join(root,other.pdfPath),'%PDF-1.7 fixture');
 plugin.state.papers=[current,other];
 const question='이 논문만 보고 vHPC 실험 결과를 요약해줘';
 const signal=new AbortController().signal;
 expect(await plugin.questionResearch(current,'논문 질문',question,signal,plugin.beginAnswerTiming(),10,'vHPC',undefined,true)).toBeUndefined();
 expect(askMock).not.toHaveBeenCalled();
 askMock.mockResolvedValue('현재 논문의 실험 결과');
 const result=await plugin.answer(current,'논문 질문',question,signal);
 expect(askMock.mock.calls[0][1]).not.toContain('forbidden context');
 expect(result.turns[1].text).not.toContain('자동으로 함께 참고한 논문');
});

it('sends relevant indexed evidence and records the actually supplied paper while skipping unrelated papers',async()=>{
 const current=paper('current'),related=paper('related'),unrelated=paper('unrelated');current.abstract=null;current.pdfPath='current.pdf';current.pdfIndex={pages:[{page:1,text:'Current paper source text'}],totalPages:1,truncated:false} as any;await writeFile(join(root,current.pdfPath),'%PDF-1.7 current fixture');related.title='Circuit test';related.abstract=null;related.pdfIndex={pages:[{page:3,text:'vHPC inactivation impairs navigation.'}],totalPages:3,truncated:false} as any;unrelated.title='Visual test';unrelated.abstract='visual cortex';
 related.pdfPath='related.pdf';await writeFile(join(root,related.pdfPath),'%PDF-1.7 fixture');plugin.state.papers=[current,related,unrelated];askMock.mockResolvedValue('근거 기반 답변');
 const chat=await plugin.answer(current,'논문 질문','vHPC inactivation',new AbortController().signal);
 expect(askMock.mock.calls[0][1]).toContain('vHPC inactivation impairs navigation.');expect(askMock.mock.calls[0][1]).not.toContain('Visual test');expect(chat.turns[1].text).toBe('근거 기반 답변');
 expect(chat.turns[1].sourceReport).toContain('Circuit test');
 const follow=await plugin.answer(current,'논문 질문','방금 참고한 논문 목록 보여줘',new AbortController().signal,chat.id);
 expect(follow.turns.at(-1)?.text).toContain('Circuit test');
});

it('keeps a relevant paper lacking the original out of the AI input and recommends obtaining its PDF',async()=>{
 const current=paper('current'),missing=paper('missing');missing.title='Relevant unavailable vHPC study';missing.abstract='vHPC finding: should not be transmitted as full-text evidence';plugin.state.papers=[current,missing];askMock.mockResolvedValue('현재 자료에 한정한 답변');
 const chat=await plugin.answer(current,'논문 질문','vHPC',new AbortController().signal);
 expect(askMock.mock.calls[0][1]).not.toContain(missing.abstract);expect(chat.turns[1].text).not.toContain('추가 확보 추천');
 expect(chat.turns[1].sourceReport).toContain(missing.title);
 expect(chat.turns[1].sourceReport).toContain('답변 근거에 포함하지 않음');
});

it('fills a verified published abstract with provenance, retains edited notes, and skips repeat lookup',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('abstract-fill'),'',false,signal);p.abstract=null;
 const edited=(await readFile(join(root,p.notePath!),'utf8'))+'\nUser notes must survive';await writeFile(join(root,p.notePath!),edited);
 vi.mocked(findPublishedAbstract).mockResolvedValueOnce({paper:{...p,doi:'10.1234/abstract-fill',abstract:'A source abstract with verified identity',source:'Europe PMC'},sourceUrl:'https://doi.org/10.1234/abstract-fill',matchedBy:'doi'});
 expect(await plugin.fillPublishedAbstract(p,signal)).toBe(true);
 expect(p.abstractSource).toMatchObject({provider:'Europe PMC',url:'https://doi.org/10.1234/abstract-fill',matchedBy:'doi'});
 const artifact=await readFile(join(root,p.abstractSource!.path),'utf8');
 expect(artifact).toContain('A source abstract with verified identity');
 expect(artifact).toContain('[Europe PMC](<https://doi.org/10.1234/abstract-fill>)');
 expect(artifact).toContain('논문 일치 확인: doi');
 expect(await readFile(join(root,p.notePath!),'utf8')).toBe(edited);
 const calls=vi.mocked(findPublishedAbstract).mock.calls.length;expect(await plugin.fillPublishedAbstract(p,signal)).toBe(false);expect(vi.mocked(findPublishedAbstract).mock.calls.length).toBe(calls);
});
it('leaves unavailable or cancelled abstract lookup out of saved metadata',async()=>{
 const p=await plugin.add(paper('no-abstract'),'',false,new AbortController().signal);p.abstract=null;const before=JSON.stringify(p);
 expect(await plugin.fillPublishedAbstract(p,new AbortController().signal)).toBe(false);expect(JSON.stringify(p)).toBe(before);
 vi.mocked(findPublishedAbstract).mockResolvedValueOnce({paper:{...p,abstract:'  '},sourceUrl:p.url,matchedBy:'doi'});
 expect(await plugin.fillPublishedAbstract(p,new AbortController().signal)).toBe(false);expect(JSON.stringify(p)).toBe(before);
 const c=new AbortController();vi.mocked(findPublishedAbstract).mockImplementationOnce(async()=>{c.abort();return null;});await expect(plugin.fillPublishedAbstract(p,c.signal)).rejects.toMatchObject({name:'AbortError'});expect(JSON.stringify(p)).toBe(before);
});

it('refuses paper analysis with neither an original nor a public abstract before contacting AI',async()=>{
 const p={...paper('no-evidence'),abstract:null,pdfPath:undefined};await expect(plugin.ai('Explain this paper',new AbortController().signal,p)).rejects.toThrow('원문과 공개 초록');expect(askMock).not.toHaveBeenCalled();
});

it('keeps abstract provenance linked when its managed note moves',()=>{
 const p=paper('abstract-move');p.abstractSource={url:'https://example.org/published',provider:'fixture',matchedBy:'doi',at:'2026-10-01',path:'old.md'};p.analysisPaths=['old.md'];plugin.state.papers=[p];plugin.replaceStoredPath('old.md','new.md');expect(p.abstractSource.path).toBe('new.md');expect(p.analysisPaths).toEqual(['new.md']);
});

it('stops a batch before the next AI attempt, keeps completed records, and permits a new job',async()=>{
 const signal=new AbortController().signal,a=await plugin.add(paper('budget-a'),'',false,signal),b=await plugin.add(paper('budget-b'),'',false,signal);plugin.state.config.aiRequestsPerJob=1;askMock.mockResolvedValue('Stored answer');
 await plugin.job(async signal=>{await plugin.answer(a,'논문 질문','first',signal);await plugin.answer(b,'논문 질문','second',signal);});
 expect(askMock).toHaveBeenCalledTimes(1);expect(plugin.state.chats).toHaveLength(1);expect(plugin.status).toContain('한도 1회');expect(plugin.controller).toBeNull();
 await plugin.job(async signal=>{await plugin.answer(b,'논문 질문','next job',signal);});expect(askMock).toHaveBeenCalledTimes(2);expect(plugin.state.chats).toHaveLength(2);
});
it('does not leave the workspace busy after an invalid AI attempt budget',async()=>{
 plugin.state.config.aiRequestsPerJob=-1;let executed=false;await plugin.job(async()=>{executed=true;});expect(executed).toBe(false);expect(plugin.controller).toBeNull();expect(plugin.status).toContain('0 이상의 정수');
});
it('preserves a user-confirmed relation while saving a reviewable fresh comparison and an unknown result',async()=>{
 const signal=new AbortController().signal,a=await plugin.add(paper('confirmed-a'),'',false,signal),b=await plugin.add(paper('confirmed-b'),'',false,signal);
 const confirmed={from:a.id,to:b.id,kind:'supports' as const,status:'user-confirmed' as const,reason:'사용자가 직접 확인한 내용'};plugin.state.relations=[confirmed];
 await plugin.applyComparison(a,b,JSON.stringify({kind:'supports',reason:'새 AI 후보',quoteA:'Spatial memory circuits',quoteB:'Spatial memory circuits'}),signal);
 expect(plugin.state.relations).toEqual([confirmed]);expect(plugin.status).toContain('사용자 확인 관계를 유지');
 const first=plugin.state.comparisonCache![plugin.comparisonPacket(a,b).key].resultPath!;expect(await readFile(join(root,first),'utf8')).toContain('새 AI 후보');expect(a.analysisPaths).toContain(first);
 const packet=plugin.comparisonPacket(a,b);packet.key+='unknown';await plugin.applyComparison(a,b,JSON.stringify({kind:'unknown',reason:'비교 조건이 달라 현재 자료로 판단 불가',quoteA:'',quoteB:''}),signal,packet);
 const unknown=plugin.state.comparisonCache![packet.key];expect(unknown.relation).toBeNull();expect(await readFile(join(root,unknown.resultPath!),'utf8')).toContain('비교 조건이 달라 현재 자료로 판단 불가');expect(plugin.state.relations).toEqual([confirmed]);
 plugin.replaceStoredPath(first,'renamed-comparison.md');expect(plugin.state.comparisonCache![plugin.comparisonPacket(a,b).key].resultPath).toBe('renamed-comparison.md');
});
it('uses no new AI attempt for cached comparisons and preserves completed work when the quota blocks the next comparison',async()=>{
 const signal=new AbortController().signal,a=await plugin.add(paper('quota-a'),'',false,signal),b=await plugin.add(paper('quota-b'),'',false,signal),c=await plugin.add(paper('quota-c'),'',false,signal);plugin.state.config.aiRequestsPerJob=1;
 askMock.mockResolvedValue(JSON.stringify({kind:'supports',reason:'검증한 자료 후보',quoteA:'Spatial memory circuits',quoteB:'Spatial memory circuits'}));
 await plugin.job(async signal=>{await plugin.compare(a,b,signal);await plugin.compare(a,b,signal);await plugin.compare(a,c,signal);});
 expect(askMock).toHaveBeenCalledTimes(1);expect(plugin.status).toContain('한도 1회');const cache=plugin.state.comparisonCache![plugin.comparisonPacket(a,b).key];expect(existsSync(join(root,cache.resultPath!))).toBe(true);expect(plugin.state.relations.some(r=>r.from===a.id&&r.to===b.id&&r.kind==='supports')).toBe(true);
 await expect(plugin.applyComparison(a,c,JSON.stringify({kind:'contradicts',reason:'중단',quoteA:'Spatial memory circuits',quoteB:'Spatial memory circuits'}),AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});expect(plugin.state.comparisonCache![plugin.comparisonPacket(a,c).key]).toBeUndefined();
});


it('blocks cached original evidence after the linked PDF disappears, before sending or saving an AI comparison',async()=>{
 const current=paper('deleted-original'),other=paper('other');current.pdfPath='deleted.pdf';current.pdfIndex={pages:[{page:1,text:'CACHED_ORIGINAL_NOT_AVAILABLE'}],totalPages:1,truncated:false} as any;plugin.state.papers=[current,other];
 for(const provider of ['codex','compatible','openai','anthropic'] as const){plugin.state.config.provider=provider;await expect(plugin.ai('질문',new AbortController().signal,current)).rejects.toThrow('연결된 원문 PDF');}
 expect(askMock).not.toHaveBeenCalled();expect(()=>plugin.comparisonPacket(current,other)).toThrow('원문 PDF');expect(()=>plugin.externalAiContext(current,'Spatial memory')).toThrow('원문 PDF');
 await expect(plugin.applyComparison(current,other,'{}',new AbortController().signal,{prompt:'old packet',sources:{a:{text:'cache',scope:'old',pages:[]},b:{text:'cache',scope:'old',pages:[]}},key:'stale',characters:10})).rejects.toThrow('원문 PDF');expect(plugin.state.comparisonCache).toBeUndefined();
 await writeFile(join(root,current.pdfPath),'%PDF-1.7 restored fixture');plugin.state.config.provider='codex';askMock.mockResolvedValue('복구 후 답변');await plugin.ai('질문',new AbortController().signal,current);expect(askMock).toHaveBeenCalledTimes(1);
});

it('excludes a missing related PDF cached index from external AI context without deleting stored evidence',async()=>{
 const current=paper('current-live'),missing=paper('missing-live');missing.pdfPath='gone.pdf';missing.pdfIndex={pages:[{page:1,text:'Spatial memory CACHED_MISSING_ORIGINAL'}],totalPages:1,truncated:false} as any;plugin.state.papers=[current,missing];
 const context=plugin.externalAiContext(current,'Spatial memory');expect(context).not.toContain('CACHED_MISSING_ORIGINAL');expect(context).toContain('추가 확보 추천');expect(context).toContain(missing.title);expect(missing.pdfIndex!.pages[0].text).toContain('CACHED_MISSING_ORIGINAL');
});

it('publishes the connected PDF and searchable index while automatic AI analysis is still pending',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('pending-display'),'memory',false,signal);
 const bytes=Buffer.from('%PDF-1.4\nPending analysis fixture'),array=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
 vi.mocked(indexPdf).mockResolvedValue({hash:createHash('sha256').update(bytes).digest('hex'),pages:[{page:1,text:'DOI: 10.1234/pending-display. Hippocampal spatial memory research pending-display.'}],totalPages:1,truncated:false});
 const visible:{pdfPath?:string;indexed:boolean;status:string}[]=[];
 vi.spyOn(plugin,'refresh').mockImplementation(()=>{visible.push({pdfPath:p.pdfPath,indexed:!!p.pdfIndex,status:plugin.status});});
 let finish!:(text:string)=>void;askMock.mockImplementation(()=>new Promise<string>(resolve=>{finish=resolve;}));
 const work=plugin.job(async signal=>{await plugin.attachPdf(p,array,signal);await plugin.analyzeUploadedPdf(p,signal);});
 await vi.waitFor(()=>expect(askMock).toHaveBeenCalledTimes(1),{timeout:1000});
 expect(plugin.controller).not.toBeNull();expect(visible.some(v=>v.pdfPath&&v.status.startsWith('PDF 연결 완료'))).toBe(true);
 expect(visible.some(v=>v.pdfPath&&v.indexed&&v.status.includes('색인 저장'))).toBe(true);
 const saved=JSON.parse(await readFile(join(root,'data.json'),'utf8'));expect(saved.papers[0].pdfPath).toBe(p.pdfPath);expect(saved.papers[0].pdfIndex.pages).toHaveLength(1);expect(p.summary).toBeUndefined();
 finish(JSON.stringify({threeLines:'질문\n방법\n결과',summary:'저장된 상세 요약',terms:[]}));await work;
 expect(plugin.controller).toBeNull();expect(p.summary).toBe('저장된 상세 요약');
});

it('persists USD reservations before generation and retains them after a failed request',async()=>{
 plugin.state.config.aiCostPerJobUsd=0.003;plugin.state.config.outputTokens=1000;plugin.state.config.aiPrices={'["openai","fixture-model",""]':{inputUsdPerMillion:1,outputUsdPerMillion:2,inputMarginPercent:0}};
 let generated=0;askMock.mockImplementation(async config=>{await config.reserveCost(1000);const saved=JSON.parse(await readFile(join(root,'data.json'),'utf8'));expect(saved.lastAiCost.reservedUsd).toBe(0.003);generated++;throw new Error('transport failed after sending');});
 await plugin.job(async signal=>{try{await plugin.ai('first',signal);}catch(e){expect((e as Error).message).toContain('transport failed');}await plugin.ai('second',signal);});
 expect(generated).toBe(1);expect(plugin.state.lastAiCost?.requests).toBe(1);expect(plugin.status).toContain('비용 한도');expect(plugin.controller).toBeNull();
 askMock.mockImplementation(async config=>{await config.reserveCost(1000);return 'new job';});await plugin.job(async signal=>{expect(await plugin.ai('next job',signal)).toBe('new job');});expect(plugin.state.lastAiCost?.reservedUsd).toBe(0.003);
});
it('does not reuse another model price and leaves unlimited existing settings and Codex requests intact',async()=>{
 plugin.state.config.aiCostPerJobUsd=1;plugin.state.config.aiPrices={'["openai","other-model",""]':{inputUsdPerMillion:1,outputUsdPerMillion:1}};
 await expect(plugin.ai('question',new AbortController().signal)).rejects.toThrow('단가');expect(askMock).not.toHaveBeenCalled();
 plugin.state.config.provider='codex';askMock.mockResolvedValue('login answer');expect(await plugin.ai('question',new AbortController().signal)).toBe('login answer');expect(askMock.mock.calls[0][0].reserveCost).toBeUndefined();
 plugin.state.config.provider='openai';plugin.state.config.aiCostPerJobUsd=0;expect(await plugin.ai('question',new AbortController().signal)).toBe('login answer');expect(askMock.mock.calls[1][0].reserveCost).toBeUndefined();
});

it('reserves the output limit captured by the request even if settings change during counting',async()=>{
 plugin.state.config.aiCostPerJobUsd=1;plugin.state.config.outputTokens=1000;plugin.state.config.aiPrices={'["openai","fixture-model",""]':{inputUsdPerMillion:1,outputUsdPerMillion:2,inputMarginPercent:0}};
 askMock.mockImplementation(async config=>{plugin.state.config.outputTokens=1;plugin.state.config.model='changed-during-count';await config.reserveCost(1000);return 'answer';});
 await plugin.job(async signal=>{await plugin.ai('question',signal);});expect(plugin.state.lastAiCost?.reservedUsd).toBe(0.003);expect(plugin.state.lastAiCost?.model).toBe('fixture-model');
});


it('excludes a disappeared PDF from original search and PDF-only results while preserving discovery and record identity',async()=>{
 const p=paper('original-search');p.pdfPath='missing-search.pdf';p.pdfIndex={pages:[{page:1,text:'UNIQUE_CACHED_BODY'}],totalPages:1,truncated:false} as any;p.summary='Saved summary discovery';plugin.state.papers=[p];
 const before=JSON.stringify(p);expect(plugin.searchAvailableLibrary('UNIQUE_CACHED_BODY')).toHaveLength(0);expect(plugin.searchAvailableLibrary('',true)).toHaveLength(0);
 const hits=plugin.searchAvailableLibrary('Saved summary');expect(hits).toHaveLength(1);expect(hits[0].paper).toBe(p);expect(hits[0].excerpts.every(x=>!x.page)).toBe(true);expect(plugin.analysisScope(p)).toContain('원문 미확보');expect(JSON.stringify(p)).toBe(before);
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 fixture');expect(plugin.searchAvailableLibrary('UNIQUE_CACHED_BODY',true)[0].paper).toBe(p);expect(plugin.hasOriginal(p)).toBe(true);
});
it('blocks extracted-text analysis and automatic analysis when the original disappeared before generation',async()=>{
 const p=paper('extracted-deleted');p.pdfPath='deleted-extracted.pdf';p.pdfIndex={pages:[{page:1,text:'STALE_TEXT'}],totalPages:1,truncated:false} as any;
 await expect(plugin.aiExtracted(p,'STALE_TEXT',new AbortController().signal)).rejects.toThrow('원문 PDF');await expect(plugin.analyzeUploadedPdf(p,new AbortController().signal)).rejects.toThrow('원문 PDF');expect(askMock).not.toHaveBeenCalled();
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 restored');askMock.mockResolvedValue('Translation');expect(await plugin.aiExtracted(p,'verified text',new AbortController().signal)).toBe('Translation');expect(askMock).toHaveBeenCalledTimes(1);
});

it('restores generated quiz disclosures once while preserving source turns, edited notes, and angle-bracket links',async()=>{
 const p=paper('quiz-disclosure');p.notePath='paper.md';plugin.state.papers=[p];
 const chat={id:'quiz',paperId:p.id,title:'Quiz',path:'quiz.md',turns:[{role:'assistant' as const,at:'2026-10-01',text:'Question\n\n<details><summary>정답과 근거</summary>\n\n정답 ② [원문](<https://example.org/paper>)\n\n</details>'}]};
 const edited={...chat,id:'edited-quiz',path:'edited-quiz.md'};plugin.state.chats=[chat,edited];const raw=JSON.stringify(plugin.state.chats);const current=chatMarkdown(chat,p),prior=chatMarkdown(chat,p,'plain');
 await writeFile(join(root,'quiz.md'),prior);await writeFile(join(root,'edited-quiz.md'),prior+'\n사용자 메모');await plugin.repairManagedLinks(new AbortController().signal);
 expect(await readFile(join(root,'quiz.md'),'utf8')).toBe(current);expect(await readFile(join(root,'edited-quiz.md'),'utf8')).toBe(prior+'\n사용자 메모');expect(JSON.stringify(plugin.state.chats)).toBe(raw);
 const names=await readdir(root);expect(names.filter(n=>n.includes('링크 복구 전 보존'))).toHaveLength(1);await plugin.repairManagedLinks(new AbortController().signal);expect(await readdir(root)).toEqual(names);
});

it('retains selected figure bytes and original page identity with the chat and sends the page caption',async()=>{
 const p=paper('figure-source');p.pdfPath='figure.pdf';p.pdfIndex={pages:[{page:5,text:'Soleus reduction did not reach significance, P = 0.10.'}],totalPages:11,truncated:false} as any;plugin.state.papers=[p];await writeFile(join(root,p.pdfPath),'%PDF-1.7 unchanged original');askMock.mockResolvedValue('P = 0.10: not statistically significant.');
 const image=Buffer.from('selected image fixture'),selection={page:5,rects:[{x:.1,y:.1,width:.8,height:.7}]};
 const chat=await plugin.answer(p,'그림 설명','Explain this figure',new AbortController().signal,undefined,image,selection);const source=chat.turns[0].source!;
 expect(source.page).toBe(5);expect(source.rects).toEqual(selection.rects);expect(source.pdfHash).toBe(createHash('sha256').update('%PDF-1.7 unchanged original').digest('hex'));expect(await readFile(join(root,source.imagePath))).toEqual(image);
 expect(askMock.mock.calls[0][1]).toContain('Soleus reduction did not reach significance');expect(askMock.mock.calls[0][4]).toEqual(image);
 const note=await readFile(join(root,chat.path!),'utf8');expect(note).toContain('[[figure.pdf#page=5|PDF p.5]]');expect(note).toContain(`![[${source.imagePath}]]`);expect(await readFile(join(root,p.pdfPath),'utf8')).toBe('%PDF-1.7 unchanged original');
});
it('applies the result-and-interpretation guide and saved style to ordinary paper follow-ups',async()=>{
 const p=paper('answer-style'),signal=new AbortController().signal;
 plugin.state.papers=[p];
 plugin.state.chats=[{id:'ongoing',paperId:p.id,title:'상관 분석',turns:[{role:'user',text:'이 비교는 어떻게 계산해?',at:'test'}]}];
 askMock.mockResolvedValue('두 조건에서 기록된 값을 비교한 결과입니다.');
 await plugin.answer(p,'논문 질문','그 결과가 의미하는 게 뭐야?',signal,'ongoing');
 expect(askMock.mock.calls[0][1]).toContain('분석법 이름이나 “얼마나 유지되는지 평가했다”는 목적 설명은 관찰 결과와 별개입니다.');
 expect(askMock.mock.calls[0][1]).toContain('논문을 처음 읽는 연구 동료에게 설명하듯');
 plugin.state.config.paperAnswerStyle='결과와 의미를 한 문단으로 연결해 주세요.';
 await plugin.answer(p,'논문 질문','그럼 왜 중요한데?',signal,'ongoing');
 expect(askMock.mock.calls[1][1]).toContain(plugin.state.config.paperAnswerStyle);
 expect(askMock.mock.calls[1][1]).toContain('유의하지 않은 차이는 검정 결과로 쓰고');
});
it('retrieves the cited calculation and its statistical validation for a short follow-up',async()=>{
 const p=paper('follow-up-validation'),signal=new AbortController().signal;
 p.pdfPath='study.pdf';
 p.pdfIndex={hash:'primary',pages:[
     {page:2,text:'Results  Task-context measurements showed a shift. Figure 3. Neural scores are higher after the cue.'},
     {page:7,text:'Methods  The context score was calculated as the inner product of firing rates with the difference between the two control averages.'},
     {page:8,text:'We computed the area under the ROC curve and a permutation test. Resampling subjects and randomly permuting condition labels produced two-sided p-values.'},
     {page:10,text:'Observers also computed a movement statistic from video. A null distribution was computed for those samples.'},
 ],totalPages:10,truncated:false};
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 fixture study');
 plugin.state.papers=[p];
 plugin.state.chats=[{id:'ongoing',paperId:p.id,title:'Context scores',turns:[
     {role:'user',text:'이유가 뭐야?',at:'test'},
     {role:'assistant',text:'Figure 3의 context score가 이동했습니다. [[study.pdf#page=7|PDF p.7]]',at:'test'},
 ]}];
 plugin.state.config.comparisonCharacters=900;
 askMock.mockResolvedValue('교차 검증된 발화 지표를 조건별로 비교했습니다.');
 await plugin.answer(p,'논문 질문','어떤 방법으로 쟀고 믿을 만해?',signal,'ongoing');
 const prompt=askMock.mock.calls[0][1];
 expect(prompt).toContain('inner product of firing rates');
 expect(prompt).toContain('area under the ROC curve');
 expect(prompt).toContain('지표를 만드는 계산과 그 지표로 가설을 검정한 방법을 각각');
 expect(prompt).toContain('직전 답변의 첫 결론: Figure 3의 context score가 이동했습니다.');
});
it('restores generated annotation embeds in saved notes without changing edits or the PNG',async()=>{
 const p=paper('annotation-embed');p.notePath='paper.md';plugin.state.papers=[p];
 const imagePath='Paper Loom/논문/Paper/대화/첨부/그림 설명 f67065af7f60834c.png';
 const chat={id:'annotation-embed',paperId:p.id,title:'Annotations',path:'chat.md',turns:[
     {role:'assistant' as const,at:'2026-10-01',text:'### AI가 표시한 위치\n\n![['+imagePath+']]\n\n1. x축'}]};
 const edited={...chat,id:'edited',path:'edited.md'};
 plugin.state.chats=[chat,edited];
 const current=chatMarkdown(chat,p),previous=current.replace('![['+imagePath+']]','[['+imagePath+']]');
 expect(previous).not.toBe(current);
 await mkdir(dirname(join(root,imagePath)),{recursive:true});
 await writeFile(join(root,imagePath),'annotation image fixture');
 await writeFile(join(root,chat.path),previous);
 await writeFile(join(root,edited.path),previous+'\n내 메모');
 await plugin.repairManagedLinks(new AbortController().signal);
 expect(await readFile(join(root,chat.path),'utf8')).toBe(current);
 expect(await readFile(join(root,edited.path),'utf8')).toBe(previous+'\n내 메모');
 expect(await readFile(join(root,imagePath),'utf8')).toBe('annotation image fixture');
});
it('stores only the requested Figure panel for display while keeping its source page and input image',async()=>{
 const p=paper('figure-panel'),signal=new AbortController().signal;
 p.pdfPath='figure.pdf';p.pdfIndex={hash:'main',pages:[{page:11,text:'Figure 3. Axes in the panel.'}],totalPages:11,truncated:false};
 plugin.state.papers=[p];
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 panel fixture');
 const image=Buffer.from('full figure'),panel=Buffer.from('J panel');
 vi.spyOn(pdfFigure,'numberedFigure').mockResolvedValue({page:11,caption:'Figure 3. Axes in the panel.',text:'Axes.',label:'Figure 3',panel:'J',image,rects:[{x:.1,y:.2,width:.8,height:.4}]});
 const crop=vi.spyOn(figurePanel,'cropPanelImage').mockResolvedValue(panel);
 askMock.mockResolvedValueOnce('Figure 3J describes the shift. Figure 4 gives a comparison.\nFIGURE_PANEL: {"figure":"3","panel":"J","box":[0.7,0.1,0.95,0.4]}\nPAPER_FIGURES: ["Figure 3", "Figure 4"]');
 const result=await plugin.answer(p,'그림 설명','Fig. 3J 설명',signal);
 const source=result.turns[0].source!;
 expect(askMock.mock.calls[0][1]).toContain('FIGURE_PANEL');
 expect(crop).toHaveBeenCalledOnce();
 expect(crop.mock.calls[0][1]).toMatchObject({x:.7,y:.1,width:.25});
 expect(source).toMatchObject({page:11,panel:{label:'Figure 3J'}});
 expect(await readFile(join(root,source.panel!.imagePath))).toEqual(panel);
 expect(await readFile(join(root,source.imagePath))).toEqual(image);
 expect(result.turns[1].figures).toBeUndefined();
 expect(pdfFigure.numberedFigure).toHaveBeenCalledOnce();
 const note=await readFile(join(root,result.path!),'utf8');
 expect(note).toContain(`![[${source.panel!.imagePath}]]`);
 expect(note).not.toContain('FIGURE_PANEL:');
 askMock.mockResolvedValueOnce('Figure 3J describes the shift.\nFIGURE_PANEL: {"figure":"3","panel":"K","box":[0.7,0.1,0.95,0.4]}');
 const fallback=await plugin.answer(p,'그림 설명','Fig. 3J의 축은?',signal);
 expect(fallback.turns[0].source?.panel).toBeUndefined();
 expect(await readFile(join(root,fallback.path!),'utf8')).not.toContain(`![[${fallback.turns[0].source?.imagePath}]]`);
 expect(fallback.turns[1].text).not.toContain('FIGURE_PANEL:');
 expect(crop).toHaveBeenCalledOnce();
});
it('does not persist a selected figure or change existing conversations when its request is canceled',async()=>{
 const p=paper('figure-cancel');p.pdfPath='figure.pdf';p.pdfIndex={pages:[{page:5,text:'Original caption'}],totalPages:11,truncated:false} as any;await writeFile(join(root,p.pdfPath),'%PDF original');plugin.state.papers=[p];const controller=new AbortController();askMock.mockImplementation(async()=>{controller.abort();return 'late answer';});
 await expect(plugin.answer(p,'그림 설명','Explain figure',controller.signal,undefined,Buffer.from('crop'),{page:5,rects:[{x:.1,y:.1,width:.5,height:.5}]})).rejects.toThrow();
 expect(plugin.state.chats).toBeUndefined();expect(plugin.app.vault.getFiles().some(f=>f.extension==='png')).toBe(false);expect(await readFile(join(root,p.pdfPath),'utf8')).toBe('%PDF original');
});
it('passes Discussion and Limitations to both a visual Figure answer and a plain explanation with page links',async()=>{
 const p=paper('author-interpretation'),signal=new AbortController().signal;
 p.pdfPath='article.pdf';p.pdfIndex={hash:'main',totalPages:9,truncated:false,pages:[
  {page:1,text:'Figure 2. Context control.'},
  {page:3,text:'Methods  We added a control to distinguish movement from context.'},
  {page:8,text:'Discussion  We interpret the effect as a shift in context-dependent processing.'},
  {page:9,text:'Limitations  We cannot rule out altered arousal.'}
 ]};
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 fixture');plugin.state.papers=[p];
 const image=Buffer.from('figure png'),rects=[{x:0,y:0,width:1,height:1}];
 vi.spyOn(pdfFigure,'numberedFigure').mockResolvedValue({page:1,caption:'Figure 2. Context control.',text:'Context control.',label:'Figure 2',panel:undefined,image,rects});
 askMock.mockResolvedValue('저자는 맥락에 따른 변화로 해석했습니다. [PDF p.8] 각성의 영향은 배제하지 못했습니다. [PDF p.9]');
 const figure=await plugin.answer(p,'그림 설명','Figure 2를 자세히 설명해줘',signal);
 const method=await plugin.answer(p,'논문 질문','이 논문의 방법과 의미를 알려줘',signal);
 for (const i of [0,1]) {
  const prompt=askMock.mock.calls[i][1];
  expect(prompt).toContain('[PDF p.8]\nDiscussion');
  expect(prompt).toContain('[PDF p.9]\nLimitations');
  expect(prompt).toContain('저자가 그 결과에서 읽어 낸 의미');
 }
 for (const chat of [figure,method]) {
  expect(chat.turns.at(-1)?.text).toContain('[[article.pdf#page=8|원문 PDF · PDF p.8]]');
  expect(chat.turns.at(-1)?.text).toContain('[[article.pdf#page=9|원문 PDF · PDF p.9]]');
 }
});
it('reads the saved supplement for a methods question and a summary, with exact attachment-page links',async()=>{
 const p=paper('supplement-method'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:2,text:'The original covers the apparatus briefly.'}],totalPages:2,truncated:false};
 p.supplementaryMaterials=[{url:'https://example.org/methods.pdf',kind:'pdf',label:'Appendix Methods',path:'methods.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='codex';
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture original');
 await writeFile(join(root,'methods.pdf'),'%PDF-1.7 fixture methods');
 vi.mocked(indexPdf).mockResolvedValue({hash:'supp',pages:[{page:2,text:'Supplementary Methods. The pulse calibration used an independent photodiode.'}],totalPages:2,truncated:false});
 askMock.mockResolvedValue('광다이오드를 사용했습니다. [SUP1 p.2] 근거 없는 페이지 [SUP1 p.99]');
 const chat=await plugin.answer(p,'논문 질문','Supplementary Methods에서 어떻게 보정했어?',signal);
 expect(askMock.mock.calls[0][1]).toContain('[SUP1 p.2]\nSupplementary Methods.');
 expect(askMock.mock.calls[0][1]).toContain('[원문 페이지 2]\nThe original');
 expect(chat.turns[1].text).toContain('[[methods.pdf#page=2|Appendix Methods · PDF p.2]]');
 expect(chat.turns[1].text).not.toContain('page=99');
 await plugin.summarize(p,signal);
 expect(askMock.mock.calls[1][1]).toContain('independent photodiode');
 expect(await readFile(join(root,p.summaryPath!),'utf8')).toContain('[Appendix Methods · PDF p.2](methods.pdf#page=2)');
});
it('opens the supplement caption page for Fig. S1 even when the original mentions the figure',async()=>{
 const p=paper('supplement-figure'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';p.pdfIndex={hash:'main',pages:[{page:2,text:'Figure S1 is mentioned here only.'}],totalPages:2,truncated:false};
 p.supplementaryMaterials=[{url:'https://example.org/figures.pdf',kind:'pdf',label:'Appendix Figures',path:'figures.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='codex';
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture original');
 await writeFile(join(root,'figures.pdf'),'%PDF-1.7 fixture figure');
 vi.mocked(indexPdf).mockResolvedValue({hash:'supp',pages:[{page:2,text:'Figure S1. Test measurements.'}],totalPages:2,truncated:false});
 const image=Buffer.from('figure png'), rects=[{x:0,y:0,width:1,height:1}];
 const render=vi.spyOn(pdfFigure,'numberedFigure').mockResolvedValue({page:2,caption:'Figure S1. Test measurements.',text:'Test measurements.',label:'Figure S1',panel:undefined,image,rects});
 askMock.mockResolvedValue('Fig. S1은 보정 결과입니다. [SUP1 p.2]');
 const chat=await plugin.answer(p,'그림 설명','Fig. S1을 설명해줘',signal);
 expect(render).toHaveBeenCalledOnce();
 expect(Buffer.from(render.mock.calls[0][0]).toString()).toContain('fixture figure');
 expect(askMock.mock.calls[0][4]).toEqual(image);
 expect(chat.turns[0].source).toMatchObject({pdfPath:'figures.pdf',page:2,supplementaryLabel:'Appendix Figures'});
 expect(chat.turns[1].text).toContain('그림 출처 · [[figures.pdf#page=2|Appendix Figures · PDF p.2]]');
 expect(await readFile(join(root,chat.path!),'utf8')).toContain('보충 PDF 위치 · [[figures.pdf#page=2|Appendix Figures · PDF p.2]]');
});
it('saves cropped figure previews and retains a source link when only the caption page is known',async()=>{
 const p=paper('answer-figures');
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:2,text:'Figure 2. Test measurements. Figure 3 is mentioned. Figure 4. Additional results.'}],totalPages:2,truncated:false};
 plugin.state.papers=[p];
 const original='%PDF-1.7 fixture original',image=Buffer.from('figure png');
 await writeFile(join(root,p.pdfPath),original);
 const render=vi.spyOn(pdfFigure,'numberedFigure')
     .mockResolvedValueOnce({page:2,caption:'Figure 2. Test measurements.',text:'Test measurements.',label:'Figure 2',panel:undefined,image,rects:[{x:.1,y:.2,width:.7,height:.3}]})
     .mockRejectedValueOnce(new pdfFigure.FigureLocationError('missing caption','missing'))
     .mockResolvedValueOnce({page:2,caption:'Figure 4. Additional results.',text:'Additional results.',label:'Figure 4',panel:undefined,image:undefined,rects:[{x:0,y:0,width:1,height:1}]});
 askMock.mockResolvedValue('Figure 2는 측정값을 보여줍니다. Figure 3은 대조군입니다. Figure 4는 추가 결과입니다.\nPAPER_FIGURES: ["Figure 2", "Figure 3", "Figure 4"]\nFOLLOW_UPS: ["무엇을 기록했나요?"]');
 const chat=await plugin.answer(p,'논문 질문','무엇을 측정했나요?',new AbortController().signal);
 const turn=chat.turns[1];
 expect(render).toHaveBeenCalledTimes(3);
 expect(askMock).toHaveBeenCalledOnce();
 expect(turn.text).toContain('Figure 3은 대조군입니다.');
 expect(turn.text).not.toContain('PAPER_FIGURES:');
 expect(turn.followUps).toEqual(['무엇을 기록했나요?']);
 expect(turn.figures).toMatchObject([
     {label:'Figure 2',page:2,pdfPath:p.pdfPath,fullPage:false},
     {label:'Figure 4',page:2,pdfPath:p.pdfPath,imagePath:'',fullPage:true}
 ]);
 expect(await readFile(join(root,turn.figures![0].imagePath))).toEqual(image);
 expect(await readFile(join(root,p.pdfPath),'utf8')).toBe(original);
});
it('shows the explained Figure panels even when the question does not name a Figure',async()=>{
 const p=paper('explained-panels'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:2,text:'Figure 3. Context and movement.'}],totalPages:2,truncated:false};
 plugin.state.papers=[p];
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 fixture original');
 const image=Buffer.from('figure png');
 const locate=vi.spyOn(pdfFigure,'numberedFigure').mockResolvedValue({page:2,caption:'Figure 3. Context and movement.',text:'Axes',label:'Figure 3',panel:undefined,image,rects:[{x:0,y:0,width:1,height:.6}]});
 vi.spyOn(figurePanel,'cropPanelImage').mockResolvedValue(Buffer.from('J panel'));
 askMock.mockResolvedValueOnce('Figure 3J는 맥락 변화를, Figure 3K는 움직임을 보여 줍니다. Figure 4도 참고하세요.\nPAPER_FIGURES: ["Figure 3J", "Figure 3K"]');
 askMock.mockResolvedValueOnce(JSON.stringify({panels:[{figure:'3',panel:'J',box:[.1,.1,.5,.5]}]}));
 const chat=await plugin.answer(p,'논문 질문','결과를 자세히 설명해줘',signal);
 expect(locate).toHaveBeenCalledOnce();
 expect(askMock).toHaveBeenCalledTimes(2);
 expect(chat.turns[1].figures).toMatchObject([
     {label:'Figure 3J',fullPage:false},
     {label:'Figure 3K',imagePath:'',fullPage:false}
 ]);
 expect(await readFile(join(root,chat.turns[1].figures![0].imagePath))).toEqual(Buffer.from('J panel'));
});
it('publishes the answer before panel lookup and preserves completed panels when the rest are skipped',async()=>{
 const p=paper('answer-before-panels'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:2,text:'Figure 1 and Figure 2. Experimental results.'}],totalPages:2,truncated:false};
 plugin.state.papers=[p];
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 fixture original');
 const image=Buffer.from('figure png');
 vi.spyOn(pdfFigure,'numberedFigure').mockResolvedValue({page:2,caption:'Experimental results',text:'Axes',label:'Figure',panel:undefined,image,rects:[{x:0,y:0,width:1,height:.6}]});
 vi.spyOn(figurePanel,'cropPanelImage').mockResolvedValue(Buffer.from('first panel'));
 askMock.mockResolvedValueOnce('Figure 1A와 Figure 2B는 서로 다른 조건의 결과입니다.\nPAPER_FIGURES: ["Figure 1A", "Figure 2B"]');
 askMock.mockResolvedValueOnce(JSON.stringify({panels:[{figure:'1',panel:'A',box:[.1,.1,.5,.5]}]}));
 askMock.mockImplementationOnce((_config,_prompt,panelSignal)=>new Promise<string>((_resolve,reject)=>{
     panelSignal.addEventListener('abort',()=>reject(panelSignal.reason),{once:true});
 }));
 const ready=vi.fn(async chat=>{
     expect(askMock).toHaveBeenCalledTimes(1);
     expect(await readFile(join(root,chat.path),'utf8')).toContain('서로 다른 조건의 결과입니다.');
     expect(chat.turns[1].figures).toBeUndefined();
 });
 const answering=plugin.answer(p,'논문 질문','두 조건의 결과를 설명해줘',signal,undefined,undefined,undefined,false,undefined,[],undefined,undefined,ready);
 await vi.waitFor(()=>expect(askMock).toHaveBeenCalledTimes(3),{timeout:1000});
 const readEvents=async()=>{
     const raw=await readFile(join(root,'.obsidian/plugins/paper-loom/answer-timing.jsonl'),'utf8');
     expect(raw).not.toContain('두 조건의 결과를 설명해줘');
     expect(raw).not.toContain('서로 다른 조건의 결과입니다');
     expect(raw).not.toContain('fixture-key');
     return raw.trim().split('\n').map(line=>JSON.parse(line));
 };
 await vi.waitFor(async()=>{
     expect(await readEvents()).toEqual(expect.arrayContaining([
         expect.objectContaining({event:'finish',phase:'answer-model',result:'ok',elapsedMs:expect.any(Number)}),
         expect.objectContaining({event:'finish',phase:'answer-save',result:'ok'}),
         expect.objectContaining({event:'mark',phase:'answer-ready'}),
         expect.objectContaining({event:'finish',phase:'figure-pdf',figure:'Figure 1A',result:'ok'}),
         expect.objectContaining({event:'finish',phase:'figure-image-save',figure:'Figure 1A',result:'ok'}),
         expect.objectContaining({event:'finish',phase:'figure-link-save',figure:'Figure 1A',result:'ok'}),
         expect.objectContaining({event:'start',phase:'panel-model',figure:'Figure 2B'})
     ]));
 },{timeout:1000});
 expect(ready).toHaveBeenCalledOnce();
 expect(plugin.answerFigureWork?.status).toContain('Figure 2B');
 const saved=JSON.parse(await readFile(join(root,'data.json'),'utf8'));
 expect(saved.chats[0].turns[1].figures).toMatchObject([{label:'Figure 1A'}]);
 plugin.answerFigureWork!.controller.abort();
 const result=await answering;
 expect(result.turns[1].text).toContain('서로 다른 조건의 결과입니다.');
 expect(result.turns[1].figures?.map(figure=>figure.label)).toEqual(['Figure 1A']);
 expect(plugin.state.chats).toHaveLength(1);
 expect(plugin.answerFigureWork).toBeUndefined();
 expect(signal.aborted).toBe(false);
 await vi.waitFor(async()=>{
     const events=await readEvents();
     expect(new Set(events.map(event=>event.requestId))).toEqual(new Set([result.turns[1].usageId]));
     expect(events.findIndex(event=>event.phase==='answer-ready')).toBeLessThan(events.findIndex(event=>event.phase==='panel-model'));
     expect(events).toContainEqual(expect.objectContaining({event:'finish',phase:'panel-model',figure:'Figure 2B',result:'cancelled'}));
 },{timeout:1000});
});
it('sends supplemental evidence to short summaries and updates standalone keyword mappings',async()=>{
 const p=paper('short'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:1,text:'Memory was tested.'}],totalPages:1,truncated:false};
 p.supplementaryMaterials=[{url:'https://example.org/method.pdf',kind:'pdf',label:'Methods',path:'supplement.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='claude-code';
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture');
 await writeFile(join(root,'supplement.pdf'),'%PDF-1.7 fixture');
 vi.mocked(indexPdf).mockResolvedValue({hash:'supp',pages:[{page:1,text:'Photodiode signal.'}],totalPages:1,truncated:false});
 askMock.mockResolvedValueOnce('질문\n방법 [SUP1 p.1]\n결과');
 await plugin.summarizeBriefly(p,signal);
 expect(askMock.mock.calls[0][1]).toContain('Photodiode signal.');
 expect(p.threeLineSummary).toContain('supplement.pdf#page=1');
 askMock.mockResolvedValueOnce(JSON.stringify([{term:'Photodiode',meaning:'광 신호 센서',aliases:[],evidence:'Photodiode signal.'}]));
 await plugin.organizeTerms(p,signal);
 expect(p.researchKeywords).toContain('Photodiode');
});
it('keeps a supplemental Methods reference in the locally grounded detailed summary',async()=>{
 const p=paper('supplement-local'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:1,text:'Primary experiment text.'}],totalPages:1,truncated:false};
 p.supplementaryMaterials=[{url:'https://example.org/method.pdf',kind:'pdf',label:'Supplementary Methods',path:'supplement.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='local';
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture original');
 await writeFile(join(root,'supplement.pdf'),'%PDF-1.7 fixture supplement');
 vi.mocked(indexPdf).mockResolvedValue({hash:'supp',pages:[{page:1,text:'Calibration used an independent photodiode.'}],totalPages:1,truncated:false});
 askMock.mockImplementation(async (_,prompt:string)=>{
  const id=prompt.match(/\[근거 (\d+)\] \(\[SUP1 p\.1\]\) Calibration used/)?.[1];
  expect(id).toBeDefined();
  return JSON.stringify({threeLines:['질문','방법','결과'],summary:`광다이오드를 사용했습니다. [근거 ${id}]`,terms:[]});
 });
 await plugin.analyzeUploadedPdf(p,signal);
 expect(await readFile(join(root,p.summaryPath!),'utf8')).toContain('[^loom-source-2]: [Supplementary Methods · PDF p.1](supplement.pdf#page=1)');
});
it('keeps distant Methods with a figure and uses web evidence without printing search logs',async()=>{
 const current=paper('image-context');
 current.pdfPath='image-context.pdf';
 current.pdfIndex={hash:'main',pages:[{page:1,text:'Supplementary information is available.'},{page:2,text:'Methods: DISTANT_METHODS'}],totalPages:2,truncated:false};
 await writeFile(join(root,current.pdfPath),'%PDF-1.7 fixture');
 plugin.state.papers=[current];
 plugin.state.config.provider='claude-code';
 plugin.state.config.comparisonCharacters=10;
 askMock.mockResolvedValue('조건과 결과를 비교했습니다.');
 const online={query:'test-keywords',papers:[],web:[{title:'Research',url:'https://example.org',snippet:'WEB_EVIDENCE'}]};
 const chat=await plugin.answer(current,'그림 설명','관련 논문도 참고해서 설명해줘',new AbortController().signal,undefined,Buffer.from('test'),{page:1,rects:[{x:0,y:0,width:1,height:1}]},false,online);
 const prompt=askMock.mock.calls.at(-1)![1];
 expect(prompt).toContain('DISTANT_METHODS');
 expect(prompt).toContain('WEB_EVIDENCE');
 expect(chat.turns[1].text).toContain('보충자료 다운로드');
 expect(chat.turns[1].text).not.toContain('외부 자료 검색');
 expect(chat.turns[1].sourceReport).toContain('test-keywords');
});
it('reports an unavailable supplemental figure without attaching or attributing an original-page image',async()=>{
 const p=paper('supplement-missing'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:1,text:'Figure 1 shows the original experiment.'}],totalPages:1,truncated:false};
 p.supplementaryMaterials=[{url:'https://example.org/figures.pdf',kind:'pdf',label:'Missing Figures',path:'not-here.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='codex';
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture original');
 askMock.mockResolvedValue('본문에 있는 실험을 설명합니다.');
 const chat=await plugin.answer(p,'그림 설명','Fig. S1이 뭐야?',signal);
 expect(askMock.mock.calls[0][4]).toBeUndefined();
 expect(chat.turns[0].source).toBeUndefined();
 expect(chat.turns[1].text).toContain('Figure S1의 그림 위치를 확인하지 못했습니다');
 expect(chat.turns[1].text).not.toContain('not-here.pdf');
 expect(chat.turns[1].text).toContain('보충자료 다운로드');
});
it('lets the model search saved PDFs for a natural follow-up without a supplement or figure keyword',async()=>{
 const p=paper('natural-supplement'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:2,text:'Main article sensor setup. '+ 'Unrelated illustration. '.repeat(70)}],totalPages:2,truncated:false};
 p.supplementaryMaterials=[{url:'https://example.org/notes.pdf',kind:'pdf',label:'Experimental Notes',path:'notes.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='codex';plugin.state.config.comparisonCharacters=900;
 plugin.state.chats=[{id:'ongoing',paperId:p.id,title:'조명 세기',turns:[{role:'user',text:'조명의 세기를 두 조건에서 똑같이 맞췄어?',at:'test'}]}];
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture original');
 await writeFile(join(root,'notes.pdf'),'%PDF-1.7 fixture notes');
 vi.mocked(indexPdf).mockResolvedValue({hash:'supp',pages:[{page:1,text:'Setup inventory. '+ 'unrelated '.repeat(110)},{page:5,text:'Independent photodiode calibration equalized light intensity.'}],totalPages:5,truncated:false});
 askMock.mockResolvedValueOnce(JSON.stringify({searches:['photodiode calibration light intensity'],pages:[],figure:''}))
   .mockResolvedValueOnce(JSON.stringify({searches:[],pages:['SUP1 p.5','SUP1 p.99','../../private.pdf'],figure:''}))
   .mockResolvedValueOnce('광다이오드로 조명의 세기를 맞췄습니다. [SUP1 p.5]');
 const chat=await plugin.answer(p,'논문 질문','그걸 어떻게 맞췄어?',signal,'ongoing');
 expect(askMock.mock.calls[0][1]).toContain('조명의 세기를 두 조건에서');
 expect(askMock.mock.calls[1][1]).toContain('[SUP1 p.5]\nIndependent photodiode');
 expect(askMock.mock.calls[2][1]).toContain('Independent photodiode calibration');
 expect(askMock.mock.calls[2][1]).not.toContain('private.pdf');
 expect(chat.turns.at(-1)?.text).toContain('[[notes.pdf#page=5|Experimental Notes · PDF p.5]]');
});
it('presents the figure found by the search tool even when the question names no figure',async()=>{
 const p=paper('natural-supplement-figure'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[{page:1,text:'Main article. '+ 'Other discussion. '.repeat(80)}],totalPages:1,truncated:false};
 p.supplementaryMaterials=[{url:'https://example.org/plots.pdf',kind:'pdf',label:'Appendix Plots',path:'plots.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='codex';plugin.state.config.comparisonCharacters=900;
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture original');
 await writeFile(join(root,'plots.pdf'),'%PDF-1.7 fixture plots');
 vi.mocked(indexPdf).mockResolvedValue({hash:'supp',pages:[{page:3,text:'Figure S2. Calibration curve for sensor gain.'}],totalPages:3,truncated:false});
 const image=Buffer.from('plot image'),rects=[{x:0,y:0,width:1,height:1}];
 const render=vi.spyOn(pdfFigure,'numberedFigure').mockResolvedValue({page:3,caption:'Figure S2. Calibration curve for sensor gain.',text:'Calibration curve for sensor gain.',label:'Figure S2',panel:undefined,image,rects});
 askMock.mockResolvedValueOnce(JSON.stringify({searches:['calibration curve sensor gain'],pages:[],figure:''}))
   .mockResolvedValueOnce(JSON.stringify({searches:[],pages:['SUP1 p.3'],figure:'Figure S2'}))
   .mockResolvedValueOnce('센서 감도를 비교한 그래프입니다. [SUP1 p.3]');
 const chat=await plugin.answer(p,'논문 질문','센서 감도 맞춘 결과 그래프에서 가로축은 뭘 보여줘?',signal);
 expect(render.mock.calls[0][2]).toMatchObject({number:'S2'});
 expect(askMock.mock.calls[2][4]).toEqual(image);
 expect(chat.turns.at(-1)?.text).toContain('그림 출처 · [[plots.pdf#page=3|Appendix Plots · PDF p.3]]');
});
it('reads a supplementary caption inside the main PDF before answering and keeps only prior dialogue in the model context',async()=>{
 const p=paper('embedded-supplement'),signal=new AbortController().signal;
 p.pdfPath='original.pdf';
 p.pdfIndex={hash:'main',pages:[
  {page:1,text:'Overview. '+ 'Unrelated discussion. '.repeat(80)},
  {page:7,text:'7  Figure   S4.   Holding feedback unchanged isolates the latency shift. (A) Choice latency increased by 72 ms.'},
  {page:8,text:'8  Figure S5. Switching the cues changes the effect on completion rate.'},
 ],totalPages:8,truncated:false};
 plugin.state.papers=[p];plugin.state.config.provider='codex';plugin.state.config.comparisonCharacters=900;plugin.state.config.autoTopicChat=true;
 const appendix='### 외부 자료 검색 · DUPLICATED_QUERY\n\n- DUPLICATED_LINK\n\n### 추가 확보 추천 · 숨길 제목\n\n- UNNEEDED_RECOMMENDATION';
 plugin.state.chats=[{id:'history',title:'지연 분석',paperId:p.id,turns:[
  {role:'user',text:'두 단계의 반응 시간을 비교했어?',at:'old-q'},
  {role:'assistant',text:'한 단계에서 지연이 관찰됐습니다.\n\n'+appendix,at:'old-a'},
 ]}];
 await writeFile(join(root,'original.pdf'),'%PDF-1.7 fixture original');
 const image=Buffer.from('appendix image');
 const render=vi.spyOn(pdfFigure,'numberedFigure').mockResolvedValue({page:7,caption:'Figure S4. Holding feedback unchanged isolates the latency shift.',text:p.pdfIndex.pages[1].text,label:'Figure S4',panel:undefined,image,rects:[{x:0,y:0,width:1,height:1}]});
 askMock.mockResolvedValueOnce('{"decision":"continue","target":"","title":""}')
   .mockResolvedValueOnce('{"searches":[],"pages":["PDF p.7"],"figure":"Figure S4"}')
   .mockResolvedValueOnce('{"searches":[],"pages":["PDF p.8"],"figure":""}')
   .mockResolvedValueOnce('피드백을 고정한 상태에서 지연이 72 ms 늘었습니다. [PDF p.7]');
 const chat=await plugin.answer(p,'논문 질문','그럼 피드백 영향이랑 어떻게 구분했어?',signal,'history');
 expect(chat.id).toBe('history');
 expect(chat.turns[1].text).toContain('DUPLICATED_LINK');
 expect(askMock.mock.calls[0][1]).toContain('한 단계에서 지연이 관찰됐습니다');
 expect(askMock.mock.calls[1][1]).toContain('PDF p.7 · Figure S4 · Holding feedback unchanged');
 expect(askMock.mock.calls[2][1]).toContain('72 ms');
 expect(askMock.mock.calls[3][1]).toContain('Switching the cues');
 expect(askMock.mock.calls[3][1]).toContain('실험이 다른 설명까지 배제한 경우를 구분');
 expect(askMock.mock.calls.map(call=>call[1]).join('\n')).not.toMatch(/DUPLICATED_|UNNEEDED_RECOMMENDATION/);
 expect(askMock.mock.calls[3][4]).toEqual(image);
 expect(render.mock.calls[0][2].number).toBe('S4');
 expect(chat.turns[2].source).toMatchObject({automaticFigure:true,page:7});
 expect(chat.turns[3].text).toContain('[[original.pdf#page=7|원문 PDF · PDF p.7]]');
});
it('keeps retrieved PDF evidence when refinement returns malformed tool arguments',async()=>{
 const p=paper('natural-supplement-invalid-arguments'),signal=new AbortController().signal;
 p.supplementaryMaterials=[{url:'https://example.org/notes.pdf',kind:'pdf',label:'Procedures',path:'notes.pdf'}];
 plugin.state.papers=[p];plugin.state.config.provider='codex';plugin.state.config.comparisonCharacters=900;
 await writeFile(join(root,'notes.pdf'),'%PDF-1.7 fixture notes');
 vi.mocked(indexPdf).mockResolvedValue({hash:'supp',pages:[{page:1,text:'Unrelated protocol. '.repeat(90)},{page:4,text:'Latency was estimated by cross-correlation.'}],totalPages:4,truncated:false});
 askMock.mockResolvedValueOnce(JSON.stringify({searches:['latency cross-correlation'],pages:[],figure:''}))
   .mockResolvedValueOnce('tool response truncated')
   .mockResolvedValueOnce('교차 상관을 사용했습니다. [SUP1 p.4]');
 const chat=await plugin.answer(p,'논문 질문','시간차를 도대체 어떻게 계산한 거야?',signal);
 expect(askMock.mock.calls[2][1]).toContain('[SUP1 p.4]\nLatency was estimated by cross-correlation.');
 expect(chat.turns.at(-1)?.text).toContain('[[notes.pdf#page=4|Procedures · PDF p.4]]');
});

it('renames local AI conversation files without overwriting another title and updates derived links',async()=>{
 const signal=new AbortController().signal,p=await plugin.add(paper('chat-filename'),'memory',false,signal);askMock.mockResolvedValue('answer');const chat=await plugin.answer(p,'새 AI 대화','방법?',signal),old=chat.path!,dir=dirname(old);await writeFile(join(root,dir,'결과 해석.md'),'other original');
 const derived={id:'derived',paperId:p.id,title:'group',turns:[],derivedFrom:[{chatId:chat.id,start:0,end:2,path:old}]};plugin.state.chats!.push(derived);
 await plugin.renameConversation(p,old,'결과 해석',signal);expect(basename(chat.path!)).toBe('결과 해석 (2).md');expect(existsSync(join(root,old))).toBe(false);expect(await readFile(join(root,dir,'결과 해석.md'),'utf8')).toBe('other original');expect(await readFile(join(root,chat.path!),'utf8')).toContain('# 결과 해석');expect(p.conversationPaths).toContain(chat.path);expect(p.conversationPaths).not.toContain(old);expect(derived.derivedFrom[0].path).toBe(chat.path);
 await plugin.renameConversation(p,chat.path!,'결과 해석',signal);expect(basename(chat.path!)).toBe('결과 해석 (2).md');
});
it('persists the real conversation path if an adapter errors after completing its rename',async()=>{
 const p=await plugin.add(paper('rename-error'),'memory',false,new AbortController().signal);askMock.mockResolvedValue('answer');const chat=await plugin.answer(p,'old title','방법?',new AbortController().signal),old=chat.path!,move=plugin.app.fileManager.renameFile.bind(plugin.app.fileManager);
 plugin.app.fileManager.renameFile=async(file,target)=>{await move(file,target);throw new Error('adapter after move');};await expect(plugin.renameConversation(p,old,'new title',new AbortController().signal)).rejects.toThrow('adapter after move');expect(basename(chat.path!)).toBe('new title.md');expect(existsSync(join(root,chat.path!))).toBe(true);expect(JSON.parse(await readFile(join(root,'data.json'),'utf8')).chats[0].path).toBe(chat.path);
});
it('preserves imported figure and citation links in raw files, rendered notes and duplicate imports',async()=>{
 const {moonlightDomMarkdown}=await import('./moonlight-dom');const image={nodeType:1,tagName:'IMG',baseURI:'https://www.themoonlight.io/paper/test',getAttribute:(key:string)=>({src:'/figures/figure(1).png',alt:'Figure 1'} as any)[key]||null,classList:{contains:()=>false},querySelector:()=>null} as unknown as Node;
 const text=moonlightDomMarkdown(image)+'\n\n[근거 p.3](https://www.themoonlight.io/paper/test#page=3)',signal=new AbortController().signal,input={title:'Figure link paper',doi:'',url:'',keywords:'',conversation:text,conversationTitle:'그림·인용 설명'};
 const p=await plugin.importMoonlight(input,signal),path=p.conversationPaths![0],raw=path.replace(/\.md$/,'.txt'),note=await readFile(join(root,path),'utf8');expect(note).toContain('https://www.themoonlight.io/figures/figure%281%29.png');expect(note).toContain('#page=3');expect(await readFile(join(root,raw),'utf8')).toBe(text);
 await plugin.importMoonlight(input,signal);expect(p.conversationPaths).toEqual([path]);expect(await readFile(join(root,path),'utf8')).toBe(note);expect(await readFile(join(root,raw),'utf8')).toBe(text);
});
it('stores Moonlight citation metadata without adding or analyzing unavailable papers and links only exact identities',async()=>{
 const p=await plugin.add(paper('cards'),'memory',false,new AbortController().signal),target=paper('target');target.semanticScholarId='da4ff57edc5b91d2abdc5d806f98bf94f9ca999b';plugin.state.papers.push(target);const count=plugin.state.papers.length,card={title:target.title,url:'https://www.semanticscholar.org/paper/'+target.semanticScholarId,semanticScholarId:target.semanticScholarId,authors:['Elston'],year:'1991',abstractPreview:'preview...'};
 await plugin.saveMoonlightCitations(p,{Kept:[],References:[card],Citations:[]},new AbortController().signal);
 expect(plugin.state.papers).toHaveLength(count);expect(askMock).not.toHaveBeenCalled();expect(plugin.state.relations.some(r=>r.kind==='citation'&&r.from===p.id&&r.to===target.id)).toBe(true);
 const savedCard=await readFile(join(root,p.moonlightCitationCards!.path),'utf8');
 expect(savedCard).toContain(`[Semantic Scholar](<${card.url}>)`);expect(savedCard).toContain(`초록 미리보기: ${card.abstractPreview}`);
 expect(p.refs).toContain('s2:'+target.semanticScholarId);
 const stored=p.moonlightCitationCards!.path;await plugin.saveMoonlightCitations(p,{Kept:[],References:[card],Citations:[]},new AbortController().signal);expect(p.moonlightCitationCards!.path).toBe(stored);expect(plugin.status).toContain('PASS');
 const prior=JSON.stringify(p.moonlightCitationCards);await expect(plugin.saveMoonlightCitations(p,{References:[]},AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});expect(JSON.stringify(p.moonlightCitationCards)).toBe(prior);
});

it('tracks citation card file moves through storage migration and native vault rename events',async()=>{
 vi.stubGlobal('window',new EventTarget());
 const p=paper('card-move'),card={title:'Source',url:'https://www.semanticscholar.org/paper/'+'a'.repeat(40),semanticScholarId:'a'.repeat(40),authors:[],year:'2025',abstractPreview:''};
 await plugin.saveMoonlightCitations(p,{References:[card]},new AbortController().signal);plugin.state.papers=[p];
 const original=p.moonlightCitationCards!.path,body=await readFile(join(root,original),'utf8');
 await mkdir(join(root,'Moved'),{recursive:true});const moved='Moved/인용 카드.md';await rename(join(root,original),join(root,moved));plugin.replaceStoredPath(original,moved);
 expect(p.moonlightCitationCards!.path).toBe(moved);expect(p.analysisPaths).toContain(moved);expect(p.analysisPaths).not.toContain(original);
 type RenameHandler=(file:TFile,oldPath:string)=>void;
 const renameHandlers:RenameHandler[]=[];
 Object.assign(plugin,{loadData:async()=>null,registerEvent:vi.fn(),registerView:vi.fn(),addRibbonIcon:vi.fn(),addCommand:vi.fn(),addSettingTab:vi.fn(),job:vi.fn(),refresh:vi.fn()});
 Object.assign(plugin.app.vault,{on:(event:string,handler:RenameHandler)=>{if(event==='rename')renameHandlers.push(handler);return {};}});
 await plugin.onload();const renamed='Moved/名前 변경.md';await rename(join(root,moved),join(root,renamed));for(const handler of renameHandlers)handler(plugin.app.vault.getAbstractFileByPath(renamed) as TFile,moved);await plugin.save();
 expect(p.moonlightCitationCards!.path).toBe(renamed);expect(p.analysisPaths).toContain(renamed);expect(await readFile(join(root,renamed),'utf8')).toBe(body);
 const saved=JSON.parse(await readFile(join(root,'data.json'),'utf8'));expect(saved.papers[0].moonlightCitationCards.path).toBe(renamed);
 await plugin.saveMoonlightCitations(p,{References:[card]},new AbortController().signal);expect(plugin.status).toContain('PASS');expect(p.moonlightCitationCards!.path).toBe(renamed);
});
it('downloads imported conversation images without changing raw originals or user turns and repeats without duplicate downloads',async()=>{
 const p=paper('local-images');plugin.state.papers=[p];const body='[이미지: Figure](https://example.org/figure.png)',turns=[{role:'assistant' as const,text:body,at:'2026-10-01',imported:true},{role:'user' as const,text:'내 질문',at:'2026-10-01'}];
 const chat={id:'images-chat',paperId:p.id,title:'그림',path:'chat.md',rawPath:'raw.txt',imported:true,turns};plugin.state.chats=[chat];await writeFile(join(root,'chat.md'),chatMarkdown(chat,p)+'\n내 수정');await writeFile(join(root,'raw.txt'),body);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5aYAAAAASUVORK5CYII=','base64');const request=vi.spyOn(network,'http').mockResolvedValue({status:200,bytes:png,headers:{}});
 const result=await plugin.saveMoonlightConversationImages(p,new AbortController().signal);expect(result.saved).toBe(1);expect(result.updated).toBe(1);expect(chat.turns[0].text).toContain('![](<');expect(await readFile(join(root,'chat.md'),'utf8')).toContain('![](<');expect(chat.turns[1].text).toBe('내 질문');expect(await readFile(join(root,'raw.txt'),'utf8')).toBe(body);expect(plugin.app.vault.getMarkdownFiles).toBeDefined();
 const files=plugin.app.vault.getFiles();const backup=files.find(f=>f.path.includes('그림 저장 전 수정본 보존'));expect(await readFile(join(root,backup!.path),'utf8')).toContain('내 수정');const image=files.find(f=>f.path.endsWith('.png'));expect(await readFile(join(root,image!.path))).toEqual(png);
 const again=await plugin.saveMoonlightConversationImages(p,new AbortController().signal);expect(again.saved).toBe(0);expect(again.updated).toBe(0);expect(request).toHaveBeenCalledTimes(1);
});
it('links exact resolved Moonlight references to existing originals without repeat downloads or summaries',async()=>{
 const source=paper('reference-source'),target=paper('reference-target');target.title='Hippocampal memory circuits';target.pdfPath='already.pdf';await writeFile(join(root,target.pdfPath),'%PDF-1.7 existing');plugin.state.papers=[source,target];
 const id='a'.repeat(40),card={title:target.title,url:'https://www.semanticscholar.org/paper/'+id,semanticScholarId:id,authors:[],year:'2025',abstractPreview:''};
 vi.spyOn(network,'json').mockResolvedValue({paperId:id,title:target.title,externalIds:{DOI:target.doi},year:2025});const download=vi.spyOn(plugin,'download'),summarize=vi.spyOn(plugin,'summarize');
 const result=await plugin.collectMoonlightReferences(source,[card],'memory',true,1,new AbortController().signal);expect(result.passed).toBe(1);expect(result.added).toBe(0);expect(target.semanticScholarId).toBe(id);expect(source.refs).toContain('s2:'+id);expect(plugin.state.relations.some(r=>r.kind==='citation'&&r.from===source.id&&r.to===target.id)).toBe(true);expect(download).not.toHaveBeenCalled();expect(summarize).not.toHaveBeenCalled();expect(await readFile(join(root,target.pdfPath),'utf8')).toBe('%PDF-1.7 existing');
});
it('keeps mismatched, inaccessible, or cancelled citation lookups from being registered',async()=>{
 const source=paper('failed-ref');plugin.state.papers=[source];const id='b'.repeat(40),card={title:'Expected paper',url:'https://www.semanticscholar.org/paper/'+id,semanticScholarId:id,authors:[],year:'2025',abstractPreview:''};const lookup=vi.spyOn(network,'json').mockResolvedValue({paperId:id,title:'Wrong paper'});
 const result=await plugin.collectMoonlightReferences(source,[card],'',true,0,new AbortController().signal);expect(result.added).toBe(0);expect(result.warnings[0]).toContain('일치');expect(plugin.state.papers).toHaveLength(1);expect(source.refs).toEqual([]);
 const before=lookup.mock.calls.length;await expect(plugin.collectMoonlightReferences(source,[card],'',true,0,AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});expect(lookup.mock.calls).toHaveLength(before);
});
it('stops remaining reference lookups on provider rate limits without hammering the API',async()=>{
 const source=paper('rate-limited-ref');plugin.state.papers=[source];const card={title:'Expected paper',url:'https://www.semanticscholar.org/paper/'+'c'.repeat(40),semanticScholarId:'c'.repeat(40),authors:[],year:'2025',abstractPreview:''};const lookup=vi.spyOn(network,'json').mockRejectedValue(new HttpError(429));
 const result=await plugin.collectMoonlightReferences(source,[card,{...card,semanticScholarId:'d'.repeat(40)}],'',true,0,new AbortController().signal);expect(lookup.mock.calls.filter(([url])=>url.includes('api.semanticscholar.org'))).toHaveLength(1);expect(lookup).toHaveBeenCalledTimes(2);expect(result.warnings.join(' ')).toContain('남은 조회를 중단');expect(plugin.state.papers).toHaveLength(1);expect(source.refs).toEqual([]);
});

it('stores bibliography-only reference links as candidates and preserves an existing PDF and identity',async()=>{
 const source=paper('bib-source'),target=paper('bib-target');target.title='Medial Prefrontal Cortex Reduces Memory Interference by Modifying Hippocampal Encoding';target.year=2017;target.authors=['Kevin G Guise'];target.pdfPath='bib-original.pdf';await writeFile(join(root,target.pdfPath),'%PDF-1.7 original');plugin.state.papers=[source,target];const id='e'.repeat(40),card={title:target.title,url:'https://www.semanticscholar.org/paper/'+id,semanticScholarId:id,authors:['K. Guise'],year:'2017',abstractPreview:''};
 vi.spyOn(network,'json').mockRejectedValueOnce(new HttpError(429)).mockResolvedValue({message:{items:[{DOI:target.doi,title:[target.title],issued:{'date-parts':[[2017]]},author:[{given:'Kevin G',family:'Guise'}]}]}});
 const result=await plugin.collectMoonlightReferences(source,[card],'memory',true,0,new AbortController().signal);expect(result.passed).toBe(1);expect(result.bibliographic).toBe(1);expect(target.semanticScholarId).toBeNull();expect(source.refs).not.toContain('s2:'+id);const relation=plugin.state.relations.find(r=>r.kind==='citation'&&r.from===source.id&&r.to===target.id);expect(relation?.status).toBe('candidate');expect(relation?.reason).toContain('첫 저자');expect(await readFile(join(root,target.pdfPath),'utf8')).toBe('%PDF-1.7 original');
 plugin.rebuild();expect(plugin.state.relations.find(r=>r.kind==='citation')?.status).toBe('candidate');
});

it('uses DOI-matched free Europe PMC PDFs when OpenAlex provides none and skips every request after attachment',async()=>{
 const p=paper('epmc-free'),signal=new AbortController().signal,bytes=Buffer.from('%PDF-1.7\nfixture');
 const lookup=vi.spyOn(network,'json').mockImplementation(async(url)=>url.includes('europepmc')?{resultList:{result:[{doi:p.doi,fullTextUrlList:{fullTextUrl:[{availabilityCode:'F',documentStyle:'pdf',site:'Europe_PMC',url:'https://europepmc.org/articles/PMC123?pdf=render'}]}}]}}:{});
 const fetch=vi.spyOn(network,'http').mockResolvedValue({status:200,bytes,headers:{}});vi.mocked(indexPdf).mockResolvedValue({hash:'fixture',pages:[{page:1,text:`${p.title} DOI ${p.doi}`}],totalPages:1,truncated:false});
 await plugin.download(p,signal);expect(p.pdfUrl).toBe('https://europepmc.org/articles/PMC123?pdf=render');expect(p.pdfIdentity?.status).toBe('matched');expect(await readFile(join(root,p.pdfPath!))).toEqual(bytes);
 const count=lookup.mock.calls.length,requests=fetch.mock.calls.length;await plugin.download(p,signal);expect(lookup).toHaveBeenCalledTimes(count);expect(fetch).toHaveBeenCalledTimes(requests);
 expect(fetch.mock.calls.filter(([url])=>url===p.pdfUrl)).toHaveLength(1);
});

it('downloads explicit page attachments after catalog fallbacks, rejects a different paper, and passes repeats without requests',async()=>{
 const p=paper('page-attachment'),signal=new AbortController().signal;p.url='https://institute.example/journal';
 const lookup=vi.spyOn(network,'json').mockResolvedValue({});
 const wrong=Buffer.from('%PDF-1.7 wrong'),correct=Buffer.from('%PDF-1.7 correct');
 const fetch=vi.spyOn(network,'http').mockImplementation(async url=>({status:200,headers:{},finalUrl:p.url,bytes:url===p.url?Buffer.from('<a href="/download?id=1">wrong.pdf</a><a href="/download?id=2">paper.pdf</a>'):url.endsWith('id=1')?wrong:correct}));
 vi.mocked(indexPdf).mockImplementation(async bytes=>({hash:'fixture',pages:[{page:1,text:Buffer.from(bytes).equals(wrong)?'DOI 10.9999/different':`${p.title} DOI ${p.doi}`}],totalPages:1,truncated:false} as any));
 await plugin.download(p,signal);expect(p.pdfIdentity?.status).toBe('matched');expect(p.pdfUrl).toBe('https://institute.example/download?id=2');expect(await readFile(join(root,p.pdfPath!))).toEqual(correct);
 const calls=fetch.mock.calls.length,lookups=lookup.mock.calls.length;await plugin.download(p,signal);expect(fetch).toHaveBeenCalledTimes(calls);expect(lookup).toHaveBeenCalledTimes(lookups);
});


it('retains a DOI-matched repository PDF link for manual access when its server refuses automatic download',async()=>{
 const p=paper('epmc-denied'),url='https://europepmc.org/articles/PMC123?pdf=render';
 vi.spyOn(network,'json').mockImplementation(async u=>u.includes('europepmc')?{resultList:{result:[{doi:p.doi,fullTextUrlList:{fullTextUrl:[{availabilityCode:'F',documentStyle:'pdf',site:'Europe_PMC',url}]}}]}}:{});
 vi.spyOn(network,'http').mockResolvedValue({status:403,bytes:Buffer.from('Denied'),headers:{}});
 await plugin.download(p,new AbortController().signal);expect(p.pdfPath).toBeUndefined();expect(p.pdfUrl).toBe(url);expect(p.downloadError).toContain('403');expect(await readdir(root)).not.toContain('원문');
});

it('keeps the managed map after native JSON reformatting and still preserves changed positions',async()=>{
 const signal=new AbortController().signal;await plugin.add(paper('format-map-a'),'',false,signal);await plugin.add(paper('format-map-b'),'',false,signal);const path=plugin.state.autoMapPath!;const raw=await readFile(join(root,path),'utf8'),map=JSON.parse(raw);
 // Actual Obsidian saves tab-indented JSON instead of the generated two spaces.
 plugin.state.autoMapHash=(await import('node:crypto')).createHash('sha256').update(raw).digest('hex');await writeFile(join(root,path),JSON.stringify(map,null,'\t'));
 await plugin.add(paper('format-map-c'),'',false,signal);expect(plugin.state.autoMapPath).toBe(path);expect(JSON.parse(await readFile(join(root,path),'utf8')).nodes).toHaveLength(3);
 const moved=JSON.parse(await readFile(join(root,path),'utf8'));moved.nodes[0].x+=50;const edited=JSON.stringify(moved);await writeFile(join(root,path),edited);await plugin.add(paper('format-map-d'),'',false,signal);expect(plugin.state.autoMapPath).not.toBe(path);expect(await readFile(join(root,path),'utf8')).toBe(edited);
});

it('offers original acquisition again when a registered PDF disappeared, without treating a public URL as an acquired original',async()=>{
 const p=paper('candidate-original');p.pdfPath='candidate.pdf';p.pdfUrl='https://example.org/paper.pdf';plugin.state.papers=[p];const before=JSON.stringify(p);
 expect(plugin.collectionCandidate({...p,id:'search-result'},true)).toMatchObject({selectable:true});expect(plugin.collectionCandidate(p,true).message).toContain('원문 미확보');
 expect(plugin.collectionCandidate(p,false).selectable).toBe(false);expect(JSON.stringify(p)).toBe(before);
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 fixture');expect(plugin.collectionCandidate(p,true)).toEqual({selectable:false,message:'PASS · 논문과 PDF가 이미 있음'});
 const newPaper=paper('new-candidate');newPaper.pdfUrl='https://example.org/new.pdf';expect(plugin.collectionCandidate(newPaper,true).message).toContain('다운로드 후 확인');newPaper.pdfUrl=null;expect(plugin.collectionCandidate(newPaper,true).message).toContain('PDF 확보 권장');
});

it('updates map PDF badges from real file availability without deleting saved paths or cached originals',async()=>{
 const signal=new AbortController().signal,a=await plugin.add(paper('original-map-a'),'',false,signal);await plugin.add(paper('original-map-b'),'',false,signal);
 a.pdfPath='original-map.pdf';a.pdfIndex={pages:[{page:1,text:'saved original'}]} as any;await writeFile(join(root,a.pdfPath),'%PDF-1.7 original');await plugin.save();
 const path=plugin.state.autoMapPath!;let map=JSON.parse(await readFile(join(root,path),'utf8'));expect(map.nodes.find((x:any)=>x.text?.includes(a.title)).text).toContain('PDF 연결됨');const original=JSON.stringify(a);
 await rename(join(root,a.pdfPath),join(root,'temporarily-moved.pdf'));await plugin.save();expect(plugin.state.autoMapPath).toBe(path);map=JSON.parse(await readFile(join(root,path),'utf8'));const missing=map.nodes.find((x:any)=>x.text?.includes(a.title)).text;expect(missing).toContain('원문 미확보 · 자동 참고 제외');expect(missing).not.toContain('PDF 열기');expect(JSON.stringify(a)).toBe(original);
 await rename(join(root,'temporarily-moved.pdf'),join(root,a.pdfPath));await plugin.save();expect(plugin.state.autoMapPath).toBe(path);map=JSON.parse(await readFile(join(root,path),'utf8'));expect(map.nodes.find((x:any)=>x.text?.includes(a.title)).text).toContain('PDF 연결됨');expect(await readFile(join(root,a.pdfPath),'utf8')).toBe('%PDF-1.7 original');
});

it('distinguishes missing analysis material from deliberate published-abstract-only analysis',()=>{
 const p=paper('scope-missing');p.abstract=null;expect(plugin.analysisScope(p)).toBe('원문·초록 미확보 · 분석할 자료 없음');p.abstract=' ';expect(plugin.analysisScope(p)).toContain('분석할 자료 없음');p.abstract='Published abstract';expect(plugin.analysisScope(p)).toBe('초록만');
});


it('sends only the newly generated context note to Copilot and preserves it if the active editor changes',async()=>{
 const p=paper('copilot'),signal=new AbortController().signal,execute=vi.fn(()=>true),setSelection=vi.fn();
 const app=plugin.app as any;app.commands={commands:{'copilot:add-selection-to-chat-context':{}},executeCommandById:execute};
 let activePath='',body='';app.workspace.openLinkText=async(path:string)=>{activePath=path;body=await readFile(join(root,path),'utf8');};
 app.workspace.getActiveViewOfType=()=>({file:{path:activePath},editor:{getValue:()=>body,offsetToPos:(offset:number)=>({line:4,ch:offset}),setSelection}});
 const path=await plugin.connectCopilotContext(p,'spatial memory',signal);expect(execute).toHaveBeenCalledOnce();expect(setSelection).toHaveBeenCalledOnce();expect(body).toContain('spatial memory');expect(path).toBe(activePath);
 execute.mockClear();setSelection.mockClear();app.workspace.getActiveViewOfType=()=>({file:{path:'unrelated-user-note.md'},editor:{getValue:()=> 'PRIVATE WRONG NOTE',setSelection}});
 await expect(plugin.connectCopilotContext(p,'spatial memory',signal)).rejects.toThrow('현재 편집 화면');expect(execute).not.toHaveBeenCalled();expect(setSelection).not.toHaveBeenCalled();expect(await readFile(join(root,activePath),'utf8')).toContain('spatial memory');
});
it('keeps Copilot context notes when a command declines and does not execute after cancellation',async()=>{
 const p=paper('copilot-failure'),execute=vi.fn(()=>false),app=plugin.app as any;app.commands={commands:{'copilot:add-selection-to-chat-context':{}},executeCommandById:execute};let path='';const controller=new AbortController();
 app.workspace.openLinkText=async(value:string)=>{path=value;};app.workspace.getActiveViewOfType=()=>({file:{path},editor:{getValue:()=> 'context',offsetToPos:()=>({line:1,ch:0}),setSelection:vi.fn()}});
 await expect(plugin.connectCopilotContext(p,'memory',new AbortController().signal)).rejects.toThrow('명령이 실행되지');expect(await readFile(join(root,path),'utf8')).toContain('memory');
 execute.mockClear();app.workspace.openLinkText=async(value:string)=>{path=value;controller.abort();};await expect(plugin.connectCopilotContext(p,'memory',controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(execute).not.toHaveBeenCalled();
});

it('activates a standalone reader only for the exact registered PDF and preserves unrelated file views',async()=>{
 const p=paper('native-reader');p.pdfPath='논문/원문.pdf';plugin.state.papers=[p];
 const setViewState=vi.fn().mockResolvedValue(undefined);const leaf={view:{getState:()=>({file:p.pdfPath})},setViewState};
 await plugin.readPdfLeaf(leaf as any);expect(setViewState).toHaveBeenCalledWith({type:'paper-loom-reader',state:{paperId:p.id},active:true});expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
 setViewState.mockClear();leaf.view.getState=()=>({file:'다른 논문.pdf'});await plugin.readPdfLeaf(leaf as any);expect(setViewState).not.toHaveBeenCalled();
});
it('repairs generated equation notes without changing original turns or overwriting edited notes',async()=>{
 const p=paper('math-format');p.notePath='paper.md';plugin.state.papers=[p];const text=String.raw`확산 \(\sigma\), 단위 \(\mathrm{m}/\sqrt{\mathrm{s}}\).`;
 const chat={id:'math-chat',paperId:p.id,title:'Figure 설명',turns:[{role:'assistant' as const,text,at:'2026-10-02'}],path:'대화.md'};plugin.state.chats=[chat];
 const old=chatMarkdown(chat,p,'callout',false);await writeFile(join(root,chat.path),old);await plugin.repairManagedLinks(new AbortController().signal);
 const fixed=await readFile(join(root,chat.path),'utf8');expect(fixed).toContain(String.raw`$\sigma$`);expect(chat.turns[0].text).toBe(text);
 const backups=(await readdir(root)).filter(name=>name.includes('보존'));expect(backups).toHaveLength(1);expect(await readFile(join(root,backups[0]),'utf8')).toBe(old);
 await plugin.repairManagedLinks(new AbortController().signal);expect((await readdir(root)).filter(name=>name.includes('보존'))).toEqual(backups);
 await writeFile(join(root,chat.path),old+'\n사용자 메모');await plugin.repairManagedLinks(new AbortController().signal);expect(await readFile(join(root,chat.path),'utf8')).toBe(old+'\n사용자 메모');
});
it('fills only missing Moonlight metadata and keeps the paper ID, PDF and user notes',async()=>{
 const {findPublishedMetadata}=await import('./published-metadata');
 let p=paper('moonlight-record');p.source='Moonlight import';p.doi=null;p.abstract=null;p.authors=[];p.year=0;p.pdfIndex={hash:'original',pages:[{page:1,text:p.title}],totalPages:1,truncated:false};
 p=await plugin.add(p,'',false,new AbortController().signal);
 const id=p.id,notePath=p.notePath!;await writeFile(join(root,notePath),'사용자가 작성한 메모');
 vi.mocked(findPublishedMetadata).mockResolvedValueOnce({paper:{...paper('public-record'),researchKeywords:['theta coherence'],topics:['Neuroscience']},sourceUrl:'https://api.crossref.org/works/10.1234/public-record',matchedBy:'pdf-title'});
 await plugin.fillPaperMetadata(p,new AbortController().signal);
 expect(p.researchKeywords).toContain('theta coherence');expect(p.topics).toContain('Neuroscience');expect(p.id).toBe(id);expect(p.doi).toBe('10.1234/public-record');expect(p.authors).toEqual(['Kim']);expect(p.abstract).toBe('Spatial memory circuits');expect(p.pdfIndex?.hash).toBe('original');expect(await readFile(join(root,notePath),'utf8')).toBe('사용자가 작성한 메모');expect(p.abstractSource?.path).toBeTruthy();
 vi.mocked(findPublishedMetadata).mockResolvedValue(null);
});
it('saves actual AI counts returned by the provider rather than estimating from prompt characters',async()=>{
 askMock.mockImplementationOnce(async(config:any)=>{await config.onUsage({input:150,output:30,cached:50,cacheWrite:0,total:180});return 'answer';});
 expect(await plugin.ai('short question',new AbortController().signal)).toBe('answer');
 expect(plugin.state.aiUsage?.totals).toMatchObject({input:150,output:30,cached:50,total:180,requests:1});
 const saved=JSON.parse(await readFile(join(root,'data.json'),'utf8'));expect(saved.aiUsage.totals.total).toBe(180);
});

it('filters missing PDFs by actual file availability, including deleted files and public URLs, and removes a newly linked original',async()=>{
 const present=paper('filter-present'),gone=paper('filter-gone'),urlOnly=paper('filter-url');
 present.title='Memory present';gone.title='Memory gone';urlOnly.title='Other candidate';urlOnly.abstract=null;
 present.pdfPath='present.pdf';gone.pdfPath='gone.pdf';urlOnly.pdfUrl='https://example.org/free.pdf';
 plugin.state.papers=[present,gone,urlOnly];await writeFile(join(root,present.pdfPath),'%PDF-1.7 fixture');
 expect(plugin.searchAvailableLibrary('',false,true).map(x=>x.paper.id)).toEqual([gone.id,urlOnly.id]);
 expect(plugin.searchAvailableLibrary('Memory',false,true).map(x=>x.paper.id)).toEqual([gone.id]);
 expect(plugin.searchAvailableLibrary('',true).map(x=>x.paper.id)).toEqual([present.id]);
 expect(plugin.searchAvailableLibrary('')).toHaveLength(3);expect(gone.pdfPath).toBe('gone.pdf');
 await writeFile(join(root,gone.pdfPath),'%PDF-1.7 restored');
 expect(plugin.searchAvailableLibrary('',false,true).map(x=>x.paper.id)).toEqual([urlOnly.id]);
});

it.each(['matched','unverified','mismatch'] as const)('stages a browser download and only auto-attaches a verified paper (%s)',async status=>{
 const {FileSystemAdapter}=await import('obsidian');const adapter=plugin.app.vault.adapter as any;Object.setPrototypeOf(adapter,FileSystemAdapter.prototype);adapter.getBasePath=()=>root;adapter.readBinary=async(path:string)=>{const b=await readFile(join(root,path));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
 const record=await plugin.add(paper('browser-'+status),'',false,new AbortController().signal);
 let options:any;vi.spyOn(plugin.publisherBrowser,'open').mockImplementation(async value=>{options=value;});
 const tasks:((signal:AbortSignal)=>Promise<void>)[]=[];vi.spyOn(plugin,'queuePdf').mockImplementation(work=>{tasks.push(work);});
 const bytes=Buffer.from('%PDF-1.7 browser pipeline fixture'),hash=createHash('sha256').update(bytes).digest('hex');
 vi.spyOn(plugin,'inspectPdf').mockResolvedValue({status,method:status==='matched'?'doi':'none',reason:'fixture identity',hash,detectedDois:[]});const analysis=vi.spyOn(plugin,'analyzeUploadedPdf').mockResolvedValue();
 const discover=vi.spyOn(supplements,'discoverSupplementaryMaterials').mockResolvedValue({items:[],checked:true});
 await plugin.openPaperDownload(record);expect(options.url).toBe(record.url);expect(options.maxBytes()).toBe(plugin.pdfByteLimit());
 const temp=await mkdtemp(join(options.directory,'접수-')),download=join(temp,'Human paper title.pdf');await writeFile(download,bytes);
 await options.onComplete(download,temp);expect(record.browserDownloadsPending?.[0]?.path).toContain('다운로드 대기');expect(record.pdfPath).toBeUndefined();expect(tasks).toHaveLength(1);
 await tasks[0](new AbortController().signal);
 if(status==='matched'){expect(record.pdfPath).toContain(record.title+'.pdf');expect(await readFile(join(root,record.pdfPath!))).toEqual(bytes);expect(record.browserDownloadsPending).toEqual([]);expect(existsSync(download)).toBe(false);expect(analysis).toHaveBeenCalledTimes(1);}
 else{expect(record.pdfPath).toBeUndefined();expect(existsSync(download)).toBe(true);expect(record.browserDownloadsPending?.[0]?.error).toBe('fixture identity');expect(analysis).not.toHaveBeenCalled();}
 expect(discover).toHaveBeenCalledTimes(status==='matched'?1:0);
});

it('retains a second queued browser PDF when the first PDF for the same paper finishes',async()=>{
 const {FileSystemAdapter}=await import('obsidian'),adapter=plugin.app.vault.adapter as any;Object.setPrototypeOf(adapter,FileSystemAdapter.prototype);adapter.getBasePath=()=>root;adapter.readBinary=async(path:string)=>{const b=await readFile(join(root,path));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
 const record=await plugin.add(paper('browser-multiple'),'',false,new AbortController().signal);let options:any;vi.spyOn(plugin.publisherBrowser,'open').mockImplementation(async value=>{options=value;});
 const tasks:((signal:AbortSignal)=>Promise<void>)[]=[];vi.spyOn(plugin,'queuePdf').mockImplementation(work=>{tasks.push(work);});const bytes=Buffer.from('%PDF-1.7 multiple browser fixture');
 vi.spyOn(plugin,'inspectPdf').mockResolvedValue({status:'matched',method:'doi',reason:'same paper',hash:createHash('sha256').update(bytes).digest('hex'),detectedDois:[]});vi.spyOn(plugin,'analyzeUploadedPdf').mockResolvedValue();
 const discover=vi.spyOn(supplements,'discoverSupplementaryMaterials').mockResolvedValue({items:[],checked:true});
 await plugin.openPaperDownload(record);const paths=[];for(let i=0;i<2;i++){const dir=await mkdtemp(join(options.directory,'접수-')),path=join(dir,'Paper.pdf');await writeFile(path,bytes);paths.push(path);await options.onComplete(path,dir);}
 expect(record.browserDownloadsPending).toHaveLength(2);await tasks[0](new AbortController().signal);expect(record.browserDownloadsPending).toHaveLength(1);expect(record.browserDownloadsPending![0].path).toContain(basename(dirname(paths[1])));expect(existsSync(paths[1])).toBe(true);expect(existsSync(paths[0])).toBe(false);
 const originalPath=record.pdfPath;record.summary='Keep existing summary';const attach=vi.spyOn(plugin,'attachPdf');await writeFile(paths[1],Buffer.from('%PDF-1.7 same DOI with a changed publisher watermark'));
 await tasks[1](new AbortController().signal);expect(record.pdfPath).toBe(originalPath);expect(record.summary).toBe('Keep existing summary');expect(attach).not.toHaveBeenCalled();expect(plugin.analyzeUploadedPdf).toHaveBeenCalledTimes(1);expect(record.browserDownloadsPending).toEqual([]);expect(existsSync(paths[1])).toBe(false);expect(plugin.status).toContain('PASS');
 expect(discover).toHaveBeenCalledOnce();
});

it('resumes persisted browser PDFs once, skips reviewed files and isolates missing files',async()=>{
 const a=await plugin.add(paper('resume-browser-a'),'',false,new AbortController().signal),b=await plugin.add(paper('resume-browser-b'),'',false,new AbortController().signal);
 a.browserDownloadsPending=[{path:'missing.pdf',temporaryDir:root},{path:'review.pdf',temporaryDir:root,error:'확인 필요'}];b.browserDownloadsPending=[{path:'ready.pdf',temporaryDir:root}];
 const connect=vi.spyOn(plugin,'connectBrowserDownload').mockImplementation(async(record,pending)=>{if(pending.path==='missing.pdf')throw new Error('file missing');record.browserDownloadsPending=record.browserDownloadsPending?.filter(x=>x.path!==pending.path);});
 await plugin.resumeBrowserDownloads(new AbortController().signal);
 expect(connect.mock.calls.map(x=>x[1].path)).toEqual(['missing.pdf','ready.pdf']);expect(a.browserDownloadsPending[0].error).toBe('file missing');expect(b.browserDownloadsPending).toEqual([]);
 await plugin.resumeBrowserDownloads(new AbortController().signal);expect(connect).toHaveBeenCalledTimes(2);
});
it('preserves cancelled browser connection for restart rather than marking it as reviewed',async()=>{
 const record=await plugin.add(paper('resume-browser-cancel'),'',false,new AbortController().signal);record.browserDownloadsPending=[{path:'ready.pdf',temporaryDir:root}];const controller=new AbortController();
 vi.spyOn(plugin,'connectBrowserDownload').mockImplementation(async()=>{controller.abort();controller.signal.throwIfAborted();});
 await expect(plugin.resumeBrowserDownloads(controller.signal)).rejects.toThrow();expect(record.browserDownloadsPending[0].error).toBeUndefined();expect(record.browserDownloadsPending).toHaveLength(1);
});
it.each([0,1])('keeps rejected analysis intact or repairs only source IDs according to the user setting (%s)',async attempts=>{
 const p=paper('source-repair');p.pdfPath='source.pdf';p.pdfIndex={hash:'fixture',totalPages:1,truncated:false,pages:[{page:1,text:'Objects were ambiguously morphed. Neurons responded to morphed objects.'}]};await writeFile(join(root,p.pdfPath),'original PDF bytes');plugin.state.papers=[p];plugin.state.config.provider='local';plugin.state.config.analysisRepairAttempts=attempts;
 const passages=localAnalysisContract(analysisSource(p).text,p.title,'').passages,selected=passages.find(x=>x.text.includes('Objects were'))!.id,correct=passages.find(x=>x.text.includes('Neurons responded'))!.id;
 const raw={threeLines:['질문','방법','결과'],summary:`설명 [근거 ${selected}]`,terms:[{term:'morphed objects',meaning:'변형된 객체',aliases:[],evidenceId:selected}]};askMock.mockResolvedValueOnce(JSON.stringify(raw)).mockResolvedValueOnce(JSON.stringify({fixes:[{index:0,evidenceId:correct}]}));
 if(!attempts){await expect(plugin.analyzeUploadedPdf(p,new AbortController().signal)).rejects.toThrow('용어와 선택한 원문');expect(p.summaryPath).toBeUndefined();expect(askMock).toHaveBeenCalledTimes(1);}
 else{askMock.mockResolvedValueOnce(JSON.stringify({definitions:[{index:0,meaning:'뉴런이 반응한 변형된 객체이다.'}]}));await plugin.analyzeUploadedPdf(p,new AbortController().signal);expect(p.terms?.[0].evidence).toBe('Neurons responded to morphed objects.');expect(p.threeLineSummary).toBe('질문\n방법\n결과');expect(p.summary).toContain('설명');expect(askMock).toHaveBeenCalledTimes(3);expect(p.terms?.[0].meaning).toBe('뉴런이 반응한 변형된 객체이다.');expect(await readFile(join(root,p.summaryPath!),'utf8')).toContain('단어 설명');}
 expect(await readFile(join(root,p.pdfPath),'utf8')).toBe('original PDF bytes');
});
it('does not make a correction request for a term absent from the original source',async()=>{
 const p=paper('source-reject');p.pdfPath='source.pdf';p.pdfIndex={hash:'fixture',totalPages:1,truncated:false,pages:[{page:1,text:'Neurons responded to visual objects.'}]};await writeFile(join(root,p.pdfPath),'original PDF');plugin.state.papers=[p];plugin.state.config.provider='local';
 askMock.mockResolvedValue(JSON.stringify({threeLines:['질문','방법','결과'],summary:'설명',terms:[{term:'invented keyword',meaning:'추정',aliases:[],evidenceId:1}]}));await expect(plugin.analyzeUploadedPdf(p,new AbortController().signal)).rejects.toThrow('용어와 선택한 원문');expect(askMock).toHaveBeenCalledTimes(1);expect(p.summaryPath).toBeUndefined();
});

it('routes a normal remote PDF question through full-source fallback after context rejection',async()=>{
 const p=paper('normal-local-question');p.pdfPath='normal.pdf';await writeFile(join(root,p.pdfPath),'original PDF bytes');p.pdfIndex={hash:'fixture',totalPages:2,pages:[{page:1,text:'Alpha activity increased.'},{page:2,text:'Beta activity decreased.'}],truncated:false};plugin.state.papers=[p];plugin.state.config.provider='remote-mcp';
 askMock.mockImplementation(async (_config,prompt)=>{
  if(prompt.includes('구간별 이전 답변'))return JSON.stringify({answer:'두 결과 [근거 1, 2]'});
  if(prompt.includes('Alpha activity')&&prompt.includes('Beta activity'))throw Error('context_length_exceeded');
  return JSON.stringify({answer:'관찰 [근거 1]'});
 });
 const result=await plugin.ai('두 영역의 결과를 설명',new AbortController().signal,p);expect(result).toContain('Alpha activity increased.');expect(result).toContain('Beta activity decreased.');expect(askMock).toHaveBeenCalledTimes(5);expect(await readFile(join(root,p.pdfPath),'utf8')).toBe('original PDF bytes');
});
it('routes standalone remote terms through full-source fallback without changing existing analysis',async()=>{
 plugin.state.config.sourceOnlyTermDefinitions=false;const p=paper('manual-local-terms');p.pdfPath='manual.pdf';await writeFile(join(root,p.pdfPath),'original PDF bytes');p.pdfIndex={hash:'fixture',totalPages:2,pages:[{page:1,text:'dHPC was inactivated.'},{page:2,text:'vHPC was inactivated.'}],truncated:false};p.summary='Existing summary';p.terms=[{term:'old',meaning:'old',aliases:[],evidence:'old evidence'}];plugin.state.papers=[p];plugin.state.config.provider='remote-mcp';plugin.state.config.analysisTermCount=0;
 askMock.mockImplementation(async (_config,prompt)=>{
  if(prompt.includes('dHPC')&&prompt.includes('vHPC'))throw Error('context_length_exceeded');
  return JSON.stringify({terms:[{term:prompt.includes('dHPC')?'dHPC':'vHPC',meaning:'비활성화한 영역',aliases:[],evidenceId:1}]});
 });
 const terms=await plugin.extractTerms(p,new AbortController().signal);expect(terms.map(t=>t.term)).toEqual(['dHPC','vHPC']);expect(askMock).toHaveBeenCalledTimes(3);expect(p.summary).toBe('Existing summary');expect(p.terms[0].term).toBe('old');expect(await readFile(join(root,p.pdfPath),'utf8')).toBe('original PDF bytes');
 askMock.mockRejectedValue(new Error('timeout'));await expect(plugin.extractTerms(p,new AbortController().signal)).rejects.toThrow('timeout');expect(p.terms[0].term).toBe('old');
});
it('defines local terms from verified quotes only and leaves original analysis untouched on failure',async()=>{
 const p=paper('definitions');p.pdfPath='definitions.pdf';await writeFile(join(root,p.pdfPath),'original bytes');plugin.state.config.provider='remote-mcp';const terms=[{term:'medial PFC',meaning:'wrong previous definition',aliases:['mPFC'],evidence:'The medial PFC (mPFC) was inactivated.'}];p.terms=terms;
 askMock.mockImplementation(async(_config,prompt)=>{expect(prompt).not.toContain('wrong previous definition');return JSON.stringify({definitions:[{index:0,meaning:'이 문장에서 비활성화한 뇌 영역이다.'}]});});
 const fixed=await plugin.verifiedTermDefinitions(p,terms,new AbortController().signal);expect(fixed[0].meaning).toBe('이 문장에서 비활성화한 뇌 영역이다.');expect(fixed[0].evidence).toBe(terms[0].evidence);expect(p.terms).toBe(terms);
 askMock.mockRejectedValue(new Error('timeout'));await expect(plugin.verifiedTermDefinitions(p,terms,new AbortController().signal)).rejects.toThrow('timeout');expect(p.terms).toBe(terms);
});
it('repairs requested chat sentence count before saving and preserves chats if format fails',async()=>{
 const p=await plugin.add(paper('sentence-format'),'memory',false,new AbortController().signal);askMock.mockResolvedValueOnce('첫째입니다. 둘째입니다. 셋째입니다.').mockResolvedValueOnce(JSON.stringify({sentences:['결과입니다.','한계입니다.']}));
 const chat=await plugin.answer(p,'논문 질문','두 문장으로 설명해줘',new AbortController().signal);expect(chat.turns[1].text).toContain('결과입니다. 한계입니다.');expect(askMock).toHaveBeenCalledTimes(2);const original=await readFile(join(root,chat.path!),'utf8');
 askMock.mockResolvedValueOnce('하나입니다. 둘입니다. 셋입니다.').mockResolvedValueOnce(JSON.stringify({sentences:['아직 세 문장입니다. 두 문장입니다.','셋입니다.']}));await expect(plugin.answer(p,'논문 질문','두 문장으로 설명해줘',new AbortController().signal,chat.id)).rejects.toThrow('형식');expect(await readFile(join(root,chat.path!),'utf8')).toBe(original);expect(plugin.state.chats![0].turns).toHaveLength(2);
});

it('persists validated analysis before a definition failure and resumes it without regenerating source',async()=>{
 const p=paper('analysis-resume');p.pdfPath='source.pdf';p.pdfIndex={hash:'fixture',totalPages:1,truncated:false,pages:[{page:1,text:'dHPC was inactivated.'}]};p.summary='previous summary';await writeFile(join(root,p.pdfPath),'original PDF');plugin.state.papers=[p];plugin.state.config.provider='local';
 const evidence=localAnalysisContract(analysisSource(p).text,p.title,'').passages.find(x=>x.text.includes('dHPC'))!.id;
 const answer=JSON.stringify({threeLines:['질문','방법','결과'],summary:`설명 [근거 ${evidence}]`,terms:[{term:'dHPC',meaning:'원래 설명',aliases:[],evidenceId:evidence}]});
 askMock.mockResolvedValueOnce(answer).mockRejectedValueOnce(new Error('definition connection failed'));
 await expect(plugin.analyzeUploadedPdf(p,new AbortController().signal)).rejects.toThrow('definition connection failed');expect(p.summary).toBe('previous summary');expect(p.summaryPath).toBeUndefined();
 const folder=join(root,'.obsidian/plugins/paper-loom');const cache=(await readdir(folder)).find(x=>x.startsWith('analysis-'))!;expect(cache).toBeTruthy();expect(JSON.parse(await readFile(join(folder,cache),'utf8')).completed).toHaveLength(1);
 askMock.mockClear();askMock.mockResolvedValueOnce(JSON.stringify({definitions:[{index:0,meaning:'선택한 문장에서 비활성화한 영역이다.'}]}));
 await plugin.analyzeUploadedPdf(p,new AbortController().signal);expect(askMock).toHaveBeenCalledTimes(1);expect(askMock.mock.calls[0][1]).toContain('이전 AI 설명은 제공하지 않는다');expect(p.summaryPath).toBeTruthy();expect(await readFile(join(root,p.summaryPath!),'utf8')).toContain('선택한 문장에서 비활성화한 영역');expect(existsSync(join(folder,cache))).toBe(false);expect(await readFile(join(root,p.pdfPath),'utf8')).toBe('original PDF');
});

it('deletes one question and its answers from the active conversation, then restores them',async()=>{
 const p=paper('delete-question'),signal=new AbortController().signal;
 plugin.state.papers=[p];
 askMock.mockResolvedValueOnce('First answer').mockResolvedValueOnce('Second answer').mockResolvedValueOnce('Third answer');
 const first=await plugin.answer(p,'논문 질문','First question',signal);
 const second=await plugin.answer(p,'논문 질문','Second question',signal,first.id);
 const third=await plugin.answer(p,'논문 질문','Third question',signal,first.id);
 const deleted=await plugin.deleteQuestion(p,first.id,second.turns[2],signal);
 expect(deleted.turns).toEqual([...first.turns,...third.turns.slice(4)]);
 expect(p.aiConversationText).not.toContain('Second question');
 expect(await readFile(join(root,deleted.path!),'utf8')).not.toContain('Second answer');
 expect((await plugin.undoQuestionEdit(p,first.id,signal)).turns).toEqual(third.turns);
 expect(await readFile(join(root,deleted.path!),'utf8')).toContain('Second answer');
 await expect(plugin.deleteQuestion(p,first.id,second.turns[2],AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});
});
it('keeps the previous answer when a retry fails and replaces only its original exchange on success',async()=>{
 const p=paper('retry-question'),signal=new AbortController().signal;
 plugin.state.papers=[p];
 askMock.mockResolvedValueOnce('Earlier answer').mockResolvedValueOnce('Old answer').mockResolvedValueOnce('Later answer');
 const first=await plugin.answer(p,'논문 질문','Earlier question',signal);
 const second=await plugin.answer(p,'논문 질문','Retry this question',signal,first.id);
 const third=await plugin.answer(p,'논문 질문','Later question',signal,first.id);
 const before=await readFile(join(root,third.path!),'utf8');
 askMock.mockRejectedValueOnce(new Error('Model unavailable'));
 await expect(plugin.answer(p,'논문 질문','Retry this question',signal,third.id,undefined,undefined,false,undefined,[],undefined,second.turns[2])).rejects.toThrow('Model unavailable');
 expect(await readFile(join(root,third.path!),'utf8')).toBe(before);
 askMock.mockResolvedValueOnce('New answer');
 const retried=await plugin.answer(p,'논문 질문','Retry this question',signal,third.id,undefined,undefined,false,undefined,[],undefined,second.turns[2]);
 expect(retried.id).toBe(third.id);
 expect(retried.turns).toHaveLength(third.turns.length);
 expect(retried.turns[3].text).toContain('New answer');
 expect(retried.turns[4]).toEqual(third.turns[4]);
 expect(await readFile(join(root,third.path!),'utf8')).not.toContain('Old answer');
 expect((await plugin.undoQuestionEdit(p,third.id,signal)).turns).toEqual(third.turns);
});
it('routes follow-ups and independent questions without copying old turns to the new topic',async()=>{
 const signal=new AbortController().signal;
 const p=await plugin.add(paper('topic-routing'),'memory',false,signal);
 plugin.state.config.autoTopicChat=true;
 askMock.mockResolvedValueOnce('첫 답변').mockResolvedValueOnce('{"decision":"continue","title":""}').mockResolvedValueOnce('후속 답변')
 .mockResolvedValueOnce('{"decision":"new","title":"별도 연구 질문"}').mockResolvedValueOnce('새 답변');
 const first=await plugin.answer(p,'논문 질문','첫 번째 연구 질문',signal);
 const follow=await plugin.answer(p,'논문 질문','그 이유는?',signal,first.id);
 expect(follow.id).toBe(first.id);
 const other=await plugin.answer(p,'논문 질문','별개의 실험 설계',signal,first.id);
 expect(other.id).not.toBe(first.id);
 expect(other.title).toBe('별도 연구 질문');
 expect(other.turns).toHaveLength(2);
 expect(askMock.mock.calls.at(-1)?.[1]).not.toContain('후속 답변');
 expect(plugin.state.chats?.find(chat=>chat.id===first.id)?.turns).toHaveLength(4);
});

it('reuses a sibling topic twice, reads its history and appends to the same saved file',async()=>{
 const signal=new AbortController().signal;
 const p=await plugin.add(paper('sibling-routing'),'memory',false,signal);
 plugin.state.config.autoTopicChat=true;
 askMock.mockResolvedValueOnce('overview-only').mockResolvedValueOnce('topic-history');
 const summary=await plugin.answer(p,'논문 질문','논문 전체 요약',signal);
 const sw=await plugin.answer(p,'논문 질문','sharp wave란?',signal,'new');
 const answerAtStart=await readFile(join(root,summary.path!),'utf8');
 for(const question of ['SW와 SWR의 차이','SW의 지속 시간']){
  askMock.mockResolvedValueOnce('{"decision":"reuse","target":"1","title":""}').mockResolvedValueOnce('topic reply');
  const reply=await plugin.answer(p,'논문 질문',question,signal,summary.id);
  expect(reply.id).toBe(sw.id);expect(reply.path).toBe(sw.path);
  expect(askMock.mock.calls.at(-1)?.[1]).toContain('topic-history');
  expect(askMock.mock.calls.at(-1)?.[1]).not.toContain('overview-only');
 }
 expect(plugin.state.chats).toHaveLength(2);
 expect(plugin.state.chats?.find(c=>c.id===sw.id)?.turns).toHaveLength(6);
 expect(await readFile(join(root,sw.path!),'utf8')).toContain('SW의 지속 시간');
 expect(await readFile(join(root,summary.path!),'utf8')).toBe(answerAtStart);
 askMock.mockResolvedValueOnce('{"decision":"reuse","target":"unknown","title":""}');
 await expect(plugin.answer(p,'논문 질문','SW?',signal,summary.id)).rejects.toThrow('분류 대상');
 expect(plugin.state.chats).toHaveLength(2);
});

it('keeps partial text across retries and continues the same turn and note',async()=>{
 const {OutputLimitError}=await import('./partial-answer');
 const sig=new AbortController().signal,p=await plugin.add(paper('resume-output'),'test',false,sig);
 askMock.mockImplementationOnce(async c=>{await c.onUsage?.({input:10,output:5,cached:0,cacheWrite:0,total:15});throw new OutputLimitError('처음 부분');});
 const chat=await plugin.answer(p,'논문 질문','질문',sig);
 expect(chat.turns[1].continuation).toBeTruthy();
 expect(await readFile(join(root,chat.path!),'utf8')).toContain('처음 부분');
 askMock.mockRejectedValueOnce(new Error('offline'));
 await expect(plugin.continueAnswer(p,chat.id,1,sig)).rejects.toThrow('offline');
 askMock.mockRejectedValueOnce(new OutputLimitError('중간 부분'));
 const again=await plugin.continueAnswer(p,chat.id,1,sig);
 expect(again.turns[1].continuation).toBeTruthy();
 askMock.mockImplementationOnce(async c=>{await c.onUsage?.({input:20,output:7,cached:0,cacheWrite:0,total:27});return '마지막 부분';});
 const done=await plugin.continueAnswer(p,chat.id,1,sig);
 const persisted=JSON.parse(await readFile(join(root,'data.json'),'utf8'));
 expect(persisted.aiUsage.questions[JSON.stringify(done.turns[1].usageId)].total).toBe(42);
 expect(persisted.aiUsage.papers[JSON.stringify(p.id)].total).toBe(42);
 expect(done.path).toBe(chat.path);expect(done.turns).toHaveLength(2);
 expect(done.turns[1].text).toContain('처음 부분\n\n중간 부분\n\n마지막 부분');
 expect(done.turns[1].continuation).toBeUndefined();
 expect(await readFile(join(root,done.path!),'utf8')).not.toContain('출력 한도에서 중단');
});

it('registers a local PDF by its document title and skips identical bytes under another name', async () => {
    const title = 'Spatial evidence from hippocampal navigation';
    const bytes = '%PDF-1.7 local storage fixture';
    const hash = createHash('sha256').update(bytes).digest('hex');
    const evidence='Hippocampal engrams support navigation and context memory.';
    vi.mocked(indexPdf).mockResolvedValue({ metadataTitle: title, pages: [{ page: 1, text: title+' '+evidence }], totalPages: 1, truncated: false, hash });
    plugin.state.config.autoFindAbstract = false;
    const core=await plugin.add({...paper('core'),importance:'core',tags:['Context-memory'],researchKeywords:['Hippocampal engrams','context memory']},'',false,new AbortController().signal);
    askMock.mockResolvedValueOnce(JSON.stringify({threeLines:'질문\n방법\n결과',summary:'상세 요약 [p.1]',terms:[
        {term:'Hippocampal engrams',meaning:'경험과 연관된 해마의 신경 세포 집단',aliases:[],evidence},
        {term:'context memory',meaning:'맥락 기억',aliases:[],evidence}
    ]}));
    const onConnected=vi.fn((record:ResearchPaper)=>expect(existsSync(join(root,record.pdfPath!))).toBe(true));
    await plugin.registerLocalPdfs([new File([bytes], 'download.pdf'), new File([bytes], 'renamed.pdf')], new AbortController().signal,onConnected);
    expect(plugin.state.papers).toHaveLength(2);
    const record=plugin.state.papers.find(p=>p.title===title)!;
    expect(record).toMatchObject({ title, source: 'Local PDF', importedPdfHash: hash });
    expect(onConnected).toHaveBeenCalledExactlyOnceWith(record);
    expect(record.pdfIndex?.pages[0].text).toContain(title);
    expect(await readFile(join(root, record.pdfPath!), 'utf8')).toBe(bytes);
    expect(plugin.status).toContain('동일 파일 건너뜀 1편');
    expect(plugin.status).toContain('AI 정리 1/1편');
    expect(askMock).toHaveBeenCalledTimes(1);
    expect(record.researchKeywords).toEqual(['Hippocampal engrams','context memory']);
    expect(record.tags).toEqual(['Context-memory']);
    expect(record.suggestedPriority).toMatchObject({paperTitle:core.title,sharedTerms:['Hippocampal engrams','context memory']});
    expect(await readFile(join(root,record.summaryPath!),'utf8')).toContain('단어 설명');
});

it.each(['disconnected','disabled','provider failure'])('keeps imported PDFs and their indexes when automatic analysis is %s',async condition=>{
    const bytes='%PDF-1.7 local storage fixture';
    const hash=createHash('sha256').update(bytes).digest('hex');
    vi.mocked(indexPdf).mockResolvedValue({metadataTitle:'An experiment on learning in a novel arena',pages:[{page:1,text:'Subjects navigated a virtual arena.'}],totalPages:1,truncated:false,hash});
    plugin.state.config.autoFindAbstract=false;
    if(condition==='disconnected')plugin.state.config.model='';
    if(condition==='disabled')plugin.state.config.autoAnalyzePdf=false;
    if(condition==='provider failure')askMock.mockRejectedValueOnce(new Error('AI 연결 실패'));
    await plugin.registerLocalPdfs([new File([bytes],'original.pdf')],new AbortController().signal);
    const [record]=plugin.state.papers;
    expect(record.pdfIndex?.hash).toBe(hash);
    expect(await readFile(join(root,record.pdfPath!),'utf8')).toBe(bytes);
    expect(record.summaryPath).toBeUndefined();
    expect(plugin.status).toContain('원문 연결 1편');
    expect(askMock).toHaveBeenCalledTimes(condition==='provider failure'?1:0);
    if(condition==='provider failure')expect(plugin.status).toContain('AI 정리 확인');
});

it('schedules GitHub updates only while automatic updates are enabled and cancels the pending check',async()=>{
    const {FileSystemAdapter}=await import('obsidian');
    Object.setPrototypeOf(plugin.app.vault.adapter,FileSystemAdapter.prototype);
    plugin.manifest.version='0.0.4';
    vi.useFakeTimers();
    try{
        const check=vi.spyOn(plugin,'checkUpdate').mockResolvedValue(undefined);
        plugin.scheduleUpdate();
        await vi.advanceTimersByTimeAsync(29999);
        expect(check).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(check).toHaveBeenCalledOnce();
        plugin.scheduleUpdate();
        plugin.cancelUpdate();
        await vi.advanceTimersByTimeAsync(30000);
        plugin.state.config.automaticUpdates=false;
        plugin.scheduleUpdate();
        await vi.advanceTimersByTimeAsync(30000);
        expect(check).toHaveBeenCalledOnce();
    }finally{plugin.cancelUpdate();vi.useRealTimers();}
});

it('keeps the current user request after long PDF evidence and app trailer instructions',async()=>{
 const p=paper('long-source-order');
 p.pdfPath='long.pdf';
 p.pdfIndex={hash:'long',pages:[{page:1,text:'Evidence start. '+('Observed values. '.repeat(5100))+'Evidence end.'}],totalPages:1,truncated:false};
 await writeFile(join(root,p.pdfPath),'%PDF-1.7 test');
 plugin.state.config.provider='codex';plugin.state.papers=[p];
 const question='이 지표의 계산과 검정이 어떻게 달라?';
 askMock.mockImplementation(async (...args:unknown[])=>args[5]?JSON.stringify({pages:['PDF p.1'],searches:[],figure:''}):'측정값과 검정 기준을 구분합니다.');
 await plugin.answer(p,'논문 질문',question,new AbortController().signal);
 const [config,prompt]=askMock.mock.calls.at(-1)!;
 expect(config.paperQuestion).toBe(true);
 expect(prompt).toContain('Evidence end.');
 expect(prompt.indexOf('Evidence end.')).toBeLessThan(prompt.lastIndexOf('독립 표본'));
 expect(prompt).toContain('FOLLOW_UPS:');
 expect(prompt).toContain('PAPER_FIGURES:');
 expect(prompt.trim().endsWith(question)).toBe(true);
});
