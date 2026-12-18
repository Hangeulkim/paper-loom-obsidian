import type { ResearchPaper } from './domain';
import { articleEvidence,type ArticleFocus } from './figure-context';
export function analysisSource(p:ResearchPaper,limit=120000,acrossSections=false,focus?:ArticleFocus):{text:string;scope:string}{
 if(!Number.isSafeInteger(limit)||limit<0)throw new Error('분석 자료 길이는 0 이상의 정수로 지정하세요.');
 const pages=p.pdfIndex?.pages||[];
 const contextBudget=acrossSections && limit && pages.reduce((n,page)=>n+page.text.length,0)>limit ? Math.floor(limit/2) : 0;
 const context=contextBudget ? articleEvidence(p,{...focus,limit:contextBudget}).text : '';
 let remaining=limit===0?Infinity:limit-(context?context.length+2:0);let omitted=false;const blocks:string[]=[];
 for(const page of pages){if(remaining<=0){omitted=true;break;}const text=page.text.slice(0,remaining);remaining-=text.length;omitted ||= text.length<page.text.length;blocks.push(`[원문 페이지 ${page.page}]\n${text}`);}
 if(context) blocks.push(context);
 return {text:blocks.join('\n\n'),scope:`PDF 텍스트 색인 · ${limit===0?'색인 전체':`최대 ${limit.toLocaleString('en-US')}자`} · ${omitted||p.pdfIndex?.truncated||(p.pdfIndex?.totalPages??0)>new Set(pages.map(page=>page.page)).size?'일부 원문':'색인된 전체 원문'}${context?' · 본문 여러 절에서 발췌':''} · 그림/표 배치 제외`};
}
export function termInstruction(count=30):string{
 if(!Number.isSafeInteger(count)||count<0)throw new Error('용어 수는 0 이상의 정수로 지정하세요.');
 return count===0?'원문에서 근거가 확인되는 주요 용어를 수량 제한 없이 정리하세요.':`용어는 최대 ${count}개.`;
}
