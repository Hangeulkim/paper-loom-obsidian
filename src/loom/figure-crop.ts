import {figureCaption,type FigureRequest} from './figure-question';
import {normalRect,type NormalRect} from './geometry';

type TextItem={str:string;transform:number[];width:number;height:number};
type Viewport={width:number;height:number;scale:number;convertToViewportPoint(x:number,y:number):number[]};
type TextBox=NormalRect&{text:string;baseline:number};
const right=(rect:NormalRect)=>rect.x+rect.width;
const bottom=(rect:NormalRect)=>rect.y+rect.height;
const overlap=(a:NormalRect,b:NormalRect)=>Math.min(right(a),right(b))-Math.max(a.x,b.x);
const page={x:0,y:0,width:1,height:1};

function textRows(items:TextItem[],viewport:Viewport) {
    const boxes:TextBox[]=items.flatMap(item=>{
        if(!item.str.trim()||!item.width)return [];
        const [x,y]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
        const width=item.width*viewport.scale/viewport.width;
        const height=Math.max(item.height,Math.hypot(item.transform[2],item.transform[3]))*viewport.scale/viewport.height;
        const baseline=y/viewport.height;
        return [{text:item.str,x:x/viewport.width,y:baseline-height*.85,width,height,baseline}];
    }).sort((a,b)=>a.baseline-b.baseline);
    const baselines:TextBox[][]=[];
    for(const box of boxes){
        const last=baselines.at(-1);
        if(last&&box.baseline-last[0].baseline<.0025)last.push(box);
        else baselines.push([box]);
    }
    return baselines.flatMap(line=>{
        const rows:TextBox[]=[];
        for(const box of line.sort((a,b)=>a.x-b.x)){
            const row=rows.at(-1);
            if(!row||box.x-right(row)>.035){rows.push({...box});continue;}
            const rowBottom=Math.max(bottom(row),bottom(box));
            row.width=Math.max(right(row),right(box))-row.x;
            row.y=Math.min(row.y,box.y);row.height=rowBottom-row.y;
            row.text+=' '+box.text;
        }
        return rows;
    });
}

function imageBoxes(coordinates:ArrayLike<number>|null) {
    const boxes:NormalRect[]=[];
    for(let i=0;coordinates&&i+5<coordinates.length;i+=6){
        const [ax,ay,bx,by,cx,cy]=Array.from({length:6},(_,j)=>coordinates[i+j]);
        const xs=[ax,bx,cx,bx+cx-ax],ys=[ay,by,cy,by+cy-ay];
        const x=Math.min(...xs),y=Math.min(...ys);
        if(![...xs,...ys].every(Number.isFinite))continue;
        const rect=normalRect({x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y},page);
        if(rect.width>.1&&rect.height>.045&&rect.width*rect.height<.8)boxes.push(rect);
    }
    return boxes;
}

export function figureCrop(items:TextItem[],viewport:Viewport,request:FigureRequest,coordinates:ArrayLike<number>|null,pixels:()=>ImageData):NormalRect|undefined {
    const rows=textRows(items,viewport);
    const caption=figureCaption(rows.map(row=>row.text),request);
    const matches=rows.filter(row=>row.text===caption);
    if(matches.length!==1)return;
    const anchor=matches[0],lineHeight=Math.max(anchor.height,.009);
    const anchors=imageBoxes(coordinates).filter(rect=>overlap(rect,anchor)>0
        && bottom(rect)<=anchor.y+lineHeight*.3&&anchor.y-bottom(rect)<3*lineHeight);
    if(anchors.length===1)return anchors[0];
    if(anchors.length>1)return;
    return vectorCrop(pixels(),rows,anchor,lineHeight);
}

function vectorCrop(image:ImageData,rows:TextBox[],caption:TextBox,lineHeight:number):NormalRect|undefined {
    const {width,height,data}=image;
    const captionContinuation=rows.filter(row=>row.y>=caption.y&&row.y-caption.y<4*lineHeight&&Math.abs(row.x-caption.x)<.025);
    const crossesCenter=captionContinuation.some(row=>right(row)>.5);
    const rightColumn=caption.x>.49;
    const leftColumn=!crossesCenter&&rows.some(row=>row.x>.52&&Math.abs(row.y-caption.y)<.13&&row.width>.12);
    const x0=Math.floor((rightColumn?Math.max(.48,caption.x-.025):0)*width);
    const x1=Math.ceil((leftColumn ? .5 : 1)*width);
    const prose=rows.filter(row=>row.y<caption.y-lineHeight&&overlap(row,{x:x0/width,y:0,width:(x1-x0)/width,height:1})>0
        && row.width>(x1-x0)/width*.45&&row.height>=lineHeight*.75);
    const top=Math.ceil(Math.max(0,...prose.map(row=>bottom(row)))*height);
    const limit=Math.max(top,Math.floor(caption.y*height));
    const textMask=new Uint8Array(width*height);
    for(const row of rows){
        const left=Math.max(0,Math.floor(row.x*width)-1),end=Math.min(width,Math.ceil(right(row)*width)+1);
        for(let y=Math.max(top,Math.floor(row.y*height)-1);y<Math.min(limit,Math.ceil(bottom(row)*height)+1);y++)
            textMask.fill(1,y*width+left,y*width+end);
    }
    const ink=(i:number)=>data[i*4+3]>20&&Math.min(data[i*4],data[i*4+1],data[i*4+2])<230;
    let first=-1,last=-1;
    const gap=Math.ceil(2.5*lineHeight*height);
    for(let y=limit-1;y>=top;y--){
        if((first<0?limit:first)-y>gap)break;
        let count=0;
        for(let x=x0;x<x1;x++){
            const i=y*width+x;
            if(!textMask[i]&&ink(i))count++;
        }
        if(count>=2){first=y;if(last<0)last=y;}
    }
    if(first<0||(last-first)/height<.045)return;
    const y0=Math.max(top,first-gap),y1=limit;
    let left=x1,end=x0;
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        if(ink(y*width+x)){left=Math.min(x,left);end=Math.max(x+1,end);}
    }
    if((end-left)/width<.1)return;
    return normalRect({x:left-4,y:y0,width:end-left+8,height:y1-y0},{x:0,y:0,width,height});
}
