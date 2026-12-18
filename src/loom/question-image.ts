export function questionAttachmentKind(file:Pick<File,'name'|'type'>):'image'|'pdf'|undefined{
    if(/^image\/(?:png|jpe?g|webp)$/i.test(file.type)||/\.(?:png|jpe?g|webp)$/i.test(file.name))return 'image';
    if(file.type==='application/pdf'||/\.pdf$/i.test(file.name))return 'pdf';
}

export async function questionImagePng(file:File,limitMb:number):Promise<Buffer>{
    if(limitMb>0&&file.size>limitMb*1024*1024)throw new Error('이미지가 설정한 AI 첨부 용량을 초과했습니다.');
    const bitmap=await createImageBitmap(file).catch(()=>{throw new Error('첨부 이미지를 열 수 없습니다. PNG, JPEG 또는 WebP 파일을 선택하세요.');});
    try{
        const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
        const ctx=canvas.getContext('2d');if(!ctx)throw new Error('첨부 이미지를 읽을 수 없습니다.');
        ctx.drawImage(bitmap,0,0);
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
        if(!blob)throw new Error('이미지를 PNG로 변환할 수 없습니다.');
        return Buffer.from(await blob.arrayBuffer());
    }finally{bitmap.close();}
}
