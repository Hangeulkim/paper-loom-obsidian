import {it,expect} from 'vitest';
import {searchLibrary,highlightParts} from './library-search';
import {matchingPaperGroups,paperGroups} from './overview';
import {pdfIdentityLabel} from './pdf-identity';
import type {ResearchPaper} from './domain';
const paper=(id:string,title:string):ResearchPaper=>({id,title,authors:[],year:2025,doi:null,arxiv:null,citekey:null,semanticScholarId:null,citationCount:0,abstract:null,notePath:null,source:'fixture',url:'https://example.org',pdfUrl:null,refs:[]});
it('finds the stored tag and keyword names independently of paper text',()=>{
 const rows=[{...paper('a','Example'),tags:['head-scanning','VR'],researchKeywords:['Optic flow','Head direction']},{...paper('b','Other'),tags:['head-scanning'],researchKeywords:['optic flow']}];
 expect(matchingPaperGroups(paperGroups(rows,'tags'),'#Head Sca').map(group=>[group.key,group.papers.length])).toEqual([['head-scanning',2]]);
 expect(matchingPaperGroups(paperGroups(rows,'keywords'),'optic FLOW').map(group=>[group.key,group.papers.length])).toEqual([['optic flow',2]]);
 expect(matchingPaperGroups(paperGroups(rows,'keywords'),'different')).toEqual([]);
});
it('shows the PDF match evidence for existing entries without displaying old success boilerplate',()=>{
 expect(pdfIdentityLabel({status:'matched',method:'doi',reason:'old success wording',hash:'hash',detectedDois:[]})).toBe('DOI와 제목 일치');
 expect(pdfIdentityLabel({status:'mismatch',method:'doi',reason:'다른 DOI를 확인했습니다.',hash:'hash',detectedDois:[]})).toBe('다른 DOI를 확인했습니다.');
});
it('ranks title and glossary matches, returns excerpts, and points at the matching PDF page',()=>{
 const a={...paper('a','Unrelated title'),pdfPath:'a.pdf',pdfIndex:{hash:'x',pages:[{page:7,text:'Control animals received muscimol before testing.'}],totalPages:7,truncated:false}},b=paper('b','Muscimol and spatial memory');
 const hits=searchLibrary([a,b],'muscimol');expect(hits.map(x=>x.paper.id)).toEqual(['b','a']);expect(hits[1].excerpts[0].page).toBe(7);expect(hits[1].excerpts[0].text).toContain('muscimol');expect(searchLibrary([a,b],'muscimol',true).map(x=>x.paper.id)).toEqual(['a']);
});
it('expands a known glossary alias and requires each requested concept somewhere in the paper',()=>{
 const a={...paper('a','Medial prefrontal cortex'),terms:[{term:'Medial prefrontal cortex',meaning:'전전두피질 영역',aliases:['mPFC'],evidence:'',source:''}]},b=paper('b','Control group');
 expect(searchLibrary([a,b],'mPFC')[0].paper.id).toBe('a');expect(searchLibrary([a,b],'mPFC absent')).toHaveLength(0);expect(searchLibrary([a,b],'')).toHaveLength(2);
});
it('highlights Unicode and literal regex characters without producing markup',()=>{
 const parts=highlightParts('<img> 해마 A+B a+b',['해마','A+B']);expect(parts.filter(x=>x.match).map(x=>x.text)).toEqual(['해마','A+B','a+b']);expect(parts.map(x=>x.text).join('')).toBe('<img> 해마 A+B a+b');
});
it('finds a research keyword that appears only in metadata and combines it with an exact tag',()=>{
 const record={...paper('matches','Arena recordings'),tags:['DLC'],researchKeywords:['compensatory gaze movements']};
 const other={...paper('other','A separate task'),tags:['VR'],researchKeywords:record.researchKeywords};
 const [result]=searchLibrary([record,other],'#DLC compensatory gaze');
 expect(result.paper.id).toBe('matches');
 expect(result.excerpts).toContainEqual({source:'키워드',text:'compensatory gaze movements',page:undefined});
 expect(searchLibrary([record,other],'compensatory gaze')).toHaveLength(2);
});

it('retains a PDF page excerpt even when title, glossary and summary match more strongly',()=>{
 const p={...paper('rich','Muscimol methods'),abstract:'Muscimol controls',summary:'Muscimol results',keywords:'muscimol',pdfIndex:{hash:'x',pages:[{page:4,text:'Muscimol was injected here.'}],totalPages:4,truncated:false}};expect(searchLibrary([p],'muscimol')[0].excerpts.some(x=>x.page===4)).toBe(true);
});

