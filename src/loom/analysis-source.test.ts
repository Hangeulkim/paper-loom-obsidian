import {it,expect} from 'vitest';
import {analysisSource,termInstruction} from './analysis-source';
import {parseTerms} from './prompts';
import type {ResearchPaper} from './domain';
it('retains text after the old source cap, reports user truncation, and preserves the index',()=>{
 const p={pdfIndex:{pages:[{page:1,text:'a'.repeat(125000)},{page:2,text:'END'}],totalPages:2,truncated:false}} as ResearchPaper;
 const before=JSON.stringify(p);expect(analysisSource(p,0).text).toContain('END');expect(analysisSource(p,126000).text).toContain('END');expect(analysisSource(p,1000).text).not.toContain('END');expect(analysisSource(p,1000).scope).toContain('일부 원문');expect(JSON.stringify(p)).toBe(before);expect(()=>analysisSource(p,-1)).toThrow();
});
it('accepts over 40 independently grounded terms and over 10 aliases without accepting invented evidence',()=>{
 const source='A verified source passage for each term.';const terms=Array.from({length:50},(_,i)=>({term:`term ${i}`,meaning:'설명',aliases:Array.from({length:12},(_,j)=>`alias ${j}`),evidence:source}));
 expect(parseTerms(JSON.stringify(terms),source)).toHaveLength(50);expect(()=>parseTerms(JSON.stringify(terms),'unrelated source')).toThrow();expect(termInstruction(0)).toContain('수량 제한 없이');expect(termInstruction(50)).toContain('50');expect(()=>termInstruction(-1)).toThrow();
});
it('reports missing indexed pages even if an imported index incorrectly says untruncated',()=>{
 const p={pdfIndex:{pages:[{page:1,text:'First page.'},{page:3,text:'Third page.'}],totalPages:4,truncated:false}} as ResearchPaper;
 const before=JSON.stringify(p);expect(analysisSource(p,0).scope).toContain('일부 원문');expect(analysisSource(p,0).text).not.toContain('원문 페이지 2');expect(JSON.stringify(p)).toBe(before);
});
it('keeps the opening and late discussion in a capped analysis source',()=>{
 const p={pdfPath:'study.pdf',pdfIndex:{pages:[
  {page:1,text:'Opening study question. '+ 'Introductory detail. '.repeat(150)},
  {page:4,text:'Results  We observed a condition effect.'},
  {page:9,text:'Discussion  We interpret the effect as context dependent.'},
  {page:10,text:'Limitations  We cannot establish generalization to untested tasks.'}
 ],totalPages:10,truncated:false}} as ResearchPaper;
 const source=analysisSource(p,1000,true);
 expect(source.text).toContain('Opening study question.');
 expect(source.text).toContain('[PDF p.9]');
 expect(source.text).toContain('context dependent');
 expect(source.text).toContain('generalization to untested tasks');
 expect(source.scope).toContain('본문 여러 절에서 발췌');
});
