import {mkdtempSync,existsSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
export const PAPER_BROWSER_PARTITION='persist:paper-loom-publisher';
export type PaperDownloadDiagnostic={at:string;phase:string;contentsId?:number;hostIds?:number[];ownerIds?:number[];state?:string};
export function paperBrowserUrl(input:string):string{
 const u=new URL(input);if(u.protocol!=='https:'||u.username||u.password)throw new Error('논문 접속용 HTTPS 주소가 필요합니다.');return u.href;
}
export function browserPdfFilename(title:string):string{const letters=Array.from(title.replace(/[\\/:*?"<>|\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim()||'논문');while(Buffer.byteLength(letters.join(''),'utf8')>240)letters.pop();return letters.join('')+'.pdf';}
export function ownsDownload(contents:any,owners:Set<number>):boolean{const seen=new Set<number>();while(contents&&!seen.has(contents.id)){if(owners.has(contents.id))return true;seen.add(contents.id);contents=contents.hostWebContents;}return false;}
export function removeBrowserDownload(path:string,dir:string){try{if(existsSync(path))unlinkSync(path);rmdirSync(dir);}catch{}}
/** Electron session download events are shared. Capture only the window/popup that was opened for this paper. */
export function capturePaperDownloads(session:any,owners:Set<number>,directory:string,title:string,maxBytes:()=>number,onComplete:(path:string,dir:string)=>Promise<void>,onError:(message:string)=>void,onDiagnostic:(entry:PaperDownloadDiagnostic)=>void=()=>{}){
 const active=new Map<any,{path:string;dir:string}>();let closed=false;
 // Avoid URLs, filenames and errors: signed publisher URLs can contain credentials.
 const diagnostic=(phase:string,contents?:any,state?:string)=>{try{const hostIds:number[]=[],seen=new Set<number>();let host=contents?.hostWebContents;while(host&&!seen.has(host.id)){seen.add(host.id);hostIds.push(host.id);host=host.hostWebContents;}onDiagnostic({at:new Date().toISOString(),phase,contentsId:contents?.id,hostIds,ownerIds:[...owners],state});}catch{}};
 const receive=(_event:any,item:any,contents:any)=>{
  if(closed||!ownsDownload(contents,owners)){diagnostic('ignored',contents,closed?'closed':'unrecognized-owner');return;}
  diagnostic('received',contents);
  if(item.getMimeType()!=='application/pdf'&&!/\.pdf$/i.test(item.getFilename())){diagnostic('rejected',contents,'non-pdf');_event.preventDefault();onError('PDF 파일을 다운로드하세요.');return;}
  let dir:string,path:string;try{dir=mkdtempSync(join(directory,'접수-'));path=join(dir,browserPdfFilename(title));item.setSavePath(path);}catch(e){_event.preventDefault();onError('다운로드 폴더를 준비하지 못했습니다: '+String(e));return;}
  active.set(item,{path,dir});diagnostic('captured',contents);
  const limit=()=>{if(item.getReceivedBytes()>maxBytes()||item.getTotalBytes()>maxBytes())item.cancel();};
  item.on('updated',limit);
  item.once('done',(_done:any,state:string)=>{active.delete(item);item.removeListener('updated',limit);diagnostic('finished',contents,state);
   if(state!=='completed'){removeBrowserDownload(path,dir);onError('PDF 다운로드가 취소되거나 중단됐습니다. 접속 페이지에서 다시 다운로드하세요.');return;}
   void onComplete(path,dir).then(()=>diagnostic('connected',contents)).catch(e=>{diagnostic('connection-failed',contents);onError('받은 PDF는 다운로드 대기 폴더에 보존했습니다: '+String(e));});
  });
  limit();
 };
 session.on('will-download',receive);
 return ()=>{closed=true;diagnostic('disposed');session.removeListener('will-download',receive);for(const item of active.keys())item.cancel();};
}
export class PaperDownloadBrowser{
 private windows=new Set<any>();
 private diagnostics:PaperDownloadDiagnostic[]=[];
 getDownloadDiagnostics(){return this.diagnostics.map(entry=>({...entry,hostIds:entry.hostIds?.slice(),ownerIds:entry.ownerIds?.slice()}));}
 private recordDiagnostic(entry:PaperDownloadDiagnostic){this.diagnostics.push(entry);if(this.diagnostics.length>200)this.diagnostics.shift();}
 close(){for(const win of [...this.windows])if(!win.isDestroyed())win.close();this.windows.clear();}
 async open(options:{title:string;url:string;directory:string;helperPath:string;maxBytes:()=>number;onComplete:(path:string,dir:string)=>Promise<void>;onError:(message:string)=>void}){
  const url=paperBrowserUrl(options.url);let remote:any;try{remote=require('@electron/remote');}catch{remote=require('electron').remote;}
  if(!remote?.BrowserWindow)throw new Error('이 Obsidian 버전에서 내부 다운로드 창을 열지 못했습니다. 접속 링크에서 직접 받은 PDF를 연결하세요.');
  const preferences={nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,partition:PAPER_BROWSER_PARTITION};
  const win=new remote.BrowserWindow({width:1200,height:850,title:'Paper Loom · PDF 받기 · '+options.title,webPreferences:preferences});this.windows.add(win);
  const owners=new Set<number>(),children=new Set<any>();
  const configure=(window:any)=>{const wc=window.webContents;owners.add(wc.id);wc.removeAllListeners('will-navigate');wc.removeAllListeners('did-create-window');
   wc.on('will-navigate',(event:any,next:string)=>{try{paperBrowserUrl(next);}catch{event.preventDefault();}});
   wc.setWindowOpenHandler(({url:next}:{url:string})=>{try{paperBrowserUrl(next);return {action:'allow',overrideBrowserWindowOptions:{width:900,height:760,webPreferences:preferences}};}catch{return {action:'deny'};}});
   wc.on('did-create-window',(child:any)=>{children.add(child);configure(child);const childId=child.webContents.id;child.once('closed',()=>{owners.delete(childId);children.delete(child);});});
  };
  configure(win);win.webContents.session.setPermissionRequestHandler((_wc:any,_permission:string,callback:(allowed:boolean)=>void)=>callback(false));
  this.recordDiagnostic({at:new Date().toISOString(),phase:'opened',ownerIds:[...owners]});
  let capture:any;
  try{capture=remote.require(options.helperPath).startPaperDownloads(win.id,options.directory,options.title,options.maxBytes(),(path:string,dir:string)=>{void options.onComplete(path,dir).catch(error=>options.onError('받은 PDF는 다운로드 대기 폴더에 보존했습니다: '+String(error)));},options.onError,(entry:PaperDownloadDiagnostic)=>this.recordDiagnostic(entry));}
  catch(error){if(!win.isDestroyed())win.close();throw error;}
  const dispose=()=>capture.dispose();
  win.once('closed',()=>{dispose();for(const child of children)if(!child.isDestroyed())child.close();this.windows.delete(win);});
  try{await win.loadURL(url);configure(win);win.show();win.focus();}catch(e){if(!win.isDestroyed())win.close();throw e;}
 }
}