it('does not silently discard search words beyond the first twelve',()=>{
 const words=Array.from({length:13},(_,i)=>`word${i}`),p=paper('long',words.slice(0,12).join(' '));
 expect(searchLibrary([p],words.join(' '))).toHaveLength(0);p.summary=words[12];expect(searchLibrary([p],words.join(' '))).toHaveLength(1);
});
it('expands all recorded aliases rather than truncating them',()=>{
 const aliases=Array.from({length:20},(_,i)=>`alias-${i}`),p={...paper('aliases','alias-19'),terms:[{term:'concept',aliases,meaning:'definition',evidence:'',source:''}]};
 expect(searchLibrary([p],'concept')[0].terms).toContain('alias-19');
});

it('does not expand a two-letter compound abbreviation into other papers dosage units or word fragments',()=>{
 const mg={...paper('compound','Methylglyoxal effects'),terms:[{term:'methylglyoxal',aliases:['MG'],meaning:'compound',evidence:'MG affected memory'}]};
 const units={...paper('dose','Dose controls'),summary:'Animals received 2 mg of muscimol.'},fragment={...paper('fragment','Amygdala pathways'),summary:'Amygdala activity.'};
 const defined={...paper('defined','Metabolic findings'),terms:[{term:'methylglyoxal',aliases:['MG'],meaning:'compound',evidence:'MG changed metabolism'}]};
 expect(searchLibrary([mg,units,fragment,defined],'methylglyoxal').map(h=>h.paper.id)).toEqual(['compound','defined']);
 expect(searchLibrary([units],'mg')).toHaveLength(1);
});
it('matches longer aliases as complete terms rather than unrelated word fragments',()=>{
 const definition={...paper('def','Medial prefrontal cortex'),terms:[{term:'Medial prefrontal cortex',aliases:['mPFC'],meaning:'region',evidence:''}]};
 const falseHit=paper('wrong','xmPFCsomething'),real=paper('real','The mPFC circuit');
 expect(searchLibrary([definition,falseHit,real],'mPFC').map(h=>h.paper.id)).toContain('wrong'); // Literal search remains substring-based.
 const alias={...paper('alias','Synaptic marker'),terms:[{term:'PSD',aliases:['postsynaptic-density'],meaning:'marker',evidence:''}]};
 expect(searchLibrary([alias,paper('fragment','xpostsynaptic-densityx')],'PSD').map(h=>h.paper.id)).toEqual(['alias']);
});

it('shows the complete requested phrase rather than an earlier isolated word, without summary markup',()=>{
 const summary='집단 발화의 전처리 '+ '앞부분 '.repeat(100)+'\n### 연결할 개념\n- **집단 이질성과 집계의 함정:** 서로 다른 동역학을 합친 평균의 해석 한계. [원문](https://example.org)';
 const p={...paper('phrase','Replay analysis'),summary};const before=JSON.stringify(p);
 const excerpt=searchLibrary([p],'집단 이질성과 집계의 함정')[0].excerpts.find(x=>x.source==='요약')!;
 expect(excerpt.text).toContain('집단 이질성과 집계의 함정');expect(excerpt.text).toContain('서로 다른 동역학');expect(excerpt.text).not.toContain('**');expect(excerpt.text).not.toContain('###');expect(excerpt.text).not.toContain('https://example.org');expect(JSON.stringify(p)).toBe(before);
});


it('puts an exact paper title and a literal title phrase ahead of many matching body pages',()=>{
 const title='Medial Prefrontal Cortex Reduces Memory Interference by Modifying Hippocampal Encoding';
 const exact=paper('exact',title),phrase=paper('phrase','Review of '+title),body={...paper('body','Related memory circuits'),pdfPath:'body.pdf',pdfIndex:{hash:'x',pages:Array.from({length:100},(_,i)=>({page:i+1,text:title})),totalPages:100,truncated:false}};
 expect(searchLibrary([body,phrase,exact],title).map(h=>h.paper.id)).toEqual(['exact','phrase','body']);
 expect(searchLibrary([body,exact],'Medial Prefrontal Cortex Reduces')[0].paper.id).toBe('exact');expect(searchLibrary([body,exact],'')).toHaveLength(2);
});
it('puts an exact DOI identity ahead of papers that merely cite that DOI',()=>{
 const doi='10.1016/j.neuron.2017.03.011',target={...paper('target','The requested paper'),doi},other={...paper('cites','References '+doi),summary:doi,pdfIndex:{hash:'x',pages:Array.from({length:30},(_,i)=>({page:i+1,text:doi})),totalPages:30,truncated:false}};
 expect(searchLibrary([other,target],doi).map(h=>h.paper.id)).toEqual(['target','cites']);expect(searchLibrary([other,target],'https://doi.org/'+doi)[0].paper.id).toBe('target');
});
