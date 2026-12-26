import {answerContext} from './chat';
import {expect,it,vi} from 'vitest';
import {HttpError,HttpTimeoutError} from './network';
import {academicScope,combineResults,byline,EuropePmcQuestionSearch,questionSearchStatus,questionSearchWarning,questionScope,foldedSources,searchRequested,webSources} from './question-research';

it('selects searches by intent, distinguishes opt-outs and honors direct requests',()=>{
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

it('uses the smallest scope matching the question',()=>{
 for(const q of ['논문좀 최대한 자세하게 정리해줄래 한국어로','이 논문의 CA3 실험 목적과 결과','그림 3d에서 왜 두 성분을 비교했어?', 'Translate this paragraph','Figure 1 설명','그 결과 다시 풀어서 설명해줘'])expect(questionScope(q),q).toBe('paper');
 for(const q of ['pattern completion이 뭐야?','내 논문과 비교해줘','보관함에서 관련 논문 찾아줘','웹 검색 없이 관련 연구 알려줘'])expect(questionScope(q),q).toBe('library');
 for(const q of ['이 논문 이후 후속 연구가 있어?','최신 연구와 그림 3 결과를 비교해줘','반례도 알려줘','Find recent studies','웹 검색해줘'])expect(questionScope(q),q).toBe('external');
 expect(questionScope('최신 동향 알려줘',false)).toBe('library');
 expect(questionScope('그림 1 설명',true,true)).toBe('external');
 for(const q of ['이 논문만으로 설명해줘','검색 없이 요약','원문만','no web search, summarize this paper'])expect(questionScope(q,true,true),q).toBe('paper');
});
it('collapses only source lists and keeps their contents out of future context',()=>{
 const result='근거 [PDF p.4]'+foldedSources('외부 자료 검색 · test','- [source](<https://example.com>)\n- next');
 expect(result).toContain('> [!cite]- 외부 자료 검색 · test\n> - [source](<https://example.com>)\n> - next');
 expect(answerContext(result)).toBe('근거 [PDF p.4]');
 expect(answerContext('답변'+foldedSources('자동으로 함께 참고한 논문 · 1편','- link'))).toBe('답변');
 expect(foldedSources('목록','')).toBe('');
});

const record=(doi:string,title:string)=>({id:doi,url:'https://doi.org/'+doi,doi,title,authors:['A. First'],year:2025,abstract:null} as import('./domain').ResearchPaper);
it('combines catalog and web citations, keeps richer data and excludes the open paper',()=>{
    const current=record('10.1234/old','Currently open'),a=record('10.1234/a','A sufficiently long paper title with a hyphen');
    const partial={...a,authors:[],year:0};
    const rows=webSources([
        {title:current.title,url:current.url,snippet:'old'},
        {title:a.title+'!',url:'https://example.org/alternate',snippet:'short'},
        {title:'Other',url:'https://example.org/1',doi:'https://doi.org/10.1234/B',firstAuthor:'B. Last',year:2024,snippet:'data'},
        {title:'Other duplicate',url:'https://example.org/2',doi:'10.1234/b'},
        {title:'Other',url:'https://example.org/1?utm_source=foo'}
    ],10);
    const result=combineResults(current,[[partial,current],[{...a,abstract:'long'}]],rows,10);
    expect(result.papers).toMatchObject([{...a,abstract:'long'}]);
    expect(partial.authors).toEqual([]);
    expect(result.web).toHaveLength(1);
    expect(byline(result.web[0])).toBe('제1저자 B. Last · 2024');
    expect(byline(result.papers[0])).toBe('제1저자 A. First · 2025');
});
it('preserves attributed web evidence when catalogs lack abstracts, without guessing authors',()=>{
    const a=record('10.1234/a','Study'),current=record('10.1234/old','Old');
    const rows=webSources([{url:'https://example.com/1',title:'Study',doi:a.doi,snippet:'result'},{url:'https://example.com/2',title:'Study',year:0,firstAuthor:''}],5);
    const result=combineResults(current,[[a]],rows,5);
    expect(result.papers).toEqual([]);
    expect(result.web[0]).toMatchObject({authors:a.authors,year:2025,snippet:'result',url:rows[0].url});
    expect(byline(result.web[1])).toBe('');
});

it('separates index terms and publication filters from web search syntax',()=>{
    expect(academicScope('burst after:2018-12-31','CA3 athorny','')).toEqual({query:'burst',focus:'CA3 athorny',fromYear:2019});
    expect(academicScope('test','','2021년 이후')).toEqual({query:'test',focus:'test',fromYear:2021});
});

it('prefers a journal version over a matching preprint, keeping distinct studies',()=>{
    const a=record('10.1234/a','A sufficiently long paper title with a hyphen');
    const pre={...a,doi:'10.1101/abc',id:'pre',url:'https://doi.org/10.1101/abc',year:2024,authors:['First A']};
    const other=record('10.1234/b',a.title);other.authors=['B. Someone'];
    const current=record('10.1234/old','Current');
    expect(combineResults(current,[[pre,a,other]],[],10).papers).toEqual([a,other]);
});
