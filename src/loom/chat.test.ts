import {expect, it} from 'vitest';
import {answerFigurePreviews, type ChatTurn} from './chat';

it('uses the saved answer crop when the original question only has a page location', () => {
    const question:ChatTurn={role:'user',text:'Figure 2B를 설명해 줘',at:'',source:{
        pdfPath:'논문/원문.pdf',page:4,rects:[],imagePath:'',pdfHash:'hash',figureLabel:'Figure 2',
    }};
    const figure={pdfPath:'논문/원문.pdf',page:4,label:'Figure 2B',imagePath:'논문/패널 B.png',fullPage:false};
    const answer:ChatTurn={role:'assistant',text:'Figure 2B',at:'',figures:[figure]};

    expect(answerFigurePreviews(question,answer,path=>path===figure.imagePath)).toEqual([figure]);
});

it('keeps a confirmed PDF page preview when a crop was never saved', () => {
    const figure={pdfPath:'논문/원문.pdf',page:5,label:'Figure 3',imagePath:'',fullPage:true};
    const answer:ChatTurn={role:'assistant',text:'Figure 3',at:'',figures:[figure]};

    expect(answerFigurePreviews(undefined,answer,()=>false)).toEqual([figure]);
});
