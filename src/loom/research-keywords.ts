import type {ResearchPaper} from './domain';
import {highlightParts} from './search-highlight';
const stop=new Set('a an the and or but of to in on at by for with from this that these those it its is are was were be been being as so than then we our us you your they their them he she his her not no do does did have has had can could will would should may might such also study studies result results method methods paper research analysis'.split(' '));
export const keywordKey=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[-‐‑–—]/g,' ').replace(/\s+/g,' ').trim();
export function validKeyword(s:string){const words=keywordKey(s).match(/[\p{L}\p{N}]+/gu)||[];return words.length>0&&words.some(w=>!stop.has(w)&&w.length>1);}
/** Search queries and explanatory prose are deliberately excluded. */
export function keywordGroups(p:ResearchPaper):string[][]{
 return [...(p.terms||[]).map(t=>[t.term,...(t.aliases||[])]),...(p.researchKeywords||[]).map(k=>[k]),...(p.topics||[]).map(k=>[k])].map(g=>[...new Set(g.map(keywordKey).filter(validKeyword))]).filter(g=>g.length);
}
export function keywordAnalysis(papers:ResearchPaper[]){
 const groups=papers.map(keywordGroups),parent=new Map<string,string>();
 const find=(s:string):string=>{const p=parent.get(s);if(!p){parent.set(s,s);return s;}return p===s?s:(parent.set(s,find(p)),parent.get(s)!);};
 for(const paper of groups)for(const group of paper){for(const name of group)find(name);for(const name of group.slice(1)){const a=find(group[0]),b=find(name);if(a!==b)parent.set(a.localeCompare(b)<0?b:a,a.localeCompare(b)<0?a:b);}}
 const docs=groups.map(gs=>new Set(gs.map(g=>find(g[0])))),df=new Map<string,number>();for(const doc of docs)for(const k of doc)df.set(k,(df.get(k)||0)+1);
 return {vectors:docs.map(doc=>new Map([...doc].map(k=>[k,Math.log(1+papers.length/(df.get(k)||1))]))),names:(index:number,shared:string[])=>[...new Set(groups[index].filter(g=>shared.includes(find(g[0]))).flat())]};
}
export const keywordVectors=(papers:ResearchPaper[])=>keywordAnalysis(papers).vectors;
export function matchedKeywordNames(p:ResearchPaper,shared:string[]):string[]{return [...new Set(keywordGroups(p).filter(g=>g.some(k=>shared.includes(k))).flat())];}
export function keywordOccurs(text:string,keyword:string){return highlightParts(keywordKey(text),[keywordKey(keyword)],true).some(p=>p.match);}
