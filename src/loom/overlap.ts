import {matchedKeywordNames,keywordOccurs} from './research-keywords';
import type {ResearchPaper} from './domain';
export interface OverlapEvidence {source:string;text:string}
export interface OverlapDetail {words:string[];aKeywords?:string[];bKeywords?:string[];concepts:string[];a:OverlapEvidence[];b:OverlapEvidence[]}
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const fields=(p:ResearchPaper):OverlapEvidence[]=>[{source:'제목',text:p.title},{source:'초록',text:p.abstract||''},...(p.terms||[]).map(t=>({source:'용어·별칭',text:[t.term,...(t.aliases||[])].join(' · ')})),...(p.terms||[]).map(t=>({source:`용어 설명 · ${t.term}`,text:[t.meaning,t.evidence].filter(Boolean).join('\n')})),{source:'문라이트 용어 정리',text:p.moonlightSections?.['Keyword Dictionary']||''}].filter(x=>x.text);
export function overlapDetail(a:ResearchPaper,b:ResearchPaper,words:string[],names?:{a:string[];b:string[]}):OverlapDetail{
 const unique=[...new Set(words)],conceptNames=new Set((b.terms||[]).flatMap(t=>[t.term,...t.aliases]).map(norm));
 const concepts=(a.terms||[]).filter(t=>[t.term,...t.aliases].some(x=>conceptNames.has(norm(x)))).map(t=>t.term);
 const excerpts=(p:ResearchPaper)=>fields(p).flatMap(field=>{
  const sentences=field.text.split(/(?<=[.!?。])\s+|\n+/).map(s=>s.trim()).filter(Boolean);
  return sentences.filter(s=>[...unique,...(names?(p===a?names.a:names.b):matchedKeywordNames(p,unique)),...concepts].some(word=>keywordOccurs(s,word))).map(text=>({source:field.source,text}));
 });
 return {words:unique,aKeywords:names?.a,bKeywords:names?.b,concepts:[...new Set(concepts)],a:excerpts(a),b:excerpts(b)};
}
