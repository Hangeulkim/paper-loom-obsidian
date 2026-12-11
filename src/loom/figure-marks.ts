export type FigureMark = {x:number;y:number;tag?:string;label:string};
export const markGuide = 'FOLLOW_UPS 바로 앞 별도 줄에 FIGURE_MARKS: 뒤로 JSON 배열을 쓰세요. 보이는 그림의 요청 패널 안에서 질문을 이해하는 데 필요한 축 제목·점·범례의 실제 위치를 가리키세요. 예시 스키마 [{"x":0.5,"y":0.5,"tag":"원문 축 이름","label":"해당 위치의 실제 축 이름과 의미"}]. 좌표는 입력 이미지 전체에서 왼쪽 위 (0,0), 오른쪽 아래 (1,1)입니다. x축·y축 질문은 요청한 패널의 실제 가로축·세로축을 각각 가리키고 label에 원문 축 이름, 단위, 한 눈금 또는 좌표의 의미를 적으세요. 본문에는 한 점을 두 축으로 함께 읽는 예를 들어 주세요. 사진이나 회로도처럼 좌표축이 없으면 해당 표시의 의미를 설명하세요. 예시 값을 복사하지 마세요. 위치 또는 패널이 불확실하면 빈 배열을 쓰세요.';
export function readMarks(answer:string) {
    const line=answer.match(/^FIGURE_MARKS:[ \t]*(.*)$/m);
    const marks:FigureMark[]=[];
    if(line)try{
        const rows=JSON.parse(line[1]);
        if(Array.isArray(rows))for(const row of rows){
            if(row && [row.x,row.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&typeof row.label==='string'&&row.label.trim())marks.push({x:row.x,y:row.y,tag:typeof row.tag==='string'?row.tag.trim():undefined,label:row.label.trim()});
        }
    }catch{/* The text answer remains usable without marks. */}
    return {answer:line?answer.replace(line[0],'').trim():answer,marks};
}
export async function drawFigureMarks(image:Buffer, marks:FigureMark[]) {
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(image)],{type:'image/png'}));
    try {
        const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
        const ctx=canvas.getContext('2d');if(!ctx)throw new Error('그림 표시용 캔버스를 열 수 없습니다.');
        ctx.drawImage(bitmap,0,0);
        const radius=Math.max(10,Math.min(canvas.width,canvas.height)*0.014);
        marks.forEach((m,i)=>{
            const x=m.x*canvas.width,y=m.y*canvas.height;
            const cx=Math.max(radius+2,Math.min(canvas.width-radius-2,x+(x>canvas.width/2?-2:2)*radius));
            const cy=Math.max(radius+2,Math.min(canvas.height-radius-2,y-radius*1.4));
            ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(x,y);ctx.strokeStyle='white';ctx.lineWidth=radius*.45;ctx.stroke();ctx.strokeStyle='#ae340e';ctx.lineWidth=radius*.23;ctx.stroke();
            ctx.beginPath();ctx.arc(cx,cy,radius,0,2*Math.PI);ctx.fillStyle='#913010';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=radius*.14;ctx.stroke();
            ctx.fillStyle='white';ctx.font='bold '+Math.round(radius*1.35)+'px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(i+1),cx,cy);
            if(m.tag){
                ctx.font=Math.round(radius*1.1)+'px sans-serif';
                const padding=radius*.55,available=canvas.width-4*radius;
                const w=Math.min(available,ctx.measureText(m.tag).width+2*padding);
                const left=Math.max(0,Math.min(canvas.width-w,cx+w+radius<canvas.width?cx+radius:cx-radius-w));
                ctx.fillStyle='#fff9ef';ctx.fillRect(left,cy-radius,w,2*radius);
                ctx.strokeStyle='#913010';ctx.lineWidth=radius*.1;ctx.strokeRect(left,cy-radius,w,2*radius);
                ctx.fillStyle='#48200e';ctx.textAlign='left';ctx.fillText(m.tag,left+padding,cy,w-2*padding);
            }
        });
        return Buffer.from(canvas.toDataURL('image/png').split(',')[1],'base64');
    } finally { bitmap.close(); }
}
