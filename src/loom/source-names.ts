/** Only explicit English name (ACRONYM) pairs in the supplied source. */
export function sourceNames(source:string):{name:string;alias:string}[]{
 const pairs=new Map<string,Set<string>>();
 const pattern=/(?:\b(?:[Tt]he|[Aa]|[Aa]n|called|named|of|in)\s+|(?:^|[.!?:;\n])\s*)((?!(?:[Tt]he|[Aa]|[Aa]n|called|named|in)\b)[A-Za-z][A-Za-z-]*(?:\s+(?!(?:[Tt]he|[Aa]|[Aa]n|called|named|in)\b)[A-Za-z][A-Za-z-]*)*)\s*\(([A-Za-z][A-Za-z0-9-]*)\)/g;
 for(const match of source.matchAll(pattern)){
  const alias=match[2];if((alias.match(/[A-Z]/g)||[]).length<2)continue;
  const name=match[1].replace(/\s+/g,' ').trim();
  // More than one definition for an acronym is ambiguous, not a glossary fact.
  const values=pairs.get(alias)||new Set<string>();values.add(name);pairs.set(alias,values);
 }
 return [...pairs].filter(([,names])=>names.size===1).map(([alias,names])=>({alias,name:[...names][0]}));
}
export function sourceNameGuide(source:string):string{
 const names=sourceNames(source);if(!names.length)return '';
 return `\n원문 명칭표 (이 자료에 직접 적힌 이름과 약어):\n${JSON.stringify(names)}\n명칭표의 대상은 name 또는 alias 그대로 쓴다. 해당 이름을 한국어 해부학 이름으로 대체하거나 한국어 이름을 괄호로 덧붙이지 않는다. 설명 문장은 한국어로 쓰되, 명칭과 역할 설명을 구분한다.\n`;
}
