import { providerUnavailable } from './network';
import { checkScope, identity, samePaper, uniquePapers, tokens, type ResearchPaper, type Scope } from './domain';

export interface DiscoveryOptions { scope: Scope; depth: number; requestLimit: number; seedLimit?:number }
export interface DiscoveryRun {
    options: DiscoveryOptions;
    candidates: ResearchPaper[];
    frontier: { paper: ResearchPaper; depth: number }[];
    visited: string[];
    requests: number;
    status: 'running' | 'paused' | 'complete' | 'limited';
    warnings: string[];
    webSearch?:Omit<import('./web-search').WebSearchReport,'papers'>;
}
export function createDiscovery(seeds: ResearchPaper[], options: DiscoveryOptions): DiscoveryRun {
    checkScope(options.scope);
    if (!Number.isSafeInteger(options.depth) || options.depth < 0)
        throw new Error('탐색 깊이는 0 이상의 정수로 지정하세요.');
    if (!Number.isSafeInteger(options.requestLimit) || options.requestLimit < 1)
        throw new Error('참고문헌 조회 한도는 1 이상의 정수로 지정하세요.');
    if(options.seedLimit!==undefined&&(!Number.isSafeInteger(options.seedLimit)||options.seedLimit<0))throw new Error('첫 검색 논문 수는 0 이상의 정수로 지정하세요.');
    const unique = uniquePapers(seeds);
    return { options, candidates: unique.slice(0, options.scope.limit), frontier: unique.map(p => ({ paper: p, depth: 0 })), visited: [], requests: 0, status: 'paused', warnings: [] };
}
export function seedSearchScope(options:DiscoveryOptions):Scope {
    createDiscovery([],options);
    return {...options.scope,limit:options.depth&&options.seedLimit?Math.min(options.seedLimit,options.scope.limit):options.scope.limit};
}
export function matchesScope(p: ResearchPaper, scope: Scope): boolean {
    if (p.year < scope.fromYear) return false;
    const query = tokens(scope.query), words = new Set(tokens(`${p.title} ${p.abstract || ''}`));
    // Database relevance search also runs upstream. Local lexical overlap is a second, transparent guard.
    return query.length > 0 && query.some(t => words.has(t));
}
export async function discover(run: DiscoveryRun, references: (paper: ResearchPaper, scope: Scope, signal: AbortSignal) => Promise<ResearchPaper[]>, checkpoint: () => Promise<void>, signal: AbortSignal): Promise<void> {
    run.status = 'running';
    await checkpoint();
    try {
        while (run.frontier.length && run.candidates.length < run.options.scope.limit) {
            signal.throwIfAborted();
            const item = run.frontier[0], key = identity(item.paper);
            if (item.depth >= run.options.depth || run.visited.includes(key)) { run.frontier.shift(); continue; }
            if (run.requests >= run.options.requestLimit) { run.status = 'limited'; break; }
            // Reserve the request before I/O so interrupted requests still count against the limit.
            run.requests++;
            await checkpoint();
            let found: ResearchPaper[];
            try { found = await references(item.paper, run.options.scope, signal); }
            catch (e) {
                if (signal.aborted || providerUnavailable(e)) throw e;
                run.warnings.push(`${item.paper.title}: ${e instanceof Error ? e.message : String(e)}`);
                found = [];
            }
            signal.throwIfAborted();
            run.frontier.shift(); run.visited.push(key);

            for (const p of found) {
                if (run.candidates.length >= run.options.scope.limit) break;
                if (run.candidates.some(x => samePaper(x, p)) || !matchesScope(p, run.options.scope)) continue;
                run.candidates.push(p);
                run.frontier.push({ paper: p, depth: item.depth + 1 });
            }
            await checkpoint();
        }
        if (run.options.depth === 0) run.frontier = [];
        if (run.status !== 'limited') run.status = run.frontier.length && run.candidates.length >= run.options.scope.limit ? 'limited' : 'complete';
    } catch (e) { run.status = 'paused'; throw e; }
    finally { await checkpoint(); }
}
