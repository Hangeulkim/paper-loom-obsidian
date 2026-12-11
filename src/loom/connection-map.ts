import {relationCanvas,type ResearchPaper,type Relation} from './domain';
import {paperNodeId} from '../canvas/layout';
import {searchLibrary,highlightParts} from './library-search';
let mapSequence=0;
/** Clip the line to the card border so its arrowhead stays visible. */
export function connectionEndpoints(a:{x:number;y:number;width:number;height:number},b:{x:number;y:number;width:number;height:number}){
 const ax=a.x+a.width/2,ay=a.y+a.height/2,bx=b.x+b.width/2,by=b.y+b.height/2,dx=bx-ax,dy=by-ay;
 const scale=(n:typeof a)=>1/Math.max(Math.abs(dx)/(n.width/2),Math.abs(dy)/(n.height/2),1);
 const sa=scale(a),sb=scale(b);return {x1:ax+dx*sa,y1:ay+dy*sa,x2:bx-dx*sb,y2:by-dy*sb};
}
export function renderConnectionMap(parent:HTMLElement,papers:ResearchPaper[],relations:Relation[],options:Parameters<typeof relationCanvas>[2],open:(paper:ResearchPaper)=>void){
 const box=parent.createDiv({cls:'pl-form pl-connection-map'});box.createEl('h3',{text:'논문 연결지도'});
 box.createEl('p',{cls:'pl-map-legend',text:'파란 화살표 A → B: A가 B를 참고·인용 · 점선: 출판 정보 대조 후보 · 회색 선: 공통 키워드. 보관함에 등록된 논문 사이의 확인 가능한 연결만 표시합니다.'});
 const form=box.createDiv({cls:'pl-actions pl-map-search-controls'}),label=form.createEl('label',{text:'지도에서 찾기'}),input=label.createEl('input',{type:'search',placeholder:'제목 · DOI · 용어 · 내용'});
 input.setAttribute('aria-label','연결지도 검색');
 const info=box.createEl('p',{text:'검색하면 일치하는 논문을 강조합니다. 제목 옆에서 논문을 열거나 지도에서 위치를 찾을 수 있습니다.'});info.setAttribute('role','status');
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.classList.add('pl-map-svg');svg.setAttribute('aria-label','검색 가능한 논문 연결지도');box.append(svg);
 const data=relationCanvas(papers,relations,options),byNode=new Map(papers.map(p=>[paperNodeId(p),p])),nodes=new Map(data.nodes.map(n=>[n.id,n]));
 const nodeEls=new Map<string,SVGGElement>(),edgeEls:{el:SVGLineElement;from:string;to:string}[]=[];
 let view={x:0,y:0,w:1200,h:700};
 const apply=()=>svg.setAttribute('viewBox',`${view.x} ${view.y} ${view.w} ${view.h}`);
 const fit=(items= data.nodes)=>{if(!items.length){apply();return;}const left=Math.min(...items.map(n=>n.x)),top=Math.min(...items.map(n=>n.y)),right=Math.max(...items.map(n=>n.x+n.width)),bottom=Math.max(...items.map(n=>n.y+n.height));view={x:left-100,y:top-100,w:Math.max(700,right-left+200),h:Math.max(400,bottom-top+200)};apply();};
 const element=<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>,host:SVGElement=svg)=>{const el=document.createElementNS(svg.namespaceURI,tag) as SVGElementTagNameMap[K];for(const [k,v]of Object.entries(attrs))el.setAttribute(k,String(v));host.appendChild(el);return el;};
 const defs=element('defs',{}),prefix=`pl-map-${++mapSequence}`;
 for(const [kind,color]of [['citation','#60a5fa'],['other','#a2a3a6']]){const marker=element('marker',{id:`${prefix}-${kind}`,viewBox:'0 0 10 10',refX:10,refY:5,markerWidth:10,markerHeight:10,orient:'auto',markerUnits:'userSpaceOnUse'},defs);element('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:color},marker);}
 for(const e of data.edges){const a=nodes.get(e.fromNode),b=nodes.get(e.toNode);if(!a||!b)continue;const citation=e.label?.startsWith('인용'),candidate=citation&&e.label==='인용 후보';
  const line=element('line',{...connectionEndpoints(a,b),class:`pl-map-edge${citation?' is-citation':''}${candidate?' is-candidate':''}`,'vector-effect':'non-scaling-stroke',...(e.toEnd==='arrow'?{'marker-end':`url(#${prefix}-${citation?'citation':'other'})`}:{})});const title=element('title',{},line);title.textContent=`${byNode.get(a.id)?.title} ${e.toEnd==='arrow'?'→':'↔'} ${byNode.get(b.id)?.title} · ${e.label||'논문 연결'}`;edgeEls.push({el:line,from:a.id,to:b.id});}
 const focus=(id:string)=>{const n=nodes.get(id);if(!n)return;fit([n]);svg.scrollIntoView({block:'nearest'});for(const [key,el]of nodeEls)el.classList.toggle('is-selected',key===id);};
 for(const n of data.nodes){const paper=byNode.get(n.id);if(!paper)continue;const g=element('g',{class:'pl-map-node',tabindex:0,role:'button','aria-label':paper.title});nodeEls.set(n.id,g);element('rect',{x:n.x,y:n.y,width:n.width,height:n.height,rx:18,'vector-effect':'non-scaling-stroke'},g);const title=element('title',{},g);title.textContent=paper.title;
  const foreign=element('foreignObject',{x:n.x+22,y:n.y+20,width:Math.max(1,n.width-44),height:Math.max(1,n.height-40)},g),caption=document.createElement('div');caption.className='pl-map-caption';caption.textContent=paper.title;foreign.append(caption);
  const activate=()=>{focus(n.id);selected.empty();selected.createEl('strong',{text:paper.title});const read=selected.createEl('button',{text:'논문 열기'});read.addEventListener('click',()=>open(paper));
   for(const [direction,label]of [['out','이 논문이 참고한 논문'],['in','이 논문을 인용한 논문']]as const){const links=relations.filter(r=>r.kind==='citation'&&(direction==='out'?r.from:r.to)===paper.id),section=selected.createDiv({cls:'pl-map-citations'});section.createEl('span',{text:`${label} · 보관함 ${links.length}편`});for(const r of links){const other=papers.find(p=>p.id===(direction==='out'?r.to:r.from));if(!other)continue;const button=section.createEl('button',{text:`${other.title}${r.status==='candidate'?' · 인용 후보':''}`});button.title=r.reason;button.addEventListener('click',()=>nodeEls.get(paperNodeId(other))?.dispatchEvent(new Event('click')));}}
  };g.addEventListener('click',activate);g.addEventListener('dblclick',()=>open(paper));g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();activate();}});
 }
 const selected=box.createDiv({cls:'pl-actions pl-map-selected'}),results=box.createDiv({cls:'pl-map-results'});
 results.hidden=true;box.insertBefore(results,svg);
 const button=(text:string,action:()=>void)=>{const b=form.createEl('button',{text});b.addEventListener('click',action);};
 const search=()=>{const query=input.value.trim(),hits=query?searchLibrary(papers,query):[],ids=new Set(hits.map(h=>h.paper.id)),matched=data.nodes.filter(n=>ids.has(byNode.get(n.id)?.id||'')),nodeIds=new Set(matched.map(n=>n.id));results.empty();results.hidden=!hits.length;selected.empty();
  for(const [id,g]of nodeEls){g.classList.toggle('is-match',!!query&&nodeIds.has(id));g.classList.toggle('is-dim',!!query&&!nodeIds.has(id));g.classList.remove('is-selected');}
  for(const e of edgeEls)e.el.classList.toggle('is-dim',!!query&&!nodeIds.has(e.from)&&!nodeIds.has(e.to));
  info.textContent=query?`“${query}” · ${hits.length}/${papers.length}편 일치 · 검색은 AI를 사용하지 않습니다.`:'검색하면 일치하는 논문을 강조합니다. 결과의 ‘지도에서 보기’를 누르면 해당 위치로 이동합니다.';
  fit(query&&matched.length?matched:data.nodes);
  for(const hit of hits){
   const card=results.createDiv({cls:'pl-card'}),heading=card.createDiv({cls:'pl-paper-heading'}),title=heading.createEl('h3',{text:hit.paper.title});
   title.title='더블클릭하여 논문 열기';
   title.addEventListener('dblclick',()=>open(hit.paper));
   const read=heading.createEl('button',{text:'열기'});read.setAttribute('aria-label',hit.paper.title+' 열기');read.addEventListener('click',()=>open(hit.paper));
   const node=nodes.get(paperNodeId(hit.paper));
   if(node){const locate=heading.createEl('button',{text:'지도에서 보기'});locate.addEventListener('click',()=>focus(node.id));}
   for(const excerpt of hit.excerpts){const text=card.createEl('p');text.createEl('small',{text:excerpt.source+' · '});for(const part of highlightParts(excerpt.text,hit.terms))text.createEl(part.match?'mark':'span',{text:part.text});}
  }
 };
 button('지도 검색',search);button('전체 보기',()=>fit());button('확대',()=>{view={x:view.x+view.w*.15,y:view.y+view.h*.15,w:view.w*.7,h:view.h*.7};apply();});button('축소',()=>{view={x:view.x-view.w*.2,y:view.y-view.h*.2,w:view.w*1.4,h:view.h*1.4};apply();});button('검색 지우기',()=>{input.value='';search();});input.addEventListener('keydown',e=>{if(e.key==='Enter')search();});input.addEventListener('search',search);
 let drag:{x:number;y:number;view:typeof view}|undefined;
 svg.addEventListener('pointerdown',e=>{if((e.target as Element).closest('.pl-map-node')||e.button!==0)return;drag={x:e.clientX,y:e.clientY,view:{...view}};svg.setPointerCapture(e.pointerId);});svg.addEventListener('pointermove',e=>{if(!drag)return;const rect=svg.getBoundingClientRect(),scale=Math.max(view.w/rect.width,view.h/rect.height);view.x=drag.view.x-(e.clientX-drag.x)*scale;view.y=drag.view.y-(e.clientY-drag.y)*scale;apply();});const release=()=>{drag=undefined;};svg.addEventListener('pointerup',release);svg.addEventListener('pointercancel',release);svg.addEventListener('lostpointercapture',release);
 fit();return {search,svg};
}
