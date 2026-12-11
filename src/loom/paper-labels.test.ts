import {expect,it} from 'vitest';
import type {ResearchPaper} from './domain';
import {searchLibrary} from './library-search';
import {importanceRank,normalizeTags} from './paper-labels';

it('matches multiple exact tags and remaining text, without matching tags from paper text',()=>{
    const base={authors:[],year:2025,doi:null,arxiv:null,citekey:null,semanticScholarId:null,abstract:null,citationCount:0,notePath:null,source:'Fixture',url:'https://example.org',pdfUrl:null,refs:[]};
    const records:ResearchPaper[]=[
        {...base,id:'tagged',title:'Head direction',tags:['DLC','VR']},
        {...base,id:'mentioned',title:'Head direction DLC VR',tags:['DLC','VR-rat']},
        {...base,id:'different',title:'Optic flow',tags:['dlc','VR']}
    ];
    expect(searchLibrary(records,'#dlc #VR head direction').map(hit=>hit.paper.id)).toEqual(['tagged']);
    expect(searchLibrary(records,'#VR').map(hit=>hit.paper.id).sort()).toEqual(['different','tagged']);
    expect(searchLibrary(records,'VR').some(hit=>hit.paper.id==='different')).toBe(true);
});

it('normalizes edited tags and treats older unmarked papers as unassigned',()=>{
    expect(normalizeTags(['#DLC','dlc','머리 각도',''])).toEqual(['DLC','머리-각도']);
    expect([importanceRank('core'),importanceRank('high'),importanceRank()]).toEqual([2,1,0]);
});
