import {it,expect} from 'vitest';
import {previewBody} from './answer-preview';

it('keeps only visible text while internal trailers arrive in pieces',()=>{
 for(const tag of ['FIGURE_PANEL:','FIGURE_MARKS:','PAPER_FIGURES:','FOLLOW_UPS:']){
  const trailer=tag+' ["정보"]';
  for(let i=1;i<=trailer.length;i++)expect(previewBody('핵심 결과\n'+trailer.slice(0,i))).toBe('핵심 결과\n');
 }
 expect(previewBody('Figure 2\nFOLLOWING')).toBe('Figure 2\nFOLLOWING');
});
