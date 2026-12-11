import { createHash } from 'node:crypto';

const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
function ordered(value:unknown):unknown {
    if(Array.isArray(value))return value.map(ordered);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,ordered(item)]));
    return value;
}
/** Preserve node/edge order (z-order) but ignore JSON whitespace and key order. */
export function canvasHashes(raw:string):{content:string;formatted:string;raw:string} {
    const rawHash=hash(raw);
    try{const value=JSON.parse(raw);return {content:hash(JSON.stringify(ordered(value))),formatted:hash(JSON.stringify(value,null,2)),raw:rawHash};}
    catch{return {content:rawHash,formatted:rawHash,raw:rawHash};}
}
