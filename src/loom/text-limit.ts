/** A user-selected character ceiling; zero keeps the complete source. */
export function textLimit(text:string,limit:number,label:string):string{
    if(!Number.isSafeInteger(limit)||limit<0)throw new Error(`${label} 한도는 0 이상의 정수입니다. 0은 제한 없음입니다.`);
    return limit===0?text:text.slice(0,limit);
}
export function requireWithinTextLimit(text:string,limit:number,label:string):void{
    textLimit('',limit,label);
    if(limit>0&&text.length>limit)throw new Error(`${label}이 설정한 ${limit.toLocaleString()}자 한도를 초과했습니다. 설정에서 한도를 늘리거나 0(제한 없음)을 지정하세요.`);
}
