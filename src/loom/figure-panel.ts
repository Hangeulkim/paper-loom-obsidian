import type {NormalRect} from './geometry';
import type {FigureRequest} from './figure-question';

export function panelCropGuide(request:FigureRequest) {
    return `답변 본문 뒤 별도 줄에 FIGURE_PANEL: 로 ${request.label}${request.panel}의 이미지 위치를 지정하세요. 출력 형식은 JSON 객체 {"figure":"${request.number}","panel":"${request.panel}","box":[left,top,right,bottom]}입니다. 첨부된 이미지 전체의 왼쪽 위가 (0,0), 오른쪽 아래가 (1,1)입니다. 해당 패널 글자를 이미지에서 찾고, 그 패널의 제목·그래프·축 눈금과 레이블·범례를 모두 포함하는 사각형을 쓰세요. 옆이나 아래 패널의 제목과 내용은 제외하세요. 좌표는 그림에 맞게 계산하세요. 패널 글자나 경계가 불명확하면 FIGURE_PANEL: null을 쓰세요.`;
}

export const panelLocationsSchema={type:'object',properties:{panels:{type:'array',items:{
    type:'object',properties:{figure:{type:'string'},panel:{type:'string'},box:{type:'array',items:{type:'number'},minItems:4,maxItems:4}},
    required:['figure','panel','box'],additionalProperties:false,
}}},required:['panels'],additionalProperties:false};

export function readPanelLocations(text:string,requests:FigureRequest[]) {
    const values:unknown=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')).panels;
    const locations=new Map<string,NormalRect>();
    if(!Array.isArray(values))return locations;
    for(const request of requests){
        const matches=values.filter(value=>value?.figure===request.number&&value.panel===request.panel);
        if(matches.length!==1)continue;
        const {rect}=readPanelCrop('FIGURE_PANEL: '+JSON.stringify(matches[0]),request);
        if(rect)locations.set(request.panel!,rect);
    }
    return locations;
}

export function readPanelCrop(text:string,request?:FigureRequest) {
    const lines=[...text.matchAll(/^FIGURE_PANEL:[ \t]*(.*)$/gm)];
    const answer=lines.length?text.replace(/^FIGURE_PANEL:[^\n]*\n?/gm,'').trim():text;
    let rect:NormalRect|undefined;
    if(request?.panel&&lines.length===1){
        try{
            const value=JSON.parse(lines[0][1]);
            if(value?.figure===request.number&&value.panel===request.panel&&Array.isArray(value.box)&&value.box.length===4
                &&value.box.every((coordinate:unknown)=>typeof coordinate==='number'&&Number.isFinite(coordinate)&&coordinate>=0&&coordinate<=1)){
                const [x,y,right,bottom]=value.box as number[];
                const width=right-x,height=bottom-y;
                if(width>=.02&&height>=.02&&width*height<=.85)rect={x,y,width,height};
            }
        }catch{/* The caption link and the figure remain available. */}
    }
    return {answer,rect};
}

export async function cropPanelImage(image:Buffer,rect:NormalRect) {
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(image)],{type:'image/png'}));
    try{
        const left=Math.floor(rect.x*bitmap.width),top=Math.floor(rect.y*bitmap.height);
        const width=Math.ceil((rect.x+rect.width)*bitmap.width)-left;
        const height=Math.ceil((rect.y+rect.height)*bitmap.height)-top;
        const canvas=document.createElement('canvas');
        canvas.width=width;
        canvas.height=height;
        const context=canvas.getContext('2d');
        if(!context)throw new Error('Figure 패널을 그릴 수 없습니다.');
        context.drawImage(bitmap,left,top,width,height,0,0,width,height);
        const pixels=context.getImageData(0,0,width,height).data;
        let ink=0;
        for(let i=0;i<pixels.length;i+=4){
            if(pixels[i+3]>32&&Math.min(pixels[i],pixels[i+1],pixels[i+2])<230)ink++;
        }
        if(ink<width*height*.001)return;
        return Buffer.from(canvas.toDataURL('image/png').split(',')[1],'base64');
    }finally{bitmap.close();}
}
