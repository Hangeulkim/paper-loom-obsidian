export interface NormalRect { x:number; y:number; width:number; height:number }
export function normalRect(rect: {x:number;y:number;width:number;height:number}, bounds: {x:number;y:number;width:number;height:number}): NormalRect {
    if (bounds.width <= 0 || bounds.height <= 0 || ![rect.x,rect.y,rect.width,rect.height,bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isFinite)) throw new Error('PDF 영역 좌표가 올바르지 않습니다.');
    const x = Math.max(0, Math.min(1, (rect.x-bounds.x)/bounds.width)), y = Math.max(0, Math.min(1, (rect.y-bounds.y)/bounds.height));
    const right = Math.max(x,Math.min(1,(rect.x+rect.width-bounds.x)/bounds.width));
    const bottom = Math.max(y,Math.min(1,(rect.y+rect.height-bounds.y)/bounds.height));
    return { x, y, width:right-x, height:bottom-y };
}
