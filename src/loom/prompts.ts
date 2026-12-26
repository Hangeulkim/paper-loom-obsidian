import {keywordKey,unambiguousGroups} from './research-keywords';
export interface QuickPrompt { id:string; title:string; text:string }
const PREVIOUS_DEFAULT_PROMPTS:QuickPrompt[]=[
 {id:"detail",title:"논문 자세히 설명",text:"이 논문을 비전공자도 이해할 만큼 자세히 설명하세요. 제공된 원문으로 확인 가능한 내용만 사용하세요.\n순서: 1) 연구가 해결하려는 문제와 기존 지식의 빈틈 2) 연구 질문과 가설 3) 대상·조건·대조군·측정값·실험 흐름 4) 분석 방법의 입력→계산→출력과 선택 이유 5) 핵심 결과와 근거 6) 저자의 해석과 가능한 대안 7) 한계와 후속 질문.\n용어는 처음 등장할 때 원문 이름, 한국어 뜻, 이 연구에서 하는 일을 설명하세요. 결과마다 어떤 조건을 비교했는지 밝혀 주세요. 수치·표본 수·페이지는 원문에서 확인한 것만 표시하세요. 인과관계와 상관관계를 구분하고, 자료 일부만 제공됐다면 빠진 범위를 먼저 밝히세요. 확인되지 않은 항목은 '제공 자료에서 확인할 수 없음'으로 표시하세요. 단순한 짧은 요약으로 끝내지 마세요."},
 {id:"figures",title:"Figure별 설명",text:"제공된 자료에서 확인할 수 있는 Figure를 번호와 패널 순서로 설명하세요. 실제 이미지/캡션/본문 중 무엇을 근거로 읽었는지 먼저 밝히세요.\n각 패널은 1) 무엇을 검증하는 실험인지 2) 대상, 조작 조건, 대조군 3) x축·y축·단위·색·기호의 뜻 4) 실제 관찰한 패턴과 조건별 결과 5) 통계 표기와 확인 가능한 수치 6) 결론과 판단 한계 순서로 설명하세요.\n캡션/본문만 있고 이미지가 없으면 그림의 색, 점 위치, 형태를 봤다고 말하지 마세요. 제공되지 않은 Figure/패널은 확인할 수 없다고 표시하세요. 잘 안 읽히는 수치는 판독 불확실로 표시하세요. 모의 자료와 실제 기록, 추정값과 정답, 관찰과 저자 해석을 구분하세요. 근거 PDF 페이지와 캡션 문장을 붙이고, 통계적으로 유의하지 않은 결과를 효과가 없다는 증명으로 바꾸지 마세요."},
 {id:"methods",title:"Method 자세히 설명",text:"이 논문의 Method를 재현할 절차를 이해할 수 있도록 자세히 설명하세요. 자료에 없는 단계나 값을 임의로 채우지 마세요.\n1) 연구 목적과 설계 2) 대상, 표본 수, 선정/제외 기준 3) 실험군·대조군·배정/눈가림 4) 준비→자극/과제→기록→전처리→분석 절차 5) 장비/신호/변수/단위와 주요 매개변수 6) 통계 검정, 반복 측정, 다중 비교와 통제 조건 7) 결과로 얻는 값과 해석 8) 재현에 필요한데 제공 자료에서 빠진 정보.\n각 단계에 입력, 실제 수행한 일, 출력, 필요한 이유를 연결하세요. 비슷한 다른 논문의 방법을 이 논문의 방법으로 섞지 마세요. 중요한 수치와 조건은 근거 페이지 또는 원문 문장과 함께 적고, 원문에 없는 일반적인 설명은 '일반적 배경 설명'으로 구분하세요."},
 {id:"limits",title:"한계와 후속 질문",text:"결론의 타당성과 한계를 검토하세요. 먼저 주요 주장마다 '주장→원문에서 확인한 결과→그 결과가 지지하는 범위'를 짝지어 적으세요.\n다음으로 표본과 대상, 대조군/교란 변수, 측정/분석, 통계와 일반화 범위 중 제공 자료로 확인할 수 있는 한계를 설명하세요. 저자가 명시한 한계와 당신이 제안한 검토 질문은 구분하세요.\n상반된 해석을 제시하려면 같은 대상·조건·측정 결과를 놓고 비교하세요. 키워드만 비슷한 다른 논문을 반박 증거로 쓰지 마세요. 대안 설명마다 이를 구분할 추가 관측이나 실험을 한 가지 연결하세요. 마지막에는 확인되지 않은 정보와 후속 질문을 적으세요. 근거 없는 비판이나 실제로 수행하지 않은 검증을 했다고 말하지 마세요."}
];
const PRIOR_QUICK_PROMPTS:QuickPrompt[]=[
 {id:'detail',title:'논문 자세히 설명',text:'기존 연구로 풀리지 않은 질문부터 시작해, 저자가 어떤 실험이나 분석으로 답했는지 설명해 주세요. 가장 중요한 비교에서 무엇을 측정했고 어떤 결과가 나왔나요? 그 결과 때문에 무엇을 새로 말할 수 있는지, 근거 Figure 또는 원문 페이지와 연결해 주세요.'},
 {id:'figures',title:'Figure별 설명',text:'각 Figure를 순서대로 읽어 주세요. 왜 이 그림이 필요했나요? 각 패널에서 독자가 어디를 보고 무엇과 비교해야 하나요? 도식은 구성 요소와 실제 절차를, 데이터 패널은 점·선·색 중 의미 있는 표시 하나가 어떤 관측에서 나왔는지 풀어 주세요. 실제 보이는 차이 또는 캡션이 보고한 결과와 연구 질문에 대한 의미를 이어 설명해 주세요. 이미지를 볼 수 없는 부분도 캡션과 본문으로 답할 수 있는 내용은 설명해 주세요.'},
 {id:'methods',title:'Method 자세히 설명',text:'실험 한 번이나 데이터 한 건을 따라 이 연구를 다시 읽어 주세요. 누가 어떤 조건에서 무엇을 했고 연구자는 대상의 어떤 신호나 행동을 어디서 무엇으로 어떻게 기록했나요? 원자료 예시 하나가 전처리·정렬·집계를 거쳐 어떤 Figure의 점이나 선이 되는지, 각 단계가 왜 필요한지 원문에 따라 설명해 주세요. 기록값과 계산값을 구분하고 관련 Methods 절이나 PDF 페이지를 붙여 주세요.'},
 {id:'limits',title:'한계와 후속 질문',text:'핵심 결과 하나를 골라 관찰된 차이, 이를 설명하는 저자의 해석, 같은 관찰을 설명할 다른 가능성을 연결해 주세요. 실제 대조 조건이 어느 설명을 구분했나요? 남은 두 설명이 서로 다른 예측을 내는 조건 하나와 그때 측정할 값을 제안해 주세요.'}
];
const authorContextByPrompt:Record<string,string>={
 detail:'핵심 결과를 저자가 어떻게 해석했는지 Discussion에서 찾아 연결하고, 저자가 명시한 한계와 이 자료로 판단할 수 있는 범위를 짚어 주세요.',
 figures:'캡션 외에도 각 Figure를 인용하는 Results와 관련 Discussion을 읽어, 관찰된 결과, 저자의 해석과 근거, 저자가 밝힌 한계를 페이지와 함께 설명해 주세요.',
 methods:'왜 이 방법이나 대조 조건을 택했는지 Introduction·Methods·Results의 근거를 찾고, Discussion에서 저자가 결과를 어떻게 해석했고 방법의 어떤 한계를 인정했는지 페이지와 함께 설명해 주세요.',
};
const AUTHOR_CONTEXT_DEFAULT_PROMPTS:QuickPrompt[]=PRIOR_QUICK_PROMPTS.map(prompt=>authorContextByPrompt[prompt.id]
 ? {...prompt,text:prompt.text+'\n'+authorContextByPrompt[prompt.id]} : prompt);
