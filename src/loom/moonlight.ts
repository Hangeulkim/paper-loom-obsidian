import {moonlightCitationCards,type MoonlightCitationCard} from './moonlight-citations';
import { moonlightDomMarkdown } from './moonlight-dom';
import { checkPdf, http } from './network';
export interface MoonlightEntry {title:string;url:string}
export interface MoonlightRecord extends MoonlightEntry {doi:string;pdfUrl?:string;pdf?:ArrayBuffer;sections:Record<string,string>;terms:{term:string;meaning:string}[];citationCards?:Record<string,MoonlightCitationCard[]>;chats:{key:string;title:string;text:string;turns:{role:'user'|'assistant';text:string}[]}[];warnings:string[]}
const HOME='https://www.themoonlight.io/en/library';
const PAPER=/^https:\/\/www\.themoonlight\.io\/paper\/[0-9a-f-]{36}\/?$/i;
interface ReaderFrame {
 url:string;
 executeJavaScript(code:string):Promise<unknown>;
}
function isMoonlightOrigin(address:string):boolean {
 try {return new URL(address).origin==='https://www.themoonlight.io';} catch {return false;}
}
// Identify the rendered PDF reader independently of its deployment path or query parameters.
export async function findMoonlightReader(frames:ReaderFrame[],signal?:AbortSignal):Promise<ReaderFrame|undefined> {
 for(const frame of frames){
  signal?.throwIfAborted();
  if(!isMoonlightOrigin(frame.url))continue;
  const probe = `location.origin === 'https://www.themoonlight.io' &&
    !!document.querySelector('.pdfViewer, #viewerContainer #viewer, [data-page-number] .textLayer') &&
    !!document.querySelector('#toolbarContainer, #toolbarViewer, [data-page-number], [aria-label="With AI"]')`;
  try { if(await moonlightOperation(()=>frame.executeJavaScript(probe),signal))return frame; }
  catch(error){signal?.throwIfAborted();if(!/disposed|destroyed|detached|navigat/i.test(String(error)))throw error;}
 }
}
export function moonlightPdfUrl(src:string):string|undefined {
 try{const frame=new URL(src);if(frame.protocol!=='https:'||frame.hostname!=='www.themoonlight.io')return;const value=frame.searchParams.get('origin')||frame.searchParams.get('file');if(!value)return;const u=new URL(value);if(u.protocol==='https:'&&u.hostname==='moonlight-paper.s3.ap-northeast-2.amazonaws.com'&&u.pathname.endsWith('.pdf'))return u.href;}catch{}return;
}
export function moonlightEntries(values:MoonlightEntry[]):MoonlightEntry[]{const found=new Map<string,MoonlightEntry>();for(const value of values)if(PAPER.test(value.url)&&value.title.trim())found.set(value.url,{title:value.title.trim(),url:value.url});return [...found.values()];}
/** Moonlight's initial discussion list uses a 200-character preview; the selected discussion returns its full title. */
export function moonlightDiscussionTitleMatches(actual:string,expected:string,options:{title:string}[]):boolean {
 if(actual===expected)return true;
 return expected.length===200&&actual.startsWith(expected)&&options.filter(x=>x.title.startsWith(expected)).length===1;
}
export function moonlightOperation<T>(work:()=>Promise<T>,signal?:AbortSignal,timeoutMs=15000):Promise<T>{
 return new Promise<T>((resolve,reject)=>{
  let settled=false;const finish=(error:unknown,value?:T)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);if(error!==null)reject(error);else resolve(value as T);};
  const abort=()=>finish(signal?.reason||new Error('작업을 취소했습니다.'));
  const timer=setTimeout(()=>finish(new Error('문라이트 연결 화면이 응답하지 않았습니다. 저장되지 않은 항목은 다시 시도할 수 있습니다.')),timeoutMs);
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted){abort();return;}
  try{work().then(value=>finish(null,value),error=>finish(error));}catch(error){finish(error);}
 });
}
// This code runs only in a sandboxed Moonlight page and uses rendered DOM, never account tokens or private APIs.
function pageAction(arg:{action:string;value?:string;paperTitle?:string},markdown:typeof moonlightDomMarkdown,citationCards:typeof moonlightCitationCards){
 const docs:Document[]=[document];for(let i=0;i<docs.length&&i<8;i++)for(const frame of Array.from(docs[i].querySelectorAll('iframe'))){try{if(frame.contentDocument&&!docs.includes(frame.contentDocument))docs.push(frame.contentDocument);}catch{}}
 function all<T extends Element=HTMLElement>(selector:string){return docs.flatMap(d=>Array.from(d.querySelectorAll<T>(selector)));}
 const labels=(e:Element)=>[e.getAttribute('aria-label'),e.getAttribute('title'),(e as HTMLElement).innerText].filter(Boolean).join(' ').trim();
 const buttons=()=>all<HTMLElement>('button,[role="button"]');
 const heading=(name:string)=>all<HTMLElement>('h1,h2,h3,h4,[role="heading"]').find(e=>e.innerText.trim()===name);
 const block=(name:string)=>{const h=heading(name);if(!h)return;const section=h.closest('section');if(section)return section;const names=['Keyword Dictionary','3-Line Summary','Summary','Discussion'];let e=h.parentElement;let result:HTMLElement|undefined;for(let i=0;e&&i<8;i++,e=e.parentElement){if(Array.from(e.querySelectorAll<HTMLElement>('h1,h2,h3,h4,[role="heading"]')).some(x=>names.includes(x.innerText.trim())&&x.innerText.trim()!==name))break;if(e.innerText.trim().length>name.length+30&&e.querySelector('button'))result=e;}return result;};
 const chatButton=()=>{const e=block('Discussion');return e&&Array.from(e.querySelectorAll<HTMLButtonElement>('button')).find(x=>!!x.querySelector('svg.lucide-message-circle'));};
 const chatOptions=()=>{const b=chatButton();if(!b)return [];return Array.from(b.parentElement?.querySelectorAll<HTMLButtonElement>('button')||[]).filter(x=>!!x.querySelector('p')&&x.offsetParent!==null);};
 if(arg.action==='citations-state')return {buttons:buttons().filter(e=>e.getAttribute('aria-label')==='Citation Cards'||labels(e)==='Citation Cards').map(e=>({label:labels(e),visible:e.offsetParent!==null,rects:e.getClientRects().length,disabled:e.hasAttribute('disabled')})),tabs:all<HTMLElement>('[role="tab"]').map(e=>({text:e.innerText.trim(),visible:e.offsetParent!==null,rects:e.getClientRects().length,selected:e.getAttribute('aria-selected')}))};
 if(arg.action==='citations-exists')return buttons().some(e=>labels(e)==='Citation Cards');
 if(arg.action==='citations-show'){if(all<HTMLElement>('[role="tab"]').some(e=>e.offsetParent!==null&&/^(Kept|References|Citations) \(/.test(e.innerText.trim().replace(/[\u2066-\u2069]/g,''))))return true;const b=buttons().find(e=>e.getAttribute('aria-label')==='Citation Cards')||buttons().find(e=>labels(e)==='Citation Cards');b?.click();return false;}
 if(arg.action==='citations-tab'){const tab=all<HTMLElement>('[role="tab"]').find(e=>e.innerText.trim().replace(/[\u2066-\u2069]/g,'').startsWith(arg.value+' ('));tab?.click();return !!tab;}
 if(arg.action==='citations-read'){
  const tabText=(e:HTMLElement)=>e.innerText.replace(/[\u2066-\u2069]/g,'').trim();
  const visibleTabs=all<HTMLElement>('[role="tab"]').filter(e=>e.offsetParent!==null);
  const tab=visibleTabs.find(e=>e.getAttribute('aria-selected')==='true'&&tabText(e).startsWith((arg.value||'')+' ('));
  const panel=tab?.getAttribute('aria-controls')?all<HTMLElement>('[role="tabpanel"]').find(e=>e.id===tab.getAttribute('aria-controls')):undefined;
  const counts=visibleTabs.filter(e=>/^(Kept|References|Citations) \(/.test(tabText(e))).map(e=>Number(tabText(e).match(/\((\d+)\)/)?.[1]??-1));
  return {ready:!!panel&&panel.offsetParent!==null&&panel.getAttribute('aria-busy')!=='true'&&counts.some(n=>n>0),count:Number((tab?tabText(tab).match(/\((\d+)\)/)?.[1]:undefined)??-1),cards:panel?citationCards(panel):[]};
 }
 if(arg.action==='terms')return Array.from(block('Keyword Dictionary')?.querySelectorAll<HTMLElement>('.keyword-chip')||[]).map(e=>e.innerText.trim());
 if(arg.action==='term-show'){const e=Array.from(block('Keyword Dictionary')?.querySelectorAll<HTMLElement>('.keyword-chip')||[]).find(x=>x.innerText.trim()===arg.value);if(e){e.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));e.click();}return !!e;}
 if(arg.action==='term-definition'){const e=all<HTMLElement>('[role="tooltip"]').find(x=>x.innerText.trim().startsWith(arg.value||''));return e?.innerText.trim()||'';}
 if(arg.action==='list')return all<HTMLAnchorElement>('a[href*="/paper/"]').map(e=>({url:e.href,title:e.innerText.trim()}));
 if(arg.action==='pages'){const pages=buttons().map(e=>labels(e).match(/pagination item (\d+)/i)?.[1]).filter(Boolean).map(Number);return pages.length?Math.max(...pages):null;}
 if(arg.action==='next'){const next=buttons().find(e=>labels(e).toLowerCase().includes('next page button'));if(!next||next.hasAttribute('disabled')||next.getAttribute('aria-disabled')==='true')return false;next.click();return true;}
 if(arg.action==='sections'){const sections:Record<string,string>={};for(const name of ['Keyword Dictionary','3-Line Summary','Summary']){const e=block(name);if(e){const text=Array.from(e.children).slice(1).map(x=>markdown(x)).join('\n\n').trim();if(text)sections[name]=text;}}const iframe=all<HTMLIFrameElement>('iframe[src*="pdf.html"]')[0];const doi=document.querySelector<HTMLMetaElement>('meta[name="citation_doi"]')?.content||'';const progress=all<HTMLElement>('progress,[role="progressbar"]')[0];const transfer=progress?.getAttribute('aria-valuenow')||progress?.getAttribute('value')||(document.body?.innerText||'').slice(0,250).match(/\d+(?:[.,]\d+)?\s*(?:[kmgt]i?b|%)\s*(?:\/\s*\d+(?:[.,]\d+)?\s*[kmgt]i?b)?/i)?.[0]||'';return {sections,transfer,iframe:iframe?.src||'',doi:doi.replace(/[),.;]+$/,''),viewerReady:buttons().some(x=>/With AI/.test(labels(x)))};}
 if(arg.action==='sections-show'){if(all<HTMLElement>('h1,h2,h3,h4,[role="heading"]').some(e=>e.offsetParent!==null&&['Keyword Dictionary','3-Line Summary','Summary','Discussion'].includes(e.innerText.trim())))return true;const button=buttons().find(e=>e.getAttribute('aria-label')==='With AI')||buttons().find(e=>e.innerText.trim()==='With AI');button?.click();return false;}
 if(arg.action==='expand'){for(const name of ['Keyword Dictionary','3-Line Summary','Summary']){const e=block(name);if(e&&e.children.length===1)heading(name)?.closest('button')?.click();const b=e&&Array.from(e.querySelectorAll<HTMLElement>('button,[role="button"]')).find(x=>/^View all/i.test(labels(x)));b?.click();}return true;}
 const options=()=>chatOptions().map((e,index)=>({index,title:e.querySelectorAll('p')[0]?.innerText.trim()||'',paper:e.querySelectorAll('p')[1]?.innerText.trim()||'',selected:!!e.parentElement?.querySelector('span span')})).filter(x=>x.paper===arg.paperTitle);
 if(arg.action==='chat'){const e=block('Discussion');if(!e)return {title:'',text:'',turns:[],selector:false};const b=chatButton();const turns=Array.from(e.querySelectorAll<HTMLElement>('.ml-reader-content')).filter(x=>!x.parentElement?.closest('.ml-reader-content')).map(x=>({role:x.classList.contains('markdown-body')?'assistant':'user',text:markdown(x)})).filter(x=>x.text);return {title:b?.innerText.trim()||'문라이트 대화',text:turns.map(x=>`## ${x.role==='user'?'사용자':'AI'}\n\n${x.text}`).join('\n\n---\n\n'),turns,selector:!!b};}
 if(arg.action==='chat-menu'){const b=chatButton();if(!b)return false;if(!chatOptions().length)b.click();return true;}
 if(arg.action==='chat-options')return options();
 if(arg.action==='chat-select'){const wanted=JSON.parse(arg.value||'{}');const item=options().find(x=>x.index===wanted.index&&x.title===wanted.title&&x.paper===wanted.paper);if(!item)return false;chatOptions()[item.index].click();return true;}
 return null;
}
export function moonlightScript(action:string,value?:string,paperTitle=''):string {return `(()=>{const moonlightDomMarkdown=${moonlightDomMarkdown.toString()}; const moonlightCitationCards=${moonlightCitationCards.toString()}; return (${pageAction.toString()})(${JSON.stringify({action,value,paperTitle})},moonlightDomMarkdown,moonlightCitationCards);})()`;}
export function configureMoonlightWindow(window:any,owner:any=window){
 const wc=window.webContents;
   // Obsidian routes remote-page navigation to the system browser. Keep this dedicated sandboxed connection and its OAuth popup in one isolated session.
   wc.removeAllListeners('will-navigate');
   wc.removeAllListeners('did-create-window');
   wc.setWindowOpenHandler(({url}:{url:string})=>{if(PAPER.test(url)){void owner.loadURL(url).catch(()=>{});owner.show();owner.focus();return {action:'deny'};}try{const u=new URL(url);if(u.protocol==='https:'&&['www.themoonlight.io','themoonlight.io','accounts.google.com'].includes(u.hostname))return {action:'allow',overrideBrowserWindowOptions:{width:620,height:760,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,partition:'persist:paper-loom-moonlight'}}};}catch{}return {action:'deny'};});
   wc.on('will-navigate',(event:any,url:string)=>{try{const u=new URL(url);if(u.protocol!=='https:'||!['www.themoonlight.io','themoonlight.io','accounts.google.com'].includes(u.hostname))event.preventDefault();}catch{event.preventDefault();}});
   wc.on('did-create-window',(child:any)=>{configureMoonlightWindow(child,owner);child.webContents.on('did-navigate',(_event:any,url:string)=>{try{if(['www.themoonlight.io','themoonlight.io'].includes(new URL(url).hostname)){void owner.loadURL(PAPER.test(url)?url:HOME).catch(()=>{});owner.show();owner.focus();}}catch{}});});
}
export class MoonlightClient {
 private win:any;
 private activeSignal?:AbortSignal;
 private paperTitle='';
 close(){if(this.win&&!this.win.isDestroyed())this.win.close();this.win=undefined;}
 async connect(){
  if(this.win&&!this.win.isDestroyed()){this.win.show();this.win.focus();return;}
  let remote:any;try{remote=require('@electron/remote');}catch{remote=require('electron').remote;}
  if(!remote?.BrowserWindow)throw new Error('이 Obsidian 버전에서 문라이트 연결 창을 열지 못했습니다.');
  const win=this.win=new remote.BrowserWindow({width:1200,height:850,title:'Paper Loom · 문라이트 연결',webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,partition:'persist:paper-loom-moonlight'}});
  configureMoonlightWindow(win);

