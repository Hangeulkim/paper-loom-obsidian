/** Apply prose changes without touching fenced blocks or inline code spans. */
function mapProse(text:string,transform:(text:string)=>string):string {
 const inline=(body:string)=>{const pattern=/(?<!\\)(`+)[\s\S]*?\1/g;let result='',at=0;for(const match of body.matchAll(pattern)){result+=transform(body.slice(at,match.index))+match[0];at=match.index!+match[0].length;}return result+transform(body.slice(at));};
 let fence='',chunk='',result='';
 for(const line of text.split(/(?<=\n)/)){
  const marker=line.match(/^\s{0,3}(`{3,}|~{3,})/);
  if(marker){if(!fence){result+=inline(chunk);chunk='';fence=marker[1];result+=line;}else {result+=line;if(marker[1][0]===fence[0]&&marker[1].length>=fence.length)fence='';}continue;}
  if(fence)result+=line;else chunk+=line;
 }
 return result+inline(chunk);
}
/** Translate AI LaTeX delimiters without rewriting code examples or link destinations. */
export function normalizeMathMarkdown(text:string):string {
 return mapProse(text,body=>body.split(/(!?\[[^\]\n]*\]\([^\n]*?\))/g).map((part,i)=>i%2?part:part
  .replace(/(?<!\\)\\\[([\s\S]*?)(?<!\\)\\\]/g,(_all,math:string)=>math.trim()?`\n\n$$\n${math.trim()}\n$$\n\n`:_all)
  .replace(/(?<!\\)\\\(([\s\S]*?)(?<!\\)\\\)/g,(_all,math:string)=>math.trim()?`$${math.trim()}$`:_all)).join(''));
}
function localImportImagePath(path:string):boolean {
 return !/[\\:]|%[0-9a-f]{2}/i.test(path)&&!path.startsWith('/')&&!path.split('/').some(part=>part==='.'||part==='..')&&/\/대화\/첨부\/문라이트 그림 [a-f0-9]{20}\.(png|jpg|gif|webp)$/.test(path);
}
function outsideLinksAndMath(body:string,transform:(text:string)=>string):string {
 return body.split(/(!?\[[^\]\n]*\]\([^\n]*?\)|\$\$[\s\S]*?\$\$|(?<!\\)\$[^\$\n]*\$)/g).map((part,i)=>i%2?part:transform(part)).join('');
}
/** Move a closing punctuation suffix outside bold when a Korean particle blocks
 * CommonMark's closing delimiter. Visible words and whitespace stay unchanged. */
export function repairKoreanEmphasis(text:string):string {
 return mapProse(text,body=>outsideLinksAndMath(body,part=>part
  .replace(/(?<![\\*])\*\*([^*\n$]+?)([\p{P}]+)\*\*(?=[가-힣])/gu,(whole,content:string,punctuation:string,offset:number)=>{
   // Do not reinterpret punctuation-only, escaped, or invalid opening runs.
   if(!/[\p{L}\p{N}]$/u.test(content)||content.includes('\\')||
      (/^[\p{P}]/u.test(content)&&offset>0&&/[\p{L}\p{N}]/u.test(part[offset-1])))return whole;
   return `**${content}**${punctuation}`;
  })));
}
/** Keep research links clickable, allow local attachments, and never load remote images automatically. */
export function researchMarkdown(text:string,disclosures:'callout'|'html'|'plain'='callout',normalizeMath=true):string {
    const safe=mapProse(repairKoreanEmphasis(normalizeMath?normalizeMathMarkdown(text):text),prose=>prose.replace(/!\[\[/g,'[[')
        .replace(/!\[([^\]]*)\](\s*\([^\n]*?\)|\s*\[[^\]]*\])/g,(whole,alt:string,target:string)=>{
            const match=target.match(/^\s*\(<([^<>\r\n]+)>\)$/),path=match?.[1];
            const local=path&&localImportImagePath(path);
            return local?whole:`[이미지: ${alt}]${target}`;
        })
        .replace(/<\/?[a-z][a-z0-9-]*(?=\s|\/?>)[^>]*>/gi,tag=>{
            if(tag.startsWith('<')&&tag.endsWith('>')&&localImportImagePath(tag.slice(1,-1)))return tag;
            // Preserve quiz disclosure structure only, with every attribute removed.
            const match=tag.match(/^<(\/?)(details|summary)(?=\s|\/?>)/i);
            return match&&disclosures!=='plain'?`<${match[1]}${match[2].toLowerCase()}>`:'';
        }));
    if(disclosures!=='callout')return safe;
    // MarkdownRenderer parses blank-separated HTML blocks independently. Native
    // Obsidian callouts keep Markdown paragraphs and quotes inside one disclosure.
    return mapProse(safe,prose=>prose.replace(/<details>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi,(_all,title:string,body:string)=>
        `\n\n> [!info]- ${title.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim()||'펼쳐 보기'}\n${body.trim().split('\n').map(line=>'> '+line).join('\n')}\n\n`)
        .replace(/<\/?(?:details|summary)>/gi,''));
}
/** Repair serializer indentation outside code fences; leave words and source records intact. */
export function repairImportedMarkdown(text:string):string {
 // Moonlight's text-node serializer escapes literal markers left by its renderer.
 // Recover only the observed paired bold + punctuation + Korean-particle form.
 const imported=mapProse(text,body=>outsideLinksAndMath(body,part=>part.replace(/(?<!\\)\\\*\\\*([^\\*\n$]+[\p{P}])\\\*\\\*(?=[가-힣])/gu,'**$1**')));
 const repaired=repairKoreanEmphasis(imported);
 let fence='',blank=0;const lines:string[]=[];
 for(const line of repaired.split('\n')){
  const marker=line.match(/^\s{0,3}(`{3,}|~{3,})/);
  if(marker){if(!fence)fence=marker[1];else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length)fence='';lines.push(line);blank=0;continue;}
  if(fence){lines.push(line);continue;}
  if(!line.trim()){if(blank++<1)lines.push('');}else{blank=0;lines.push(line);}
 }
 return lines.join('\n');
}