const procedureByPrompt:Record<string,string>={
 detail:'과제의 사전 훈련이 실험 해석에 중요하면 본 실험까지의 훈련 단계, 각 단계에서 수행한 행동과 통과 기준을 설명하고 실제 수행 수치와 구분해 주세요.',
 figures:'Figure가 과제나 훈련을 도식화한다면 Methods에서 해당 단계의 실제 절차, 과제·단서 변화, 통과 기준과 관측된 성적을 찾아 설명해 주세요.',
 methods:'사전 훈련이 있었다면 단계별 과제와 행동·단서·보상, 세션과 시행 수, 다음 단계로 넘어가는 기준을 시간 순서로 보여 주세요. 기준과 실제 성적에는 각각 근거를 붙여 주세요.',
};
const PROCEDURE_DEFAULT_PROMPTS:QuickPrompt[]=AUTHOR_CONTEXT_DEFAULT_PROMPTS.map(prompt=>procedureByPrompt[prompt.id]
 ? {...prompt,text:prompt.text+'\n'+procedureByPrompt[prompt.id]} : prompt);
const termsByPrompt:Record<string,string>={
 detail:'이 논문이 정한 과제·조건·집단명과 주요 지표는 처음 나올 때 뜻을 풀어 주세요. 같은 시행을 예로 들어 조건마다 무엇이 달라지는지 보여 주세요.',
 figures:'축, 색, 기호, 조건명이 실제로 무엇을 가리키는지 처음 나올 때 설명해 주세요. 범례에 뜻만 있고 계산이나 배정 기준이 Methods에 있으면 두 근거를 연결해 주세요.',
 methods:'저자가 붙인 조건·집단·단계 이름과 약어는 실제 배정이나 절차를 설명할 때 함께 정의해 주세요.',
};
export const DEFAULT_PROMPTS:QuickPrompt[]=PROCEDURE_DEFAULT_PROMPTS.map(prompt=>termsByPrompt[prompt.id]
 ? {...prompt,text:prompt.text+'\n'+termsByPrompt[prompt.id]} : prompt);