  win.webContents.session.setPermissionRequestHandler((_wc:any,_permission:string,callback:(allowed:boolean)=>void)=>callback(false));
  win.on('closed',()=>{if(this.win===win)this.win=undefined;});await moonlightOperation(()=>win.loadURL(HOME));configureMoonlightWindow(win);
 }
 private ensure(){if(!this.win||this.win.isDestroyed())throw new Error('먼저 문라이트 연결 창을 여세요.');const url=new URL(this.win.webContents.getURL());if(!['www.themoonlight.io','themoonlight.io'].includes(url.hostname))throw new Error('문라이트 로그인을 완료하세요.');return this.win;}
 private async action<T>(action:string,value?:string):Promise<T>{
  const win=this.ensure(),code=moonlightScript(action,value,this.paperTitle);
  if(!['list','next'].includes(action)){
   const root=win.webContents.mainFrame;
   const frame=await findMoonlightReader((root.framesInSubtree||root.frames).filter((f:ReaderFrame)=>f!==root),this.activeSignal);
   if(frame){const result=await moonlightOperation<any>(()=>frame.executeJavaScript(code),this.activeSignal);if(action==='sections')result.iframe=frame.url;return result;}
  }
  return moonlightOperation<T>(()=>win.webContents.executeJavaScriptInIsolatedWorld(1001,[{code}]),this.activeSignal);
 }
 private async pause(signal:AbortSignal){await new Promise<void>((resolve,reject)=>{const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);};const abort=()=>{done();reject(signal.reason||new Error('취소'));};const timer=setTimeout(()=>{done();resolve();},400);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});}
 async inspectDisplayed(signal:AbortSignal):Promise<string>{
  this.activeSignal=signal;signal.throwIfAborted();
  const data=await this.action<{sections:Record<string,string>;iframe:string;viewerReady:boolean}>('sections');
  const chat=await this.action<{turns:{text:string}[];selector:boolean}>('chat');
  const citations=await this.action('citations-state');
  return `현재 문라이트 화면 · PDF 주소 ${moonlightPdfUrl(data.iframe)?'확인':'미확인'} · AI 메뉴 ${data.viewerReady?'확인':'미확인'} · ${['Keyword Dictionary','3-Line Summary','Summary'].map(name=>`${name} ${data.sections[name]?.length||0}자`).join(' · ')} · 대화 선택 ${chat.selector?'확인':'미확인'} · 메시지 ${chat.turns.length}개 · 인용 패널 상태 ${JSON.stringify(citations)}`;
 }
 private async wait<T>(read:()=>Promise<T>,ready:(value:T)=>boolean,signal:AbortSignal,progress?:(value:T)=>string|undefined):Promise<T>{
  let lastProgress='',unchanged=0;
  for(let attempts=0;unchanged<75&&attempts<1500;attempts++){
   signal.throwIfAborted();const value=await read();if(ready(value))return value;
   const next=progress?.(value);if(next&&next!==lastProgress){lastProgress=next;unchanged=0;}else unchanged++;
   await this.pause(signal);
  }
  throw new Error('문라이트 화면 준비를 확인하지 못했습니다.'+(lastProgress?' 마지막 다운로드 진행: '+lastProgress:' 화면 내용이 30초 동안 준비되지 않았습니다.'));
 }
 async library(signal:AbortSignal):Promise<MoonlightEntry[]>{
  this.activeSignal=signal;const win=this.ensure();await moonlightOperation(()=>win.loadURL(HOME),signal);const all=new Map<string,MoonlightEntry>();let signature='';
  const pageCount=await this.wait(()=>this.action<number|null>('pages'),n=>n!==null&&Number.isSafeInteger(n)&&n>0,signal);if(pageCount===null)throw new Error('목록의 페이지 수를 확인하지 못했습니다.');const visited=new Set<string>();
  for(let page=0;page<pageCount;page++){
   const rows=await this.wait(()=>this.action<MoonlightEntry[]>('list'),x=>moonlightEntries(x).length>0&&moonlightEntries(x).map(p=>p.url).join('|')!==signature,signal);
   const entries=moonlightEntries(rows);signature=entries.map(x=>x.url).join('|');if(visited.has(signature))throw new Error('문라이트가 이전 목록 페이지를 다시 반환했습니다. 반복 조회를 중단했습니다.');visited.add(signature);for(const e of entries)all.set(e.url,e);
   if(!await this.action<boolean>('next'))return [...all.values()];
  }throw new Error('문라이트 목록의 페이지 수가 조회 도중 변경됐습니다. 다시 가져오면 기존 논문은 건너뜁니다.');
 }
 async citations(entry:MoonlightEntry,signal:AbortSignal):Promise<Record<string,MoonlightCitationCard[]>> {
  if(!PAPER.test(entry.url))throw new Error('문라이트 논문 주소를 확인하세요.');this.activeSignal=signal;this.paperTitle=entry.title;const win=this.ensure();signal.throwIfAborted();if(win.webContents?.getURL?.()!==entry.url)await moonlightOperation(()=>win.loadURL(entry.url),signal);
  await this.wait(()=>this.action<boolean>('citations-show'),Boolean,signal).catch(async error=>{signal.throwIfAborted();const state=await this.action('citations-state').catch(()=>({unavailable:true}));signal.throwIfAborted();throw new Error(`인용 카드 패널 열기 실패: ${error instanceof Error?error.message:String(error)} · 화면 상태 ${JSON.stringify(state)}`);});
  const groups:Record<string,MoonlightCitationCard[]>={};
  for(const name of ['Kept','References','Citations']){
   signal.throwIfAborted();await this.wait(()=>this.action<boolean>('citations-tab',name),Boolean,signal).catch(error=>{signal.throwIfAborted();throw new Error(`${name} 탭 선택 실패: ${error instanceof Error?error.message:String(error)}`);});
   const data=await this.wait(()=>this.action<{ready:boolean;count:number;cards:MoonlightCitationCard[]}>('citations-read',name),x=>x.ready&&x.count>=0&&x.cards.length===x.count,signal).catch(error=>{signal.throwIfAborted();throw new Error(`${name} 카드 표시 미완료: ${error instanceof Error?error.message:String(error)}`);});groups[name]=data.cards;
  }
  return groups;
 }
 async paper(entry:MoonlightEntry,signal:AbortSignal,pdfByteLimit=Infinity,downloadPdf=true):Promise<MoonlightRecord>{
  if(!PAPER.test(entry.url))throw new Error('문라이트 논문 주소를 확인하세요.');this.activeSignal=signal;this.paperTitle=entry.title;const win=this.ensure();signal.throwIfAborted();await moonlightOperation(()=>win.loadURL(entry.url),signal);
  const data=await this.wait(()=>this.action<{sections:Record<string,string>;iframe:string;doi:string;viewerReady:boolean;transfer?:string}>('sections'),x=>Object.keys(x.sections).length>0||!!x.iframe&&x.viewerReady,signal,x=>x.transfer);
  await this.wait(()=>this.action<boolean>('sections-show'),Boolean,signal);
  await this.action('expand');
  // With AI appears before saved summaries finish loading. Wait for their content separately, retaining partial imports on timeout.
  let sectionWarning='';
  try{await this.wait(async()=>{
   const current=await this.action<typeof data>('sections');
   if(Object.keys(current.sections).length<3){
    // The viewer may restore its previous sidebar after the initial render.
    if(await this.action<boolean>('sections-show'))await this.action('expand');
   }
   return current;
  },x=>Object.keys(x.sections).length===3,signal);}catch(error){signal.throwIfAborted();sectionWarning=`정리 로딩 미확인: ${error instanceof Error?error.message:String(error)}`;}
  await this.action('expand');await this.pause(signal);const expanded=await this.action<typeof data>('sections');const record:MoonlightRecord={...entry,doi:expanded.doi,sections:expanded.sections,terms:[],chats:[],warnings:[]};
  if(sectionWarning)record.warnings.push(sectionWarning);
  const terms=await this.action<string[]>('terms');const definitions:string[]=[];
  for(const term of [...new Set(terms)]){signal.throwIfAborted();if(await this.action<boolean>('term-show',term)){await this.pause(signal);const text=await this.action<string>('term-definition',term);if(text.length>term.length+10){definitions.push(text);record.terms.push({term,meaning:text.slice(term.length).trim()});}else{definitions.push(term);record.warnings.push(`용어 정의 미확인: ${term}`);}}}
  if(definitions.length)record.sections['Keyword Dictionary']=definitions.join('\n\n');
  const pdfUrl=moonlightPdfUrl(expanded.iframe||data.iframe);
  if(pdfUrl)record.pdfUrl=pdfUrl;
  if(pdfUrl&&downloadPdf){try{const response=await http(pdfUrl,signal,{limit:pdfByteLimit});if(response.status!==200)throw new Error(`HTTP ${response.status}`);checkPdf(response.bytes);record.pdf=response.bytes.buffer.slice(response.bytes.byteOffset,response.bytes.byteOffset+response.bytes.byteLength) as ArrayBuffer;}catch(e){signal.throwIfAborted();record.warnings.push(`PDF 미확보: ${e instanceof Error?e.message:String(e)} · ${entry.url}`);}}
  else if(!pdfUrl&&downloadPdf)record.warnings.push(`PDF 다운로드 주소 미확인 · ${entry.url}`);
  type Chat={title:string;text:string;turns:{role:'user'|'assistant';text:string}[];selector:boolean};
  const chat=await this.action<Chat>('chat');
  if(chat.selector&&await this.action<boolean>('chat-menu')){
   const options=await this.action<{index:number;title:string;paper:string;selected:boolean}[]>('chat-options');
   for(const item of options){
    signal.throwIfAborted();const previous=await this.action<Chat>('chat');
    if(!await this.action<boolean>('chat-select',JSON.stringify(item))){record.warnings.push(`대화 선택 실패: ${item.title}`);continue;}
    let observed=previous;
    try{const next=await this.wait(async()=>observed=await this.action<Chat>('chat'),x=>moonlightDiscussionTitleMatches(x.title,item.title,options)&&x.turns.length>0&&(item.selected||x.text!==previous.text),signal);record.chats.push({key:JSON.stringify([entry.url,item.title,options.filter(x=>x.title===item.title).indexOf(item)]),title:next.title,text:next.text,turns:next.turns});}
    catch(e){signal.throwIfAborted();record.warnings.push(`대화 로딩 미확인: ${item.title} · 실제 표시 제목: ${JSON.stringify(observed.title)} · 읽은 메시지 ${observed.turns.length}개 · ${observed.title!==item.title?'선택 제목 불일치':!observed.turns.length?'메시지 표시 없음':'선택 전 내용과 동일'}`);}
    await this.action('chat-menu');
   }
  }
  if(await this.action<boolean>('citations-exists')){try{record.citationCards=await this.citations(entry,signal);}catch(error){signal.throwIfAborted();record.warnings.push(`인용 카드 미확보: ${error instanceof Error?error.message:String(error)}`);}}
  for(const name of ['Keyword Dictionary','3-Line Summary','Summary'])if(!record.sections[name])record.warnings.push(`${name} 표시 내용 없음 · ${entry.url}`);
  if(!record.pdf&&!record.chats.length&&!Object.keys(record.sections).length)throw new Error(`가져올 내용이 없습니다. 문라이트 연결 창을 확인하세요.\n화면 확인: PDF 프레임 ${expanded.iframe||data.iframe?'있음':'없음'} · AI 메뉴 ${expanded.viewerReady?'있음':'없음'} · 대화 선택 ${chat.selector?'있음':'없음'}\n${record.warnings.join('\n')}`);return record;
 }
}
