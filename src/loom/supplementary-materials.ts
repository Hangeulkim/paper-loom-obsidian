import { canonicalDoi, type ResearchPaper } from './domain';
import { http } from './network';
import { findEuropeFullText } from './public-pdf';

export interface SupplementaryMaterial {
    url: string;
    label: string;
    kind: 'pdf' | 'link';
    path?: string;
    error?: string;
}

const entities: Record<string,string> = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '};
const decode = (value:string) => value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (entity, name:string) => {
    name = name.toLowerCase();
    if (name in entities) return entities[name];
    const point = name.startsWith('#x') ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
});
const clean = (html:string) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const supplementaryLabel = /\b(?:supplement(?:ary|al)?\s+(?:material|information|data|appendix|file|figure|table|document|video|movie|methods?|pdf)s?|supporting\s+(?:material|information|data|file)s?|additional\s+(?:file|material|document)s?|(?:document|video|movie|table)\s+s\d+)\b/i;
const supplementaryPath = /(?:^|[\/_.-])(?:suppl(?:ement(?:ary|al)?)?\d*|mmc\d+|supinfo)(?:[\/_.-]|$)/i;
const resourceHeading = /^(?:supplement(?:ary|al)?(?:\s+(?:material|information|data|appendix|file)s?)?|supporting\s+(?:material|information|data)|additional\s+(?:material|file)s?|(?:data|code|data\s+and\s+code)\s+availability(?:\s+statement)?)[\s:.]*$/i;

function publicUrl(value:string, base?:string) {
    try {
        const url = new URL(value, base);
        if (url.protocol === 'https:' && !url.username && !url.password) {
            url.hash = '';
            return url;
        }
    } catch { /* Ignore malformed URLs. */ }
}

export function isSupplementaryFileUrl(input:string) {
    const filename = publicUrl(input)?.pathname.split('/').at(-1) || '';
    return /\.pdf$/i.test(filename) && supplementaryPath.test(filename);
}

export function pageSupplementaryMaterials(html:string, page:string):SupplementaryMaterial[] {
    const source = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
    const materials = new Map<string, SupplementaryMaterial>();
    const pageUrl = publicUrl(page)?.href;
    let sectionLevel = 0;
    let sectionDepth = 0;
    let scopeDepth = 0;
    let heading = '';
    for (const match of source.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>|<a\b([^>]*)>([\s\S]*?)<\/a\s*>|<(\/?)section\b[^>]*>/gi)) {
        if (match[5] !== undefined) {
            if (match[5]) {
                if (scopeDepth === sectionDepth) sectionLevel = 0;
                sectionDepth = Math.max(0, sectionDepth - 1);
            } else {
                sectionDepth++;
            }
            continue;
        }
        if (match[1]) {
            const level = Number(match[1]);
            heading = clean(match[2]);
            if (sectionLevel && level <= sectionLevel) sectionLevel = 0;
            if (!sectionLevel && resourceHeading.test(heading)) {
                sectionLevel = level;
                scopeDepth = sectionDepth;
            }
            continue;
        }
        const attrs = Object.fromEntries([...match[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g)]
            .map((attr) => [attr[1].toLowerCase(), decode(attr[2] ?? attr[3] ?? attr[4])]));
        if (!attrs.href || attrs.href.startsWith('#')) continue;
        const url = publicUrl(attrs.href, page);
        if (!url || url.href === pageUrl || materials.has(url.href)) continue;
        const label = clean(match[4]);
        const hints = [label, attrs.title, attrs['aria-label'], attrs.download].filter(Boolean).join(' ');
        if (!sectionLevel && !supplementaryLabel.test(hints) && !supplementaryPath.test(url.pathname)) continue;
        const pdf = /\.pdf$/i.test(url.pathname) || /^application\/pdf$/i.test(attrs.type || '') || /(?:\.pdf\b|\bpdf\b)/i.test(hints);
        const fileName = url.pathname.split('/').at(-1);
        const name = label && !/^(?:download(?:\s+(?:the\s+)?(?:pdf|video|movie|file)(?:\s+file)?)?|view|open|\(?\s*pdf\s*\)?)$/i.test(label) ? label : attrs.title || (sectionLevel && !resourceHeading.test(heading) ? heading : '') || fileName || url.hostname;
        materials.set(url.href, {url:url.href, label:name, kind:pdf ? 'pdf' : 'link'});
    }
    return [...materials.values()];
}

export async function discoverSupplementaryMaterials(paper:ResearchPaper, signal:AbortSignal, originalUrl?:string) {
    const seen = new Set<string>();
    const originals = new Set([paper.pdfUrl, originalUrl].flatMap((value) => value ? [publicUrl(value)?.href] : []));
    let checked = false;
    const scan = async (value?:string) => {
        const url = value && publicUrl(value);
        if (!url || seen.has(url.href) || originals.has(url.href) || /\.pdf$/i.test(url.pathname)) return [];
        seen.add(url.href);
        try {
            const response = await http(url.href, signal, {limit:4*1024*1024, timeoutMs:8000, headers:{Accept:'text/html,application/xhtml+xml'}});
            signal.throwIfAborted();
            if (response.status !== 200) return [];
            const landing = response.finalUrl || url.href;
            seen.add(landing);
            const html = response.bytes.toString('utf8');
            if (!/<(?:html|body|article|section|a)\b/i.test(html.slice(0,8192))) return [];
            checked = true;
            return pageSupplementaryMaterials(html, landing).filter((item) => !originals.has(item.url));
        } catch { signal.throwIfAborted(); return []; }
    };
    const doi = canonicalDoi(paper.doi || '');
    const doiUrl = /^10\.\d{4,9}\/\S+$/i.test(doi) ? `https://doi.org/${doi}` : undefined;
    const doiAlreadyTried = [paper.publicationUrl,paper.url].some((url) => url && /^(?:dx\.)?doi\.org$/i.test(publicUrl(url)?.hostname || ''));
    const materials = new Map<string, SupplementaryMaterial>();
    for (const landing of [paper.publicationUrl,paper.url,doiAlreadyTried ? undefined : doiUrl]) {
        const found = await scan(landing);
        for (const item of found) materials.set(item.url, item);
        if (found.some((item) => item.kind === 'pdf')) return {items:[...materials.values()], checked};
    }
    // Repository copies often expose supplementary attachments when the publisher page requires access.
    const pmcInPdfUrl = [originalUrl,paper.pdfUrl].flatMap((value) => {
        const url = value && publicUrl(value);
        return url && /^(?:pmc\.ncbi\.nlm\.nih\.gov|europepmc\.org)$/i.test(url.hostname) ? [url.pathname.match(/\/articles?\/(?:PMC\/)?(PMC\d+)(?:\/|$)/i)?.[1]] : [];
    }).find(Boolean);
    let pmc = pmcInPdfUrl;
    if (!pmc && doiUrl) {
        try {
            const matches = await findEuropeFullText(doi, signal, 8000);
            pmc = matches.map((match) => match.pmcid).find((id): id is string => typeof id === 'string' && /^PMC\d+$/i.test(id));
        } catch { signal.throwIfAborted(); }
    }
    if (pmc) {
        for (const item of await scan(`https://pmc.ncbi.nlm.nih.gov/articles/${pmc}/`))
            if (!materials.has(item.url)) materials.set(item.url, item);
    }
    return {items:[...materials.values()], checked};
}
