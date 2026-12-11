export interface ResearchIntent {goal:string;query:string;criteria:string[];clarification:string}
export const INTENT_SCHEMA={type:'object',properties:{goal:{type:'string'},query:{type:'string'},criteria:{type:'array',items:{type:'string'}},clarification:{type:'string'}},required:['goal','query','criteria','clarification'],additionalProperties:false};
export function intentPrompt(goal:string):string {
 if(!goal.trim())throw new Error('하려는 작업과 필요한 논문을 설명하세요.');
 return `작업: 사용자의 목적을 외부 논문 검색 API에 보낼 검색어로 바꾸는 것이다. 논문을 직접 찾았다고 말하지 않는다.
수행 순서:
1. 무엇을 만들거나 분석하려는지, 분야, 대상, 방법, 비교 조건을 사용자 문장에서 찾는다.
2. 의미가 확실한 핵심 개념을 학술 영어로 옮긴다. query는 검색에 필요한 대상/현상/방법을 공백으로 연결한 한 검색식이다. 장황한 완전한 질문, 한국어 요청 문구, 꾸며낸 DOI/논문 제목은 넣지 않는다.
3. criteria에는 찾은 논문에서 실제 확인할 적합성 조건을 한국어로 쓴다. 사용자 목적에 없는 효과/성능을 이미 검증된 사실로 쓰지 않는다.
4. 검색 방향을 결정할 수 없는 다의어만 clarification으로 묻는다. 뜻이 확실한 요청은 clarification을 빈 문자열로 두고 바로 검색식을 쓴다.
5. goal, query, criteria, clarification 네 키를 모두 가진 JSON 객체 하나를 출력한다. criteria는 문자열 배열이다. 추가 키, 코드 블록, 앞뒤 설명을 쓰지 않는다.
형식 예시: 사용자 '신경 세포 배양용 하이드로젤 제작 방법을 찾는다' → {"goal":"신경 세포 배양용 하이드로젤 제작 방법 조사","query":"hydrogel neural cell culture scaffold fabrication","criteria":["고분자 조성과 가교 방법","강성과 세포 생존율 측정"],"clarification":""}.
모호한 예시: 사용자 '매트릭스를 만들 논문' → {"goal":"매트릭스 제작 자료 조사","query":"","criteria":[],"clarification":"수학 행렬, 재료 scaffold, 세포외기질 중 어떤 뜻이며 무엇에 사용할 예정인가요?"}.
예시는 형식만 참고하고 실제 사용자의 개념으로 새로 작성한다.
사용자의 작업 목적을 논문 검색 방향으로 바꾸세요. 논문 이름이나 DOI를 만들어내지 마세요. JSON만 반환: {"goal":"한국어 목적 해석","query":"학술 검색에 적합한 핵심 영문 검색어","criteria":["논문에서 확인해야 할 방법·대상·조건"],"clarification":"검색 전 꼭 필요한 확인 질문. 없으면 빈 문자열"}. 목적의 분야·대상이 불명확하면 clarification을 쓰고 query는 빈 문자열로 두세요. matrix/매트릭스는 수학 행렬, 재료 scaffold, 세포외기질 등 의미가 달라 분야를 임의로 결정하지 마세요. 확실한 목적은 불필요하게 질문하지 말고 검색어를 작성하세요. 사용자가 원문을 제공한 것이 아니므로 연구 효과를 사실로 단정하지 마세요.\n사용자 목적: ${goal}`;
}
export function parseIntent(answer:string):ResearchIntent {
 const d=JSON.parse(answer.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));
 if(typeof d.goal!=='string'||!d.goal.trim()||typeof d.query!=='string'||typeof d.clarification!=='string'||!Array.isArray(d.criteria)||d.criteria.some((x:unknown)=>typeof x!=='string'||!x.trim())||(!d.query.trim()&&!d.clarification.trim()))throw new Error('검색 방향 응답 형식을 확인하지 못했습니다. 목적을 구체적으로 입력하고 다시 시도하세요.');
 return {goal:d.goal.trim(),query:d.query.trim(),criteria:d.criteria,clarification:d.clarification.trim()};
}
