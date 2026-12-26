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
it('keeps statistics in a compact overview and leaves focused explanations unrestricted',()=>{
 const detailed=paperAnswerGuide(undefined,'논문좀 최대한 자세하게 정리해줄래 한국어로');
 for(const key of ['6,000~9,000','독립 표본','실제 크기','유의했는지','대조군','해당 비교'])expect(detailed).toContain(key);
 expect(detailed).not.toContain('충분한 깊이');
 expect(paperAnswerGuide(undefined,'논문 전체 요약')).toContain('2,000~4,000');
 for(const q of ['논문 전체를 세 문장으로 자세히 요약','논문 그림 2를 자세히 설명해줘','실험 방법을 자세히 설명해줘'])
  expect(paperAnswerGuide(undefined,q)).not.toContain('6,000~9,000');
});

it('explains the comparison before giving numbers and reserves test details for explicit requests',()=>{
 const detailed=paperAnswerGuide(undefined,'논문좀 최대한 자세하게 정리해줄래 한국어로');
 for(const key of ['왜 이 실험','각 모형','대조실험','확인하지 못했다','독립 표본 단위','잔류 효과','눈가림','검출 기준','유의했는지','별도로 요구하지 않는 한 쓰지 마세요'])expect(detailed).toContain(key);
 for(const key of ['최대 7개','검정 1~2개만','요청한 검정명'])expect(detailed).not.toContain(key);
 expect(paperAnswerGuide(undefined,'그림 2의 P값이랑 검정명 알려줘')).toContain('요청한 검정명');
 expect(paperAnswerGuide(undefined,'그림 3에서 왜 이걸 비교해?')).toContain('각 모형');
});

it('keeps English names and expands acronyms once without Korean translations or a glossary',()=>{
 for(const question of ['논문좀 최대한 자세하게 정리해줄래 한국어로','그림 2에서 왜 이걸 비교했어?','두 문장으로 설명해줘']){
  const guide=paperAnswerGuide(undefined,question);
  expect(guide).toContain('영어 풀네임 (약어)');
  expect(guide).toContain('한국어 명칭을 붙이지 마세요');
  expect(guide).toContain('뒤에는 약어만');
  expect(guide).toContain('25~55자');
  expect(guide).toContain('실제로 무엇이 달라졌는지');
  expect(guide).not.toContain('각 불릿은 1~2문장');
 }
 expect(READING_SYSTEM).toContain('풀네임을 확인할 수 없으면 추측하지 않는다');
 expect(READING_SYSTEM).toContain('실험 목적과 관찰 결과');
});
