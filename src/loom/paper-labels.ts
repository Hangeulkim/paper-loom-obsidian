import type {ResearchPaper} from './domain';
import type {PaperTerm} from './prompts';
import {keywordGroups,keywordKey,validKeyword} from './research-keywords';

export const importanceLabels = {core:'핵심', high:'우선', normal:'미지정'} as const;
export type PaperImportance = keyof typeof importanceLabels;

export function paperImportance(paper:ResearchPaper):PaperImportance {
    return paper.importance??(paper.suggestedPriority?'high':'normal');
}

export function labelsFromAnalysis(terms:PaperTerm[],paper:ResearchPaper,library:ResearchPaper[]){
    const researchKeywords=new Map<string,string>();
    for(const label of paper.researchKeywords??[])researchKeywords.set(keywordKey(label),label);
    for(const {term:label} of terms){
        const key=keywordKey(label);
        if(validKeyword(key)&&!researchKeywords.has(key))researchKeywords.set(key,label);
    }
    const termNames=new Set(terms.flatMap(term=>[term.term,...term.aliases]).map(keywordKey));
    const tags=paper.tags??normalizeTags(library.flatMap(item=>item.tags??[])
        .filter(tag=>termNames.has(keywordKey(tag))&&validKeyword(tag)));
    let suggestedPriority:ResearchPaper['suggestedPriority'];
    for(const core of library){
        if(core.id===paper.id||core.importance!=='core')continue;
        const keywords=new Set(keywordGroups(core).flat());
        const sharedTerms=terms.filter(term=>[term.term,...term.aliases].some(name=>keywords.has(keywordKey(name))))
            .map(term=>term.term);
        if(sharedTerms.length>=2&&sharedTerms.length>(suggestedPriority?.sharedTerms.length??0)){
            suggestedPriority={paperTitle:core.title,sharedTerms};
        }
    }
    return {researchKeywords:[...researchKeywords.values()],tags:tags.length?tags:paper.tags,suggestedPriority};
}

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
