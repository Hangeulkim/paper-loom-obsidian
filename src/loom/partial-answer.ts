/** Only a provider-confirmed output limit may be resumed as a partial chat answer. */
export class OutputLimitError extends Error {
    constructor(readonly partial: string) {
        super(partial.trim() ? 'AI 응답이 출력 한도에서 중단됐습니다.' : 'AI 응답이 출력 한도에서 중단됐습니다. 표시할 본문을 받지 못했습니다.');
    }
}
export async function chatSegment(request:Promise<string>) {
    try { return {text:await request, partial:false}; }
    catch(error) {
        if(error instanceof OutputLimitError && error.partial.trim())return {text:error.partial,partial:true};
        throw error;
    }
}
