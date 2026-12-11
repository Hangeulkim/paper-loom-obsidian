export interface MoonlightCitationCard {title:string;url:string;semanticScholarId:string;authors:string[];year:string;abstractPreview:string}
/** Read only rendered card fields; hidden BibTeX, app state and credentials are excluded. */
export function moonlightCitationCards(panel:Element):MoonlightCitationCard[]{
 const cards:MoonlightCitationCard[]=[];
 for(const card of Array.from(panel.querySelectorAll<HTMLElement>('.citation-container'))){
  const title=card.querySelector<HTMLAnchorElement>('a.citation-title');if(!title)continue;
  let url:URL;try{url=new URL(title.getAttribute('href')||'',title.baseURI);}catch{continue;}
  const match=url.pathname.match(/^\/paper\/([a-f0-9]{40})$/i);if(url.protocol==='http:')url.protocol='https:';
  if(url.protocol!=='https:'||url.username||url.password||!title.innerText.trim())continue;
  const id=url.hostname==='www.semanticscholar.org'?match?.[1]?.toLowerCase():undefined;
  cards.push({title:title.innerText.trim(),url:url.href,semanticScholarId:id||'',authors:Array.from(card.querySelectorAll<HTMLElement>('.citation-author')).filter(e=>e.offsetParent!==null).map(e=>e.innerText.trim()).filter(Boolean),year:card.querySelector<HTMLElement>('.citation-year')?.innerText.trim()||'',abstractPreview:card.querySelector<HTMLElement>('.citation-abstract')?.innerText.trim()||''});
 }
 return cards;
}
export function citationCardsMarkdown(groups:Record<string,MoonlightCitationCard[]>):string {
 const escape=(text:string)=>text.replace(/([\\\[\]*_])/g,'\\$1');
 return '문라이트 인용 카드에서 가져온 출판 정보와 초록 미리보기.\n\n'+Object.entries(groups).map(([name,cards])=>`## ${name} (${cards.length})\n\n`+cards.map(c=>`### ${escape(c.title)}\n\n출처: [${c.semanticScholarId?'Semantic Scholar':'인용 카드 출처'}](<${c.url.replace(/[<>]/g,'')}>)\n\n${escape(c.year)} · ${c.authors.map(escape).join(', ')}${c.abstractPreview?'\n\n초록 미리보기: '+escape(c.abstractPreview):''}`).join('\n\n')).join('\n\n');
}
