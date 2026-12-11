import {expect,it} from 'vitest';
import {searchRequested,webSources} from './question-research';

it('searches by default, distinguishes opt-outs and honors direct requests',()=>{
    expect(searchRequested('DeepLabCut 설치 어떻게 해?',true)).toBe(true);
    expect(searchRequested('검색하지 말고 이 논문만 설명해',true)).toBe(false);
    expect(searchRequested('이 논문만으로 Figure 3 설명해',true)).toBe(false);
    expect(searchRequested('관련 자료를 좀 찾아줘',false)).toBe(true);
    expect(searchRequested('Figure 3의 x축은 뭐야?',false)).toBe(false);
});

it('keeps usable HTTPS links without duplicate URLs or embedded credentials',()=>{
    expect(webSources([
        {url:'https://example.org/result',title:'Study [A]',snippet:'Observation'},
        {url:'https://example.org/result',title:'Duplicate'},
        {url:'https://user:pass@example.org/result',title:'Restricted'},
        {url:'javascript:alert(1)',title:'Invalid'}
    ],5)).toEqual([{url:'https://example.org/result',title:'Study  A',snippet:'Observation'}]);
});
