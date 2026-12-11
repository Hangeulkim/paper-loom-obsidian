export const INDEX_CHARACTERS = 2_000_000;
export function pageWithinBudget(text: string, remaining: number) {
    const cap = Math.max(0, Math.floor(remaining));
    let kept = text.slice(0, cap);
    // Keep UTF-16 pairs intact at the boundary.
    if (kept.length && /[\uD800-\uDBFF]/.test(kept.at(-1)!)) kept = kept.slice(0, -1);
    return { text: kept, truncated: kept.length < text.length };
}
export function pdfErrorMessage(error: unknown) {
    const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
    if (name === 'InvalidPDFException') return 'PDF 파일이 손상됐거나 올바른 PDF 구조가 아닙니다. 원문 링크에서 다시 받아 연결하세요.';
    if (name === 'PasswordException') return '암호로 보호된 PDF입니다. 직접 열 수 있는 PDF를 연결하세요.';
    return error instanceof Error ? error.message : String(error);
}
