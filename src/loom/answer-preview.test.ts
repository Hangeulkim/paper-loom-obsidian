import {it,expect,vi} from 'vitest';
import {previewBody,mountPreview} from './answer-preview';

it('keeps only visible text while internal trailers arrive in pieces',()=>{
 for(const tag of ['FIGURE_PANEL:','FIGURE_MARKS:','PAPER_FIGURES:','FOLLOW_UPS:']){
  const trailer=tag+' ["정보"]';
  for(let i=1;i<=trailer.length;i++)expect(previewBody('핵심 결과\n'+trailer.slice(0,i))).toBe('핵심 결과\n');
 }
 expect(previewBody('Figure 2\nFOLLOWING')).toBe('Figure 2\nFOLLOWING');
});

it('coalesces incoming chunks per frame and drops a cancelled frame',()=>{
 const requestAnimationFrame=vi.fn(()=>7),cancelAnimationFrame=vi.fn();
 const root={ownerDocument:{defaultView:{requestAnimationFrame,cancelAnimationFrame}}} as unknown as HTMLElement;
 const controller=new AbortController();
 const paint=mountPreview(root,controller.signal,{figure:vi.fn(),math:vi.fn()});
 paint('가');paint('가나');paint('가나다');
 expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
 controller.abort();paint('취소');
 expect(cancelAnimationFrame).toHaveBeenCalledWith(7);
 expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
});