export function validPrompt(title:string,text:string):{title:string;text:string}{
 title=title.trim();text=text.trim();if(!title||!text)throw new Error('질문 이름과 내용을 입력하세요.');return {title,text};
}
export interface PaperTerm {term:string;meaning:string;aliases:string[];evidence:string;page?:number}
export function parseTerms(answer:string,source:string):PaperTerm[]{
 const raw=JSON.parse(answer.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));
 if(!Array.isArray(raw))throw new Error('단어 정리 응답 형식을 확인하지 못했습니다.');
 const seen=new Set<string>();
 const terms:PaperTerm[]=[];
 const normalized=source.replace(/\s+/g,' ');
 for(const item of raw){
    if(!item||typeof item.term!=='string'||!item.term.trim()||item.term.length>100||
        typeof item.meaning!=='string'||!item.meaning.trim()||item.meaning.length>2000||
        typeof item.evidence!=='string'||item.evidence.trim().length<8)continue;
    const evidence=item.evidence.trim().replace(/\s+/g,' ');
    if(!normalized.includes(evidence))continue;
    if(!Array.isArray(item.aliases)||item.aliases.some((a:unknown)=>typeof a!=='string'||a.length>100))continue;
    const key=keywordKey(item.term);
    if(seen.has(key))continue;
    seen.add(key);
    const aliases=item.aliases.map((a:string)=>a.trim()).filter((a:string)=>a&&keywordKey(a)!==key);
    terms.push({term:item.term.trim(),meaning:item.meaning.trim(),aliases,evidence});
 }
 if(raw.length&&!terms.length)throw new Error('단어 정리의 근거 문장이 원문과 일치하지 않습니다.');
 return terms;
}
export function termMap(papers:{id:string;terms?:PaperTerm[]}[]){
    const display=new Map<string,string>();
    const keys=unambiguousGroups(papers.map(p=>(p.terms||[]).map(t=>
        [t.term,...t.aliases].map(name=>{
            const key=keywordKey(name);
            if(!display.has(key))display.set(key,name);
            return key;
        }).filter(Boolean)
    )));
    const groups:{term:string;keys:Set<string>;papers:Set<string>}[]=[];
    for(const [index,paper] of papers.entries()){
        for(const words of keys[index]){
            const matches=groups.filter(group=>words.some(key=>group.keys.has(key)));
            const target=matches[0]??{term:display.get(words[0])!,keys:new Set<string>(),papers:new Set<string>()};
            if(!matches.length)groups.push(target);
            target.papers.add(paper.id);
            for(const word of words)target.keys.add(word);
            for(const other of matches.slice(1)){
                for(const key of other.keys)target.keys.add(key);
                for(const id of other.papers)target.papers.add(id);
                groups.splice(groups.indexOf(other),1);
            }
        }
    }
    return groups.filter(group=>group.papers.size>1)
        .map(group=>({term:group.term,papers:[...group.papers],keys:group.keys}))
        .sort((a,b)=>b.papers.length-a.papers.length||a.term.localeCompare(b.term));
}

const LEGACY_DEFAULT_PROMPTS:QuickPrompt[]=[{"id": "detail", "title": "논문 자세히 설명", "text": "이 논문을 최대한 자세히 설명해주세요. 연구 배경과 질문, 가설, 실험 설계, 결과, 해석, 한계를 차례로 다루고 원문 페이지를 근거로 제시하세요. 확인하지 못한 내용은 추정하지 마세요."}, {"id": "figures", "title": "Figure별 설명", "text": "이 논문의 Figure를 순서대로 설명해주세요. 각 패널의 실험 조건, 축, 범례, 대조군, 결과와 저자의 해석을 구분하고 원문 근거를 제시하세요. 그림을 직접 확인하지 못한 경우 그 한계를 밝히세요."}, {"id": "methods", "title": "Method 자세히 설명", "text": "이 논문의 Method를 최대한 자세히 설명해주세요. 대상, 표본 수, 실험군과 대조군, 절차, 측정, 분석 방법, 통제 조건과 재현에 필요한 정보를 원문 근거와 함께 정리하세요."}, {"id": "limits", "title": "한계와 후속 질문", "text": "이 논문의 결론을 뒷받침하는 근거와 한계를 구분하고, 대안 설명과 후속 실험으로 확인할 질문을 정리해주세요."}];
export function upgradeDefaultPrompts(items:QuickPrompt[]):QuickPrompt[]{return items.map(item=>{const old=[...LEGACY_DEFAULT_PROMPTS,...PREVIOUS_DEFAULT_PROMPTS,...PRIOR_QUICK_PROMPTS,...AUTHOR_CONTEXT_DEFAULT_PROMPTS,...PROCEDURE_DEFAULT_PROMPTS].find(x=>x.id===item.id&&x.title===item.title&&x.text===item.text);return old?{...DEFAULT_PROMPTS.find(x=>x.id===item.id)!}:item;});}
