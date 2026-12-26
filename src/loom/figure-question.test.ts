import {it,expect} from 'vitest';
import {figureRequest,figureCaption,figureMention,readAnswerFigures,textLines} from './figure-question';
it('recognizes Supplementary Figure 1 and Fig. S1 as the same target without taking Figure 1',()=>{
 const request=figureRequest('Supplementary Fig. 1B 설명')!;
 expect(request).toMatchObject({number:'S1',panel:'B'});
 expect(figureMention('Figure 1. Main experiment.',request)).toBe(false);
 expect(figureCaption(['Figure S10. Another figure','Supplementary Figure 1. Calibration'],request)).toBe('Supplementary Figure 1. Calibration');
});
it('recognizes natural figure number and panel questions while avoiding unrelated numbers',()=>{
 expect(figureRequest('fig3 자세하게 설명해줘')).toEqual({label:'Figure 3',number:'3',panel:undefined});expect(figureRequest('Figure 3B의 대조군은?')?.panel).toBe('B');expect(figureRequest('그림 3 설명')).toMatchObject({number:'3'});expect(figureRequest('Fig. S3 자세히')).toMatchObject({number:'S3'});expect(figureRequest('method 3 steps')).toBeUndefined();expect(()=>figureRequest('Fig 3과 Fig 4 비교')).toThrow('번호 하나');
});
it('selects one panel and keeps comparisons at figure scope',()=>{
 expect(figureRequest('Fig. 3 J를 보여줘')?.panel).toBe('J');
 expect(figureRequest('Fig. 3J–L을 비교해줘')?.panel).toBeUndefined();
 expect(figureRequest('Fig. 3J랑 3K는 뭐가 달라?')?.panel).toBeUndefined();
 expect(figureRequest('Fig. 3J와 Fig. 3K를 비교해줘')?.panel).toBeUndefined();
});
it('distinguishes caption starts from narrative mentions and other figure numbers',()=>{
 const r=figureRequest('Fig 3 설명')!;expect(figureMention('as shown in Fig. 3B',r)).toBe(true);expect(figureMention('Figure 30. Other',r)).toBe(false);expect(figureCaption(['As shown in Fig. 3, results differ.','Fig. 30. Other','Fig. 3. Memory experiment'],r)).toBe('Fig. 3. Memory experiment');expect(figureCaption(['Fig. 3A shows the result'],r)).toBeUndefined();
});
it('reconstructs caption lines from PDF glyph positions independent of item order',()=>{
 expect(textLines([{str:'Memory experiment',transform:[1,0,0,1,60,100]},{str:'Fig. 3.',transform:[1,0,0,1,10,101]},{str:'Other line',transform:[1,0,0,1,10,90]}])).toEqual(['Fig. 3. Memory experiment','Other line']);
});
it('recognizes the real Wiley small-caps caption without accepting narrative mentions or figure 30',()=>{
 const r=figureRequest('Fig. 3 설명')!;
 const caption='F I G U R E 3 Bilateral dHPC or vHPC inactivation impaired spatial learning.';
 expect(figureMention(caption,r)).toBe(true);
 expect(figureCaption([caption],r)).toBe(caption);
 expect(figureCaption(['F I G U R E 30 Other experiment'],r)).toBeUndefined();
 expect(figureCaption(['As shown in F I G U R E 3, accuracy decreased.'],r)).toBeUndefined();
 expect(figureMention('F I G U R E 30 Other experiment',r)).toBe(false);
 expect(figureMention('그림 3 설명',r)).toBe(true);
});
it('keeps figure previews for current-paper figures nominated in the answer itself',()=>{
 const body='Fig. 3B는 측정 방법을, Supplementary Fig. 2는 대조군을 보여줍니다. 비교 연구의 Figure 4도 참고하세요.';
 const parsed=readAnswerFigures(body+'\nPAPER_FIGURES: ["Figure 3", "Figure S2", "Figure 5", "Fig. 3B"]\nFOLLOW_UPS: ["Figure 5는?"]');
 expect(parsed.answer).toContain(body);
 expect(parsed.answer).toContain('FOLLOW_UPS:');
 expect(parsed.answer).not.toContain('PAPER_FIGURES:');
 expect(parsed.figures.map(figure=>figure.number)).toEqual(['3','S2']);
 expect(readAnswerFigures(body+'\nPAPER_FIGURES: ["Figure 3"')).toEqual({answer:body,figures:[]});
});
it('keeps individually explained panels without a full figure or a cited-only panel',()=>{
 const body='Figure 3J shows the shift. Figure 3K measures position. Figure 4 provides additional context.';
 const trailer='PAPER_FIGURES: ["Figure 3", "Figure 3J", "Figure 3K", "Figure 3L"]';
 expect(readAnswerFigures(body+'\n'+trailer).figures.map(figure=>figure.panel)).toEqual(['J','K']);
});
it('matches a figure and panel when the answer bolds only its number',()=>{
 const body='Figure **2B** shows the change.';
 const parsed=readAnswerFigures(body+'\nPAPER_FIGURES: ["Figure 2B"]');
 expect(parsed.answer).toBe(body);
 expect(parsed.figures).toEqual([{label:'Figure 2',number:'2',panel:'B'}]);
});
it('keeps all abbreviated panel references in their answer order',()=>{
 const answer='**Figure 2C·2F·2G**를 비교합니다.';
 const trailer='PAPER_FIGURES: ["Figure 2G", "Figure 2F", "Figure 2C"]';
 expect(readAnswerFigures(answer+'\n'+trailer).figures.map(figure=>figure.panel)).toEqual(['C','F','G']);
 expect(figureRequest(answer)?.panel).toBeUndefined();
});
