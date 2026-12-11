/** Serialize rendered content only. No scripts, hidden application state or remote image loading. */
export function moonlightDomMarkdown(node:Node):string {
 const safeUrl=(value:string,base?:string):string=>{if(!value.trim())return '';try{const url=new URL(value,base);return url.protocol==='https:'?url.href.replace(/[()\s]/g,c=>c==='('? '%28':c===')'?'%29':encodeURIComponent(c)):'';}catch{return '';}};
 const render=(n:Node):string=>{
  if(n.nodeType===3){const text=n.textContent||'';return text.trim()?text.replace(/\s+/g,' ').replace(/([\\*_\[\]])/g,'\\$1'):'';}
  if(n.nodeType!==1)return '';
  const e=n as HTMLElement,tag=e.tagName.toLowerCase();
  if(tag==='button'||e.getAttribute('role')==='button'){const label=e.getAttribute('aria-label')||'';return /Reference.*evidence/i.test(label)?' '+(e.textContent||'').replace(/[\u2066-\u2069]/g,'').trim():'';}
  if(['script','style','svg','iframe'].includes(tag))return '';
  const tex=e.querySelector('annotation[encoding="application/x-tex"]');
  if(e.classList.contains('katex')&&tex)return '$'+tex.textContent+'$';
  if(e.classList.contains('katex-display'))return '\n\n$$\n'+(tex?.textContent||e.textContent)+'\n$$\n\n';
  const content=()=>Array.from(e.childNodes).map(render).join('');
  if(tag==='br')return '  \n';
  if(tag==='img'){const alt=(e.getAttribute('alt')||'원문에서 확인').replace(/([\\\[\]])/g,'\\$1'),url=safeUrl(e.getAttribute('src')||'',e.baseURI);return url?`[이미지: ${alt}](${url})`:`[이미지: ${alt} · 주소 미확보]`;}
  if(tag==='pre'){const text=e.textContent||'',fence='`'.repeat(Math.max(3,...Array.from(text.matchAll(/`+/g),m=>m[0].length+1)));return '\n\n'+fence+'\n'+text+'\n'+fence+'\n\n';}
  if(tag==='code')return '`'+(e.textContent||'').replace(/`/g,'\\`')+'`';
  if(/^h[1-6]$/.test(tag))return '\n\n'+'#'.repeat(Number(tag[1]))+' '+content().trim()+'\n\n';
  if(tag==='strong'||tag==='b')return '**'+content()+'**';
  if(tag==='em'||tag==='i')return '*'+content()+'*';
  if(tag==='a'){const label=content(),url=safeUrl(e.getAttribute('href')||'',e.baseURI);return url?`[${label}](${url})`:label;}
  if(tag==='blockquote')return '\n\n'+content().trim().split('\n').map(line=>'> '+line).join('\n')+'\n\n';
  if(tag==='ul'||tag==='ol'){const start=Number(e.getAttribute('start')||1);return '\n\n'+Array.from(e.children).filter(c=>c.tagName==='LI').map((li,i)=>{const lines=Array.from(li.childNodes).map(render).join('').trim().split('\n');return (tag==='ol'?`${start+i}. `:'- ')+lines[0]+lines.slice(1).map(line=>line.trim()?'\n    '+line:'\n').join('');}).join('\n')+'\n\n';}
  if(tag==='table'){const rows=Array.from(e.querySelectorAll('tr')).map(row=>Array.from(row.children).map(cell=>render(cell).trim().replace(/\n+/g,' ').replace(/\|/g,'\\|')));if(!rows.length)return '';const width=Math.max(...rows.map(r=>r.length)),line=(r:string[])=>'| '+Array.from({length:width},(_,i)=>r[i]||'').join(' | ')+' |';return '\n\n'+[line(rows[0]),line(Array(width).fill('---')),...rows.slice(1).map(line)].join('\n')+'\n\n';}
  if(['p','div','section','tr','hr'].includes(tag))return '\n\n'+content().trim()+'\n\n';
  return content();
 };
 return render(node).trim();
}
