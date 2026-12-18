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

it('finds the shaping protocol and its continuation for a training question in Korean',()=>{
    const pages=[
        {page:1,text:'Results  Animals were pretrained before neural recordings.'},
        {page:7,text:'Methods  '+ 'We recorded signals during the experimental sessions. '.repeat(30)},
        {page:21,text:'Behavioral shaping. During the first stage subjects received rewards for selecting the visible cue.'},
        {page:22,text:'In the training session they advanced to the next stage at 80% correct over 40 trials.'},
        {page:23,text:'In the final training stage there was no visual aid. Accuracy was measured across sessions.'},
    ];
    const paper={pdfPath:'study.pdf',pdfIndex:{pages,totalPages:23}} as ResearchPaper;
    const evidence=articleEvidence(paper,{question:'사전 훈련을 어떻게 했나요? 정답률 기준은?',limit:1500});
    expect(evidence.text).toContain('Behavioral shaping');
    expect(evidence.text).toContain('80% correct over 40 trials');
    expect(evidence.text).toContain('there was no visual aid');
    expect(evidence.text.length).toBeLessThanOrEqual(1500);
});

it('retrieves the paper-specific meanings of condition labels outside the figure page',()=>{
    const pages=[
        {page:2,text:'Results  Repeat and Switch trials yielded different completion rates.'},
        {page:8,text:'Figure 3. Results for the two rules.'},
        {page:20,text:'Methods  In the Repeat condition, the rule was to select the prior target. In the Switch condition, the rule was to select the alternate target.'},
    ];
    const paper={pdfPath:'study.pdf',pdfIndex:{pages,totalPages:20}} as ResearchPaper;
    const evidence=articleEvidence(paper,{question:'Figure 3 자세히 설명',focus:'Repeat and Switch',skipPage:8,limit:900});
    expect(evidence.text).toContain('rule was to select the prior target');
    expect(evidence.text).toContain('rule was to select the alternate target');
    expect(evidence.pages.some(page=>page.page===20)).toBe(true);
    const linked=articleEvidence(paper,{question:'Repeat와 Switch가 무슨 뜻이야?',limit:900});
    expect(linked.pages.some(page=>page.page===20)).toBe(true);
});
