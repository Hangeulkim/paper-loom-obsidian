import {researchMarkdown} from './markdown';
import {escapeNoteText} from '../notes/literature';
import type {ResearchPaper} from './domain';
export type GroupMode='keywords'|'tags'|'terms';
export interface PaperGroup {key:string;label:string;papers:ResearchPaper[]}
export function paperGroupKey(label:string):string{
 return label.normalize('NFKC').trim().replace(/^#+/,'').toLowerCase().replace(/\s+/g,' ');
}
export function matchingPaperGroups(groups:PaperGroup[],query:string):PaperGroup[]{
 const name=(value:string)=>paperGroupKey(value).replace(/[-_\s]+/g,' ').trim();
 const search=name(query);
 return groups.filter(group=>name(group.label).includes(search));
}
export function paperGroups(papers:ResearchPaper[],mode:GroupMode):PaperGroup[]{
 const groups=new Map<string,PaperGroup>();
 for(const paper of papers){const labels=mode==='tags'?(paper.tags||[]):mode==='terms'?(paper.terms||[]).flatMap(t=>[t.term,...t.aliases]):[...(paper.keywords||'').split(/[,;\n]/),...(paper.researchKeywords||[]),...(paper.topics||[])];
  const seen=new Set<string>();for(const raw of labels){const label=raw.replace(/^#/,'').trim(),key=paperGroupKey(label);if(!key||seen.has(key))continue;seen.add(key);let group=groups.get(key);if(!group){group={key,label,papers:[]};groups.set(key,group);}group.papers.push(paper);}
 }
 return [...groups.values()].sort((a,b)=>b.papers.length-a.papers.length||a.label.localeCompare(b.label));
}
export function summaryPreview(p:ResearchPaper):string{return p.threeLineSummary||p.moonlightSections?.['3-Line Summary']||p.summary||p.abstract||'아직 요약이 없습니다.';}
const link=(path:string,label:string)=>`[[${path}|${escapeNoteText(label).replace(/\|/g,' ')}]]`;
export function overviewMarkdown(papers:ResearchPaper[],group?:PaperGroup):string{
 const rows=group?.papers||papers;
 return `# ${escapeNoteText(group?`${group.label} — 관련 논문`:'논문 모아보기')}\n\n${rows.length}편 · 저장된 자료를 모아 표시합니다. AI를 새로 호출하지 않습니다.\n\n`+rows.map(p=>`## ${escapeNoteText(p.title)}\n\n${p.notePath?link(p.notePath,'논문'):''}${p.pdfPath?' · '+link(p.pdfPath,'원문'):''}${p.summaryPath?' · '+link(p.summaryPath,'상세 요약'):''}\n\n태그: ${(p.tags||[]).map(escapeNoteText).join(', ')||'없음'}\n\n${researchMarkdown(summaryPreview(p))}\n\n${(p.analysisPaths||[]).map(path=>'- '+link(path,path.split('/').at(-1)!.replace(/\.md$/,''))).join('\n')}\n\n${(p.conversationPaths||[]).map(path=>'- '+link(path,p.conversationTitles?.[path]||'대화')).join('\n')}`).join('\n\n---\n\n');
}
