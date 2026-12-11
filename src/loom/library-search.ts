import {normalizeTags,tagSearch} from './paper-labels';
import {canonicalDoi,type ResearchPaper} from './domain';
export interface SearchExcerpt {source:string;text:string;page?:number}
export interface LibraryHit {paper:ResearchPaper;score:number;excerpts:SearchExcerpt[];terms:string[]}
export {highlightParts} from './search-highlight';
function escaped(term:string){return term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
function aliasPosition(text:string,term:string){
 if(!/[a-z0-9]/i.test(term))return text.indexOf(term);
 return new RegExp(`(?<![a-z0-9_])${escaped(term)}(?![a-z0-9_])`,'i').exec(text)?.index??-1;
}
function localAliases(paper:ResearchPaper,group:string[],queryWord:string):string[]{
 // Two-letter abbreviations collide with units and unrelated concepts across papers.
 const definedHere=(paper.terms||[]).some(t=>[t.term,...t.aliases].some(n=>group.some(g=>g.length>2&&n.toLowerCase()===g)));
 return group.filter(term=>term===queryWord||! /^[a-z]{1,2}$/.test(term)||definedHere);
}
export function searchLibrary(papers:ResearchPaper[],query:string,pdfOnly=false):LibraryHit[]{
 const {text,tags}=tagSearch(query);
 query=text;
 const literal=query.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 const words=[...new Set(query.trim().split(/\s+/).filter(Boolean))];
 const groups=words.map(word=>{const set=new Set([word.toLowerCase()]);for(const p of papers)for(const term of p.terms||[]){const names=[term.term,...term.aliases];if(names.some(n=>n.toLowerCase()===word.toLowerCase())||term.meaning.toLowerCase().startsWith(word.toLowerCase()+':'))for(const name of names)set.add(name.toLowerCase());}return [...set];});
 return papers.filter(p=>(!pdfOnly||!!p.pdfPath)&&tags.every(tag=>normalizeTags(p.tags||[]).some(value=>value.toLowerCase()===tag))).map(p=>{
  const fields:{source:string;text:string;weight:number;page?:number}[]=[{source:'제목',text:p.title,weight:8},{source:'키워드',text:[p.keywords,...(p.researchKeywords||[]),...(p.topics||[])].filter(Boolean).join(' '),weight:5},{source:'태그',text:(p.tags||[]).join(' '),weight:5},{source:'용어 설명',text:(p.terms||[]).map(t=>`${t.term} ${t.aliases.join(' ')} ${t.meaning}\n${t.evidence}`).join('\n'),weight:5},{source:'3줄 요약',text:p.threeLineSummary||'',weight:4},{source:'요약',text:p.summary||'',weight:3},{source:'초록',text:p.abstract||'',weight:3},{source:'대화',text:[p.conversationText,p.aiConversationText].filter(Boolean).join('\n'),weight:1},{source:'출판 정보',text:`${p.authors.join(' ')} ${p.year} ${p.doi||''}`,weight:2},...Object.entries(p.moonlightSections||{}).map(([source,text])=>({source:`문라이트 ${source}`,text,weight:2})),...(p.pdfIndex?.pages||[]).map(page=>({source:`PDF p.${page.page}`,text:page.text,weight:1,page:page.page}))];
  const localGroups=groups.map((group,i)=>localAliases(p,group,words[i].toLowerCase()));
  const found=new Set<number>(),matches:{score:number;excerpt:SearchExcerpt}[]=[];let score=0;
  for(const field of fields){const lower=field.text.toLowerCase();let fieldScore=0,first=-1;localGroups.forEach((group,i)=>{for(const term of group){const at=term===words[i].toLowerCase()?lower.indexOf(term):aliasPosition(lower,term);if(at>=0){found.add(i);fieldScore+=field.weight;if(first<0||at<first)first=at;break;}}});if(fieldScore){score+=fieldScore;const phrase=lower.indexOf(query.trim().toLowerCase());if(phrase>=0)first=phrase;const start=Math.max(0,first-90),end=Math.min(field.text.length,first+210);let snippet=field.text.slice(start,end);if(/요약|대화|문라이트/.test(field.source))snippet=snippet.replace(/\*\*|__/g,'').replace(/`([^`]+)`/g,'$1').replace(/^\s*#{1,6}\s+/gm,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1');matches.push({score:fieldScore,excerpt:{source:field.source,text:(start?'…':'')+snippet.replace(/\s+/g,' ')+(end<field.text.length?'…':''),page:field.page}});}}
  const ranked=matches.sort((a,b)=>b.score-a.score),excerpts:SearchExcerpt[]=[],seen=new Set<string>();for(const match of ranked){if(seen.has(match.excerpt.text))continue;seen.add(match.excerpt.text);excerpts.push(match.excerpt);if(excerpts.length===3)break;}const pdf=ranked.find(x=>x.excerpt.page);if(pdf&&!excerpts.some(x=>x.page)){if(excerpts.length===3)excerpts.pop();excerpts.push(pdf.excerpt);}
  const title=p.title.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
  const exactId=!!literal&&((!!p.doi&&canonicalDoi(query)===canonicalDoi(p.doi))||literal===p.id.toLowerCase()||!!p.arxiv&&literal===p.arxiv.toLowerCase());
  const priority=exactId?3:literal&&title===literal?2:literal&&title.includes(literal)?1:0;
  return {paper:p,score,excerpts,terms:[...new Set(localGroups.flat())],matched:exactId||!groups.length||found.size===groups.length,priority};
 }).filter(x=>x.matched).sort((a,b)=>b.priority-a.priority||b.score-a.score||a.paper.title.localeCompare(b.paper.title)).map(({priority,matched,...hit})=>hit);
}
