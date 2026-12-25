const trailers=['FIGURE_PANEL:','FIGURE_MARKS:','PAPER_FIGURES:','FOLLOW_UPS:'];
export function previewBody(text:string):string{
 const body=text.split(/^(?:FIGURE_PANEL|FIGURE_MARKS|PAPER_FIGURES|FOLLOW_UPS):/m,1)[0];
 const start=body.lastIndexOf('\n')+1;
 const tail=body.slice(start);
 return tail&&trailers.some(tag=>tag.startsWith(tail))?body.slice(0,start):body;
}

export function showPreview(live:HTMLElement,text:string){
 const previous=live.textContent??'';
 if(previous===text)return;
 const follow=live.scrollHeight-live.scrollTop-live.clientHeight<12;
 const node=live.firstChild;
 if(node?.nodeType===3&&live.childNodes.length===1&&text.startsWith(previous)){
  (node as Text).appendData(text.slice(previous.length));
 }else live.textContent=text;
 if(follow)live.scrollTop=live.scrollHeight;
}
