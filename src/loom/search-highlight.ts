export function highlightParts(text:string,terms:string[],wholeWord=false):{text:string;match:boolean}[]{
 const words=[...new Set(terms.map(x=>x.trim()).filter(Boolean))].sort((a,b)=>b.length-a.length);if(!words.length)return [{text,match:false}];
 const pattern=new RegExp(words.map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'giu');const parts=[];let start=0;
 for(const match of text.matchAll(pattern)){const at=match.index!;if(wholeWord&&(/[\p{L}\p{N}_]/u.test(text[at-1]||'')||/[\p{L}\p{N}_]/u.test(text[at+match[0].length]||'')))continue;if(at>start)parts.push({text:text.slice(start,at),match:false});parts.push({text:match[0],match:true});start=at+match[0].length;}
 if(start<text.length)parts.push({text:text.slice(start),match:false});return parts;
}
