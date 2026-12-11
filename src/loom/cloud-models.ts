import {HttpError, json} from './network';

export async function cloudModels(provider:'openai'|'anthropic', key:string, signal:AbortSignal) {
    const claude = provider === 'anthropic';
    const url = new URL(claude ? 'https://api.anthropic.com/v1/models' : 'https://api.openai.com/v1/models');
    const headers:Record<string,string> = claude ? {'x-api-key':key, 'anthropic-version':'2023-06-01'} : {Authorization:'Bearer '+key};
    if (claude) url.searchParams.set('limit','100');
    const models = new Map<string,{label:string; created:number}>();
    const cursors = new Set<string>();
    for (;;) {
        let page;
        try { page = await json(url.href, signal, {headers, timeoutMs:20000}); }
        catch (error) {
            if (error instanceof HttpError && error.status === 401) throw new Error('키를 인증하지 못했습니다. 복사한 키를 확인하세요.');
            if (error instanceof HttpError && error.status === 403) throw new Error('모델 목록 조회 권한이 없습니다. 키의 권한을 확인하세요.');
            throw error;
        }
        if (!Array.isArray(page?.data)) throw new Error('모델 목록 응답을 읽지 못했습니다.');
        for (const item of page.data) {
            if (typeof item?.id !== 'string' || !item.id) continue;
            const created = claude ? Date.parse(item.created_at) : item.created * 1000;
            models.set(item.id,{
                label:item.display_name || item.id,
                created:Number.isFinite(created) && created > 0 ? created : 0
            });
        }
        if (!claude || !page.has_more) break;
        if (!page.last_id || cursors.has(page.last_id)) throw new Error('다음 모델 목록을 확인할 수 없습니다.');
        cursors.add(page.last_id);
        url.searchParams.set('after_id',page.last_id);
    }
    return [...models]
        .sort(([,a],[,b])=> b.created - a.created || a.label.localeCompare(b.label))
        .map(([id,model])=>[id,model.label] as const);
}
