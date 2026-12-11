export const importanceLabels = {core:'핵심', high:'우선', normal:'미지정'} as const;
export type PaperImportance = keyof typeof importanceLabels;

export function importanceRank(importance?:PaperImportance):number {
    return importance==='core'?2:importance==='high'?1:0;
}

export function normalizeTags(values: readonly string[]):string[] {
    const tags=new Map<string,string>();
    for(const value of values){
        const tag=value.normalize('NFKC').trim().replace(/^#+/,'').replace(/\s+/g,'-');
        if(tag && !tags.has(tag.toLowerCase()))tags.set(tag.toLowerCase(),tag);
    }
    return [...tags.values()];
}

export function tagSearch(query:string):{text:string;tags:string[]} {
    const tags:string[]=[];
    const text=query.replace(/(^|\s)#([\p{L}\p{N}_/-]+)/gu,(_match,space,tag)=>{
        tags.push(tag);
        return space;
    }).trim();
    return {text,tags:normalizeTags(tags).map(tag=>tag.toLowerCase())};
}
