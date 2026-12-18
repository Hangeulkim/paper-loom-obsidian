import * as https from 'node:https';
import { lookup } from 'node:dns';
import { isIP } from 'node:net';
export function publicAddress(address:string):boolean {
    if(isIP(address)===4){const [a,b]=address.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19));}
    return isIP(address)===6&&/^[23]/i.test(address)&&!/^2001:db8:/i.test(address)&&!/^2002:/i.test(address);
}
export class HttpError extends Error { constructor(public status:number,readonly retryAfter?:string) { super(`서버 응답 ${status}${status === 429 ? ' · 요청 제한입니다. 잠시 후 다시 시도하세요.' : ''}`); this.name='HttpError'; } }
export class HttpTimeoutError extends Error { constructor(){super('요청 시간이 초과되었습니다. 다시 시도하세요.');this.name='HttpTimeoutError';} }
export function providerUnavailable(error:unknown):boolean {return error instanceof HttpError&&[401,402,403,429].includes(error.status);}
export interface HttpResult {
    status: number;
    finalUrl?: string;
    bytes: Buffer;
    headers: Record<string, string | string[] | undefined>;
}
export async function http(url: string, signal: AbortSignal, options: {
    method?: string;
    body?: string;
    headers?: Record<string, string>;
    limit?: number;
    timeoutMs?: number;
    onData?:(chunk:Buffer)=>void;
} = {}, depth = 0): Promise<HttpResult> {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password || /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|\[)/.test(u.hostname))
        throw new Error('공개 HTTPS 주소만 사용할 수 있습니다.');
    const timeout=options.timeoutMs??45000;
    if(!Number.isSafeInteger(timeout)||timeout<0||timeout>2147483647)throw new Error('요청 대기 시간은 0~2147483647밀리초의 정수로 지정하세요. 0은 시간 제한 없음입니다.');
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const req = https.request(u, { lookup:(host,opts,callback)=>{lookup(host,{all:true,verbatim:true},(error,addresses)=>{const allowed=addresses?.filter(a=>publicAddress(a.address))||[];if(error||!allowed.length){(callback as any)(error||new Error('공개 서버 주소를 확인하지 못했습니다.'));return;}if(opts.all)(callback as any)(null,allowed);else (callback as any)(null,allowed[0].address,allowed[0].family);});}, method: options.method || 'GET', headers: { 'User-Agent': 'PaperLoom/0.1 (academic research)', ...options.headers }, signal }, res => {
            if (res.statusCode && [301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                res.resume();
                if (depth >= 4)
                    return reject(new Error('리다이렉트가 너무 많습니다.'));
                if (options.body || Object.keys(options.headers || {}).some(name => /^(authorization|x-api-key)$/i.test(name)))
                    return reject(new Error('AI 요청 리다이렉트를 거부했습니다.'));
                http(new URL(res.headers.location, u).href, signal, options, depth + 1).then(resolve, reject);
                return;
            }
            const chunks: Buffer[] = [];
            let size = 0;
            res.on('data', (c: Buffer) => { size += c.length; if (size > (options.limit || 25 * 1024 * 1024)) {
                req.destroy(new Error('응답이 크기 제한을 초과했습니다.'));
                return;
            }
                if(options.onData&&res.statusCode===200){
                    try{options.onData(c);}catch(error){req.destroy(error instanceof Error?error:new Error(String(error)));}
                }else chunks.push(c);
            });
            res.on('end', () => resolve({ status: res.statusCode || 0, finalUrl:u.href, bytes: Buffer.concat(chunks), headers: res.headers }));
            res.on('error', reject);
        });
        const timer = timeout>0?setTimeout(() => req.destroy(new HttpTimeoutError()), timeout):undefined;
        req.on('close', () => clearTimeout(timer));
        req.on('error', reject);
        if (options.body)
            req.write(options.body);
        req.end();
    });
}
export async function json(url: string, signal: AbortSignal, opts: Parameters<typeof http>[2] = {}): Promise<any> {
    const r=await http(url,signal,opts);
    if(r.status!==200){
        const retryAfter=r.headers['retry-after'];
        throw new HttpError(r.status,typeof retryAfter==='string'?retryAfter:undefined);
    }
    return JSON.parse(r.bytes.toString('utf8'));
}
export function checkPdf(bytes: Buffer): void { if (bytes.length < 10 || !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-')))
    throw new Error('PDF 대신 웹페이지가 반환되었습니다. 원문 링크에서 확인하세요.'); }
