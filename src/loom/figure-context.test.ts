import {expect,it} from 'vitest';
import {articleEvidence,firstFigureQuestion} from './figure-context';
import {figureRequest} from './figure-question';
import type {ResearchPaper} from './domain';

it('suggests a numbered image from caption text, with a fallback for mentions alone',()=>{
    const pages=[{page:1,text:'As shown in Fig. 8, the values differ.'},{page:2,text:'Results. Figure 2 | Recording setup.'}];
    expect(firstFigureQuestion(pages)).toContain('Figure 2');
    expect(firstFigureQuestion(pages.slice(0,1))).not.toMatch(/Figure \d/);
});

it('finds acquisition later on another page within the configured budget',()=>{
    const pages=[{page:1,text:'Figure 2 | Task.'},{page:2,text:'Introduction. '.repeat(300)+'Signals were recorded, filtered and aligned by trial.'}];
    const paper={pdfIndex:{pages,totalPages:2}} as ResearchPaper;
    const excerpt=articleEvidence(paper,{question:'어떻게 기록했나요?',focus:pages[0].text,skipPage:1,limit:1500}).text;
    expect(excerpt).toContain('Signals were recorded');
    expect(excerpt).toContain('PDF p.2');
    expect(excerpt.length).toBeLessThanOrEqual(1500);
    expect(articleEvidence(paper,{focus:pages[0].text,skipPage:1,limit:0}).text).toContain(pages[1].text.slice(-65));
});
it('keeps directly related results, rationale, interpretation and limitations under a tight excerpt budget',()=>{
    const pages=[
        {page:1,text:'Figure 2. A stimulation control with two contexts.'},
        {page:2,text:'To distinguish stimulation effects from movement, we used a matched control. Figure 2 compared the two groups.'},
        {page:3,text:'Methods  Participants were recorded, filtered, and aligned. '+ 'Signals were recorded and normalized. '.repeat(130)},
        {page:8,text:'More statistical comparisons.  Discussion  Our results suggest that the effect reflects context rather than movement.'},
        {page:9,text:'An important limitation is that the experiment cannot rule out an arousal explanation.'},
        {page:10,text:'References  Author et al. Stimulation, context, movement, and arousal.'},
    ];
    const paper={pdfPath:'study.pdf',pdfIndex:{pages,totalPages:10}} as ResearchPaper;
    const evidence=articleEvidence(paper,{question:'Figure 2를 자세히 설명해줘',focus:pages[0].text,skipPage:1,figure:figureRequest('Figure 2'),limit:900});
    expect(evidence.text).toContain('To distinguish stimulation effects from movement');
    expect(evidence.text).toContain('effect reflects context rather than movement');
    expect(evidence.text).toContain('cannot rule out an arousal explanation');
    expect(evidence.text).not.toContain('Author et al.');
    expect(evidence.text.length).toBeLessThanOrEqual(900);
    expect(evidence.pages).toContainEqual({tag:'PDF p.8',page:8,path:'study.pdf',label:'원문 PDF'});
});
