import {capturePaperDownloads,PaperDownloadDiagnostic} from './paper-browser';

/** Runs in Electron main: setSavePath must execute before will-download returns. */
export function startPaperDownloads(windowId:number,directory:string,title:string,maxBytes:number,onComplete:(path:string,dir:string)=>void,onError:(message:string)=>void,onDiagnostic:(entry:PaperDownloadDiagnostic)=>void){
 const {BrowserWindow}=require('electron');const win=BrowserWindow.fromId(windowId);
 return captureWindowDownloads(win,directory,title,maxBytes,onComplete,onError,onDiagnostic);
}
export function captureWindowDownloads(win:any,directory:string,title:string,maxBytes:number,onComplete:(path:string,dir:string)=>void,onError:(message:string)=>void,onDiagnostic:(entry:PaperDownloadDiagnostic)=>void){
 if(!win||win.isDestroyed())throw new Error('논문 다운로드 창을 찾을 수 없습니다.');
 const owners=new Set<number>([win.webContents.id]),children=new Map<any,()=>void>();let closed=false;
 const register=(window:any)=>{const wc=window.webContents,id=wc.id;owners.add(id);
  const created=(child:any)=>register(child);
  const removed=()=>{owners.delete(id);wc.removeListener('did-create-window',created);children.delete(window);};
  wc.on('did-create-window',created);window.once('closed',removed);children.set(window,()=>{wc.removeListener('did-create-window',created);window.removeListener('closed',removed);});
 };
 register(win);
 const stop=capturePaperDownloads(win.webContents.session,owners,directory,title,()=>maxBytes,async(path,dir)=>{onComplete(path,dir);},onError,entry=>onDiagnostic({...entry,phase:entry.phase==='connected'?'dispatched':entry.phase}));
 const dispose=()=>{if(closed)return;closed=true;stop();win.removeListener('closed',dispose);for(const remove of children.values())remove();children.clear();};
 win.once('closed',dispose);return {dispose};
}
