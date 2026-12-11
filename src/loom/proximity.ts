import type {ResearchPaper} from './domain';
const stop=new Set(['the','and','for','with','from','this','that','were','was','are','our','not','but','have','has','into','using','can','than']);
export const lexicalTokens=(text:string)=>(text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)||[]).filter(t=>!stop.has(t));
export {keywordVectors as paperVectors} from "./research-keywords";
import {keywordVectors as paperVectors} from "./research-keywords";
export function cosine(a:Map<string,number>,b:Map<string,number>):number{let dot=0;for(const [word,n] of a)dot+=n*(b.get(word)||0);const norm=(v:Map<string,number>)=>Math.sqrt([...v.values()].reduce((s,n)=>s+n*n,0));return dot/(norm(a)*norm(b)||1);}
/** Deterministic, bounded local similarity layout. No AI or external data transfer. */
export function proximityLayout(papers:ResearchPaper[],width=420,height=320,columnGap=240,rowGap=240):Map<string,{x:number;y:number}>{
 const n=papers.length;if(!n)return new Map();
 const vectors=paperVectors(papers),base=Math.max(width+columnGap,height+rowGap),points=papers.map((_,i)=>{const angle=i*2.399963229728653,radius=base*Math.sqrt(i);return {x:Math.cos(angle)*radius,y:Math.sin(angle)*radius};});
 const pairs:{i:number;j:number;score:number}[]=[];
 for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const score=cosine(vectors[i],vectors[j]);if(score>=0.08)pairs.push({i,j,score});}
 // Start strongly related components together so disconnected topics do not
 // interleave when rectangles are separated after the force simulation.
 const parent=Array.from({length:n},(_,i)=>i),find=(i:number):number=>parent[i]===i?i:(parent[i]=find(parent[i]));
 for(const {i,j,score} of pairs)if(score>=0.35)parent[find(j)]=find(i);
 const groups=new Map<number,number[]>();for(let i=0;i<n;i++){const key=find(i);groups.set(key,[...(groups.get(key)||[]),i]);}
 let groupIndex=0;const groupSpacing=base*(Math.sqrt(Math.max(...[...groups.values()].map(g=>g.length)))+1);
 for(const group of groups.values()){const angle=groupIndex*2.399963229728653,radius=groupSpacing*Math.sqrt(groupIndex++);group.forEach((i,k)=>{const a=k*2.399963229728653,r=base*Math.sqrt(k);points[i]={x:Math.cos(angle)*radius+Math.cos(a)*r,y:Math.sin(angle)*radius+Math.sin(a)*r};});}
 for(let step=0;step<160;step++){
  const force=points.map(()=>({x:0,y:0}));
  for(const {i,j,score} of pairs){const dx=points[j].x-points[i].x,dy=points[j].y-points[i].y,d=Math.hypot(dx,dy)||1,target=base/Math.pow(Math.max(score,0.08),0.65),pull=(d-target)*score*score*0.15;force[i].x+=dx/d*pull;force[i].y+=dy/d*pull;force[j].x-=dx/d*pull;force[j].y-=dy/d*pull;}
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){let dx=points[j].x-points[i].x,dy=points[j].y-points[i].y;const d=Math.hypot(dx,dy)||1;if(d<base){if(!dx&&!dy)dx=1;const push=(base-d)*0.15;force[i].x-=dx/d*push;force[i].y-=dy/d*push;force[j].x+=dx/d*push;force[j].y+=dy/d*push;}}
  const maxStep=base*0.08*(1-step/180);for(let i=0;i<n;i++){const f=force[i],length=Math.hypot(f.x,f.y),scale=length>maxStep?maxStep/length:1;points[i].x+=f.x*scale;points[i].y+=f.y*scale;}
 }
 // Place every rectangle without overlaps, retaining the nearest available
 // position to the similarity solution. Finite search: at most n rings.
 const placed:{x:number;y:number}[]=[],sx=width+columnGap,sy=height+rowGap;
 const order=papers.map((_,i)=>i).sort((i,j)=>points[i].x-points[j].x||points[i].y-points[j].y);
 for(const i of order){const p=points[i],candidates:{x:number;y:number;distance:number}[]=[];for(let ring=0;ring<=n;ring++){for(let x=-ring;x<=ring;x++)for(let y=-ring;y<=ring;y++){if(Math.max(Math.abs(x),Math.abs(y))!==ring)continue;candidates.push({x:p.x+x*sx,y:p.y+y*sy,distance:Math.hypot(x*sx,y*sy)});}candidates.sort((a,b)=>a.distance-b.distance);const free=candidates.find(c=>placed.every(q=>Math.abs(c.x-q.x)>=sx-0.01||Math.abs(c.y-q.y)>=sy-0.01));if(free){points[i]={x:free.x,y:free.y};placed.push(points[i]);break;}candidates.length=0;}}
 const minX=Math.min(...points.map(p=>p.x)),minY=Math.min(...points.map(p=>p.y));return new Map(papers.map((paper,i)=>[paper.id,{x:Math.round(points[i].x-minX),y:Math.round(points[i].y-minY)}]));
}
