import {expect,it,vi} from 'vitest';
import {HttpError,HttpTimeoutError} from './network';
import {EuropePmcQuestionSearch,questionSearchStatus,questionSearchWarning,searchRequested,webSources} from './question-research';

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

it.each([[undefined,60000],['5',5000],['Wed, 16 Dec 2026 12:00:10 GMT',10000]] as const)(
    'pauses Europe PMC after an outage with Retry-After %s, then allows a new lookup',async(retryAfter,delay)=>{
        vi.useFakeTimers();
        try{
            vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
            const policy=new EuropePmcQuestionSearch(),signal=new AbortController().signal;
            const error=new HttpError(503,retryAfter);
            const search=vi.fn().mockRejectedValueOnce(error).mockResolvedValue(['paper']);
            await expect(policy.run(signal,search)).rejects.toBe(error);
            await vi.advanceTimersByTimeAsync(delay-1);
            await expect(policy.run(signal,search)).rejects.toThrow('건너뛰었습니다');
            expect(search).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(1);
            await expect(policy.run(signal,search)).resolves.toEqual(['paper']);
        }finally{vi.useRealTimers();}
    });

it('cuts off a slow optional search and honors cancellation without opening a cooldown',async()=>{
    vi.useFakeTimers();
    const controller=new AbortController(),policy=new EuropePmcQuestionSearch();
    const wait=(signal:AbortSignal)=>new Promise((_resolve,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
    try{
        const canceled=policy.run(controller.signal,wait);
        const cancellation=expect(canceled).rejects.toMatchObject({name:'AbortError'});
        controller.abort();
        await cancellation;

        const signal=new AbortController().signal;
        const timeout=expect(policy.run(signal,wait)).rejects.toBeInstanceOf(HttpTimeoutError);
        await vi.advanceTimersByTimeAsync(20000);
        await timeout;
        const search=vi.fn().mockResolvedValue(['paper']);
        await expect(policy.run(signal,search)).rejects.toThrow('건너뛰었습니다');
        expect(search).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(30000);
        await expect(policy.run(signal,search)).resolves.toEqual(['paper']);
    }finally{vi.useRealTimers();}
});

it('distinguishes outages from rate limits and only folds status when results are available',()=>{
    const outage=questionSearchWarning('europepmc',new HttpError(503));
    expect(outage).toContain('서비스 일시 응답 불가 (HTTP 503)');
    expect(questionSearchWarning('europepmc',new HttpError(429))).toContain('검색처 요청 제한 (HTTP 429)');
    expect(questionSearchStatus([outage],true)).toContain('> [!info]- 일부 검색처 응답 없음\n> - '+outage);
    expect(questionSearchStatus([outage],false)).toContain('**검색 상태**\n\n- '+outage);
    expect(questionSearchStatus([],true)).toBe('');
});
