import {it,expect} from 'vitest';
import {moonlightCitationCards,citationCardsMarkdown} from './moonlight-citations';
const id='da4ff57edc5b91d2abdc5d806f98bf94f9ca999b';
function panel(url='https://www.semanticscholar.org/paper/'+id){const fields:Record<string,unknown>={'a.citation-title':{innerText:"On Fisher's Method of Combining p-Values",baseURI:'https://www.themoonlight.io',getAttribute:()=>url},'.citation-year':{innerText:'1991'},'.citation-abstract':{innerText:'Abstract preview...'}};return {querySelectorAll:()=>[{querySelector:(name:string)=>fields[name],querySelectorAll:()=>[{innerText:'R. Elston',offsetParent:{}},{innerText:'Hidden author',offsetParent:null}]}]} as unknown as Element;}
it('reads the observed citation card shape and excludes hidden author details',()=>{
 const url='https://www.semanticscholar.org/paper/'+id;
 const cards=moonlightCitationCards(panel());
 expect(cards).toEqual([{title:"On Fisher's Method of Combining p-Values",url,semanticScholarId:id,authors:['R. Elston'],year:'1991',abstractPreview:'Abstract preview...'}]);
 const note=citationCardsMarkdown({References:cards});
 expect(note).toContain(`[Semantic Scholar](<${url}>)`);
 expect(note).toContain('1991 · R. Elston');
 expect(note).toContain('초록 미리보기: Abstract preview...');
 expect(note).not.toContain('Hidden author');
});
it('ignores unexpected card destinations instead of assigning their identity',()=>{
 for(const url of ['javascript:alert(1)','file:///local/path'])expect(moonlightCitationCards(panel(url))).toEqual([]);
});

it('preserves non-graph HTTPS sources without assigning a Semantic Scholar identity',()=>{for(const url of ['https://arxiv.org/pdf/1804.03142','https://example.org/paper/'+id])expect(moonlightCitationCards(panel(url))[0]).toMatchObject({url,semanticScholarId:''});});

it('retains a card with a plain HTTP publisher URL using an HTTPS link',()=>{expect(moonlightCitationCards(panel('http://publisher.example/article/pdf'))[0]).toMatchObject({url:'https://publisher.example/article/pdf',semanticScholarId:''});});
