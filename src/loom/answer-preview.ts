import {figureRequests,type FigureRequest} from './figure-question';

const trailers=['FIGURE_PANEL:','FIGURE_MARKS:','PAPER_FIGURES:','FOLLOW_UPS:'];
export function previewBody(text:string):string{
 const body=text.split(/^(?:FIGURE_PANEL|FIGURE_MARKS|PAPER_FIGURES|FOLLOW_UPS):/m,1)[0];
 const start=body.lastIndexOf('\n')+1;
 const tail=body.slice(start);
 return tail&&trailers.some(tag=>tag.startsWith(tail))?body.slice(0,start):body;
}

type Renderers={
 math:(formula:string,display:boolean)=>Promise<HTMLElement>;
 figure:(request:FigureRequest,signal:AbortSignal)=>Promise<{url:string;page:number;fullPage?:boolean}|undefined>;
};

// One pending frame per view. Only completed lines and complete inline spans are committed.
// Untrusted draft text never goes through HTML, vault embeds or Markdown postprocessors.
export function mountPreview(live:HTMLElement,signal:AbortSignal,render:Renderers){
 const doc=live.ownerDocument,win=doc.defaultView!;
 let latest='',shown='',frame:number|undefined,queue=Promise.resolve();
 let block:HTMLElement|undefined,tail:Text|undefined,source='',open='',fenced=false;
 let table:HTMLTableElement|undefined;
 let controller=new AbortController();
 const figures=new Set<string>();
 function dispose(){
  if(frame!==undefined)win.cancelAnimationFrame(frame);
  controller.abort();
 }
 signal.addEventListener('abort',dispose,{once:true});
 function follow(){return live.scrollHeight-live.scrollTop-live.clientHeight<12;}
 function mutate(change:()=>void){
  const bottom=follow();
  change();
  if(bottom)live.scrollTop=live.scrollHeight;
 }
 function math(parent:HTMLElement,raw:string){
  const display=raw.startsWith('$$'),size=display?2:1;
  const slot=doc.createElement('span');
  slot.textContent=raw;
  parent.append(slot);
  const job=controller.signal;
  void render.math(raw.slice(size,-size),display).then(node=>{
   if(!job.aborted&&live.contains(slot))mutate(()=>slot.replaceWith(node));
  }).catch(()=>{/* Keep the original notation when typesetting fails. */});
 }
 function inline(parent:HTMLElement,value:string,complete:boolean){
  let from=0;
  for(const match of value.matchAll(/`[^`\n]+`|\*\*[^*\n]+\*\*|\$\$[\s\S]+?\$\$|(?<![\\$])\$(?!\$)[^$\n]+\$(?!\$)/g)){
   const raw=match[0],at=match.index!;
   parent.append(value.slice(from,at));
   if(raw.startsWith('$'))math(parent,raw);
   else{
    const strong=raw.startsWith('*'),node=doc.createElement(strong?'strong':'code');
    if(strong)inline(node,raw.slice(2,-2),true);
    else node.textContent=raw.slice(1,-1);
    parent.append(node);
   }
   from=at+raw.length;
  }
  if(complete)parent.append(value.slice(from));
  return value.slice(from);
 }
 function thumbnails(row:HTMLElement,line:string){
  for(const request of figureRequests(line)){
   if(figures.has(request.number))continue;
   figures.add(request.number);
   const job=controller.signal;
   const box=doc.createElement('div');
   box.className='pl-stream-figure';
   row.append(box);
   queue=queue.then(async()=>{
    if(job.aborted||!live.contains(box))return;
    const image=await render.figure(request,job);
    if(!image||job.aborted)return;
    const img=doc.createElement('img');
    img.alt=request.label;
    img.src=image.url;
    await img.decode();
    if(!job.aborted&&live.contains(box))mutate(()=>box.append(img,request.label+(image.fullPage?' · 전체 페이지':'')+' · PDF p.'+image.page));
   }).catch(()=>{/* Ambiguous or absent crops stay as ordinary text references. */});
  }
 }
 function add(part:string,done:boolean){
  if(!block){
   block=doc.createElement('div');
   block.className='pl-stream-line';
   live.append(block);
  }
  source+=part;open+=part;
  const displayOpen=!fenced&&source.trimStart().startsWith('$$')&&!source.trimStart().slice(2).includes('$$');
  if(displayOpen&&done){open+='\n';source+='\n';done=false;}
  if(!fenced&&!displayOpen&&!block.dataset.prefix){
   const prefix=open.match(/^(#{1,6}|[-*+])\s+/);
   if(prefix){
    block.classList.add(prefix[1].startsWith('#')?'pl-stream-heading':'pl-stream-bullet');
    open=open.slice(prefix[0].length);
    tail?.remove();tail=undefined;
   }
   if(prefix||!/^([#*+-]{0,6})$/.test(open))block.dataset.prefix='yes';
  }
  const fence=source.trimStart().startsWith('```');
  const cells=!fenced&&source.trim().startsWith('|');
  if(done&&cells&&source.trim().endsWith('|')){
   const values=source.trim().slice(1,-1).split('|');
   if(!table){table=doc.createElement('table');block.before(table);}
   if(!values.every(v=>/^\s*:?-+:?\s*$/.test(v))){
    const tr=table.insertRow();
    for(const value of values)inline(tr.insertCell(),value.trim(),true);
   }
   block.remove();
  }else{
   if(done)table=undefined;
   if(!fenced&&!fence&&!displayOpen&&!cells&&/[\x60*$]/.test(open)){
    const before=open;
    open=inline(block,open,false);
    if(open!==before){tail?.remove();tail=undefined;}
   }
   if(!tail){tail=doc.createTextNode(open);block.append(tail);}
   else if(open.startsWith(tail.data))tail.appendData(open.slice(tail.length));
   else tail.data=open;
   if(done&&!fenced&&!fence&&!displayOpen)thumbnails(block,source);
   if(done&&fence)fenced=!fenced;
  }
  if(done){source=open='';block=tail=undefined;}
 }
 function paint(){
  frame=undefined;
  if(signal.aborted)return;
  const next=previewBody(latest);
  if(next===shown)return;
  mutate(()=>{
   if(!next.startsWith(shown)){
    controller.abort();controller=new AbortController();
    figures.clear();live.replaceChildren();shown=source=open='';table=block=tail=undefined;fenced=false;
   }
   const lines=next.slice(shown.length).split('\n');
   lines.forEach((line,i)=>{if(line||i<lines.length-1)add(line,i<lines.length-1);});
   shown=next;
  });
 }
 return (text:string)=>{
  if(signal.aborted||text===latest)return;
  latest=text;
  if(frame===undefined)frame=win.requestAnimationFrame(paint);
 };
}
