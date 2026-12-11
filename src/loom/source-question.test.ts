import {it,expect} from 'vitest';
import {runSourceQuestion} from './source-question';
const source='[원문 페이지 1]\nAlpha activity increased.\n\n[원문 페이지 2]\nBeta activity decreased.';
const answer=(text='관찰 [근거 1]')=>JSON.stringify({answer:text});
it('visits all exact source slices after explicit context rejection and merges original quotes',async()=>{
 const calls:string[]=[];
 const result=await runSourceQuestion(source,'두 변화 방향을 설명',new AbortController().signal,async prompt=>{
  calls.push(prompt);if(!prompt.includes('구간별 이전 답변')&&prompt.includes('Alpha activity')&&prompt.includes('Beta activity'))throw Error('context_length_exceeded');
  if(prompt.includes('구간별 이전 답변'))return answer('Alpha 증가 [근거 1], Beta 감소 [근거 2]');return answer();
 },()=>{});
 expect(result.parts).toBe(2);expect(calls).toHaveLength(4);expect(result.answer).toContain('Alpha activity increased.');expect(result.answer).toContain('Beta activity decreased.');expect(result.answer).toContain('PDF p.2');
});
it('keeps selected sparse evidence IDs valid without substituting unrelated sentences',async()=>{
 const result=await runSourceQuestion('First sentence. Second sentence. Third sentence.','질문',new AbortController().signal,async()=>answer('설명 [근거 3]'),()=>{});
 expect(result.parts).toBe(1);expect(result.answer).toContain('Third sentence.');expect(result.answer).not.toContain('> First sentence.');
});
it('does not split or retry on timeout and rejects invented evidence',async()=>{
 let calls=0;await expect(runSourceQuestion(source,'질문',new AbortController().signal,async()=>{calls++;throw Error('timeout');},()=>{})).rejects.toThrow('timeout');expect(calls).toBe(1);
 await expect(runSourceQuestion(source,'질문',new AbortController().signal,async()=>answer('설명 [근거 999]'),()=>{})).rejects.toThrow('근거');
});
it('stops between source fragments on cancellation',async()=>{
 const c=new AbortController();let calls=0;await expect(runSourceQuestion(source,'질문',c.signal,async()=>{calls++;if(calls===1)throw Error('context_length_exceeded');c.abort();return answer();},()=>{})).rejects.toThrow();expect(calls).toBe(2);
});
it('rejects an unsplittable source instead of discarding question or history',async()=>{
 let calls=0;await expect(runSourceQuestion('One.','previous conversation',new AbortController().signal,async()=>{calls++;throw Error('context_length_exceeded');},()=>{})).rejects.toThrow('이전 대화');expect(calls).toBe(1);
});

it('never merges unsupported AI claims without original quotes',async()=>{
 await expect(runSourceQuestion(source,'질문',new AbortController().signal,async()=>answer('이 논문은 dopamine 인과성을 증명한다.'),()=>{})).rejects.toThrow('원문 근거');
 const r=await runSourceQuestion(source,'두 변화에 인과관계가 있는가?',new AbortController().signal,async()=>JSON.stringify({
  answer:'제공 자료에서 확인할 수 없음',missing:'Alpha를 독립적으로 조작한 조건과 대조군에서 Beta의 반응을 비교한 결과가 필요합니다.'
 }),()=>{});
 expect(r.answer).toContain('확인한 범위 · PDF p.1, 2');
 expect(r.answer).toContain('Alpha를 독립적으로 조작한 조건과 대조군');
});
