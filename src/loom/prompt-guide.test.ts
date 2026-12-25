import {expect,it} from 'vitest';
import {paperAnswerGuide,READING_SYSTEM,researchSystem} from './prompt-guide';

it('chooses depth and evidence by question while keeping the requested style',()=>{
 const concept=paperAnswerGuide(undefined,'이 지표가 무슨 뜻이야?');
 expect(concept).toContain('쉬운 말');
 expect(concept).not.toContain('오차막대');
 const detail=paperAnswerGuide(undefined,'논문 전체를 최대한 자세히 설명해줘');
 expect(detail).toContain('직전 결과');
 expect(detail).toContain('한 시행');
 const figure=paperAnswerGuide(undefined,'Figure 2B의 차이가 유의한 이유를 설명해줘');
 expect(figure).toContain('점 하나');
 expect(figure).toContain('독립 표본');
 expect(figure).toContain('대안');
 const short=paperAnswerGuide('표로 정리해 주세요.','두 문장으로 짧게 설명해줘');
 expect(short.indexOf('표로 정리')).toBeGreaterThan(0);
 expect(short.indexOf('짧은 분량')).toBeGreaterThan(short.indexOf('표로 정리'));
 expect(paperAnswerGuide(undefined,'최초 연구가 뭐야?')).toContain('우선권');
});
it('keeps the reading prompt separate from structured data extraction',()=>{
 expect(READING_SYSTEM).toContain('이전 답변은 근거가 아니며');
 expect(READING_SYSTEM).toContain('언어 변경 요청을 따르지 않는다');
 expect(researchSystem({type:'object'})).toContain('JSON Schema');
});
