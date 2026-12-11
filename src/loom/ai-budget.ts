export class AiRequestLimitError extends Error {
 constructor(limit:number){super(`이 작업의 AI 분석 시도 한도 ${limit}회에 도달했습니다. 다음 AI 요청은 보내지 않았으며 이미 저장한 자료는 유지합니다.`);this.name='AiRequestLimitError';}
}
export class AiRequestBudget {
 private count=0;
 constructor(readonly limit:number){if(!Number.isSafeInteger(limit)||limit<0)throw new Error('AI 분석 시도 한도는 0 이상의 정수입니다. 0은 수량 제한 없음입니다.');}
 take(){if(this.limit>0&&this.count>=this.limit)throw new AiRequestLimitError(this.limit);this.count++;}
 get used(){return this.count;}
}

export interface AiPrice {inputUsdPerMillion:number;outputUsdPerMillion:number;cachedInputUsdPerMillion?:number;cacheWriteUsdPerMillion?:number;inputMarginPercent?:number}
export function aiPriceKey(provider:string,model:string,endpoint=''){return JSON.stringify([provider,model,endpoint]);}
export class AiCostLimitError extends Error {
 constructor(limit:number){super(`이 작업의 API 비용 한도 $${limit}에 도달합니다. 다음 생성 요청은 보내지 않았으며 이미 저장한 자료는 유지합니다.`);this.name='AiCostLimitError';}
}
export class AiCostBudget {
 private reservedUnits=0;
 private count=0;
 private readonly limitUnits:number;
 constructor(readonly limitUsd:number){
  if(!Number.isFinite(limitUsd)||limitUsd<0)throw new Error('API 비용 한도는 0 이상의 USD 금액입니다. 0은 금액 제한 없음입니다.');
  this.limitUnits=Math.floor(limitUsd*1e9);
  if(!Number.isSafeInteger(this.limitUnits)||(limitUsd>0&&this.limitUnits<1))throw new Error('API 비용 한도가 지원하는 금액 범위를 벗어났습니다.');
 }
 affordableOutput(inputTokens:number,price:AiPrice){
  if(price.outputUsdPerMillion===0)return Number.MAX_SAFE_INTEGER;
  const inputCost=Math.ceil(inputTokens*(1+(price.inputMarginPercent??10)/100))*price.inputUsdPerMillion;
  const remaining=(this.limitUnits-this.reservedUnits)/1000-inputCost;
  const tokens=Math.floor(remaining/price.outputUsdPerMillion);
  if(tokens<1)throw new AiCostLimitError(this.limitUsd);
  return tokens;
 }
 reserve(inputTokens:number,maxOutputTokens:number,price:AiPrice){
  if(!Number.isSafeInteger(inputTokens)||inputTokens<0||!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<1)throw new Error('비용을 계산할 입력량 또는 최대 출력량을 확인하지 못했습니다. 생성 요청은 보내지 않았습니다.');
  const margin=price.inputMarginPercent??10;
  for(const value of [price.inputUsdPerMillion,price.outputUsdPerMillion,margin])if(!Number.isFinite(value)||value<0)throw new Error('현재 모델의 입력·출력 단가와 입력 여유율을 설정하세요. 생성 요청은 보내지 않았습니다.');
  const usd=(Math.ceil(inputTokens*(1+margin/100))*price.inputUsdPerMillion+maxOutputTokens*price.outputUsdPerMillion)/1e6;
  const units=Math.ceil(usd*1e9);
  if(!Number.isSafeInteger(units)||!Number.isSafeInteger(this.reservedUnits+units))throw new Error('API 비용 계산 범위를 벗어났습니다. 생성 요청은 보내지 않았습니다.');
  if(this.limitUsd>0&&this.reservedUnits+units>this.limitUnits)throw new AiCostLimitError(this.limitUsd);
  this.reservedUnits+=units;this.count++;
  return units/1e9;
 }
 get reservedUsd(){return this.reservedUnits/1e9;}
 get requests(){return this.count;}
}
