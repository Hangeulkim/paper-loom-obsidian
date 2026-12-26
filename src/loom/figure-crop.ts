import {captionHeading,figureCaption,figureRequests,type FigureRequest} from './figure-question';
import {normalRect,type NormalRect} from './geometry';

type TextItem={str:string;transform:number[];width:number;height:number};
type Viewport={width:number;height:number;scale:number;convertToViewportPoint(x:number,y:number):number[]};
type TextBox=NormalRect&{text:string;baseline:number};
type Pixels=Pick<ImageData,'width'|'height'|'data'>;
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

export function figureCrop(items:TextItem[],viewport:Viewport,request:FigureRequest,coordinates:ArrayLike<number>|null,pixels:()=>Pixels):NormalRect|undefined {
    const rows=textRows(items,viewport);
    const caption=figureCaption(rows.map(row=>row.text),request);
    const matches=rows.filter(row=>row.text===caption);
    if(matches.length!==1)return;
    const anchor=matches[0],lineHeight=Math.max(anchor.height,.009);
    const anchors=imageBoxes(coordinates).filter(rect=>overlap(rect,anchor)>0
        &&bottom(rect)<=anchor.y+lineHeight*.3&&anchor.y-bottom(rect)<Math.max(.06,3*lineHeight)
        &&!rows.some(row=>row.y>=bottom(rect)&&bottom(row)<=anchor.y&&overlap(row,rect)>0
            &&row.width>rect.width*.5&&row.text.trim().split(/\s+/).length>=5));
    if(anchors.length===1)return anchors[0];
    if(anchors.length>1){
        const tiles=anchors.sort((a,b)=>a.x-b.x);
        const first=tiles[0];
        if(tiles.every((tile,i)=>i===0||(
            Math.abs(tile.y-first.y)<.025&&Math.abs(bottom(tile)-bottom(first))<.025
            &&Math.abs(tile.x-right(tiles[i-1]))<.045))){
            const x=first.x,y=Math.min(...tiles.map(tile=>tile.y));
            const width=Math.max(...tiles.map(right))-x,height=Math.max(...tiles.map(bottom))-y;
            if(width*height<.8)return {x,y,width,height};
        }
    }
    return vectorCrop(pixels(),rows,anchor,lineHeight);
}

export function startsWithFigureCaption(items:TextItem[],viewport:Viewport,request:FigureRequest){
    return textRows(items,viewport).some(row=>row.y<.14&&captionHeading(row.text,request));
}

export function labeledFigureCrop(items:TextItem[],viewport:Viewport,request:FigureRequest,pixels:Pixels,panelOnly:boolean,figureBounds?:NormalRect){
    const rows=textRows(items,viewport);
    const caption=rows.find(row=>captionHeading(row.text,request));
    const limit=caption?.y??(figureBounds?bottom(figureBounds):0);
    if(!limit)return;
    const letters=items.flatMap(item=>{
        const label=item.str.trim().toUpperCase();
        const height=item.height*viewport.scale/viewport.height;
        if(!/^[A-Z]$/.test(label)||height<.012||height>.03)return [];
        const [px,py]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
        const x=px/viewport.width,y=py/viewport.height;
        if(figureBounds&&(x<figureBounds.x-.008||x>right(figureBounds)+.008))return [];
        return y>Math.max(.05,(figureBounds?.y??0)-.008)&&y<limit?[{label,height,x,y}]:[];
    });
    const first=letters.filter(letter=>letter.label==='A');
    if(first.length!==1)return;
    const aligned=letters.filter(letter=>Math.abs(letter.height-first[0].height)<.0025);
    const panels:typeof aligned=[];
    for(let code=65;code<=90;code++){
        const matches=aligned.filter(letter=>letter.label===String.fromCharCode(code));
        if(matches.length!==1)break;
        panels.push(matches[0]);
    }
    if(panels.length<3)return;
    if(panelOnly){
        const panel=panels.find(p=>p.label===request.panel);
        if(!panel)return;
        const rowTolerance=.03;
        const edge=figureBounds?right(figureBounds):.96;
        const columnEnd=(anchor:typeof panel)=>Math.min(edge,...panels
            .filter(other=>other.x>anchor.x+.08&&Math.abs(other.y-anchor.y)<rowTolerance).map(other=>other.x-.006));
        const x0=Math.max(figureBounds?.x??.04,panel.x-.006);
        const x1=columnEnd(panel);
        const y0=Math.max(figureBounds?.y??.05,panel.y-panel.height*.92);
        const lowerPanel=Math.min(limit,...panels
            .filter(other=>other.y>panel.y+rowTolerance&&Math.min(x1,columnEnd(other))-Math.max(x0,other.x-.006)>.055)
            .map(other=>other.y-other.height*1.05));
        const y1=lowerPanel;
        if(x1-x0<.10||y1-y0<.065)return;
        const top=panelTopEdge(pixels,x0,x1,Math.max(figureBounds?.y??.05,panel.y-panel.height*2.8),y0);
        return trimFigureInk(pixels,x0,x1,top,y1,.08,.055);
    }
    return trimFigureInk(pixels,.04,.96,Math.max(.054,Math.min(...panels.map(panel=>panel.y-panel.height*2))),limit,.28,.21);
}

function panelTopEdge(pixels:Pixels,x0:number,x1:number,min:number,preferred:number){
    const {width,height,data}=pixels;
    let run=0;
    for(let y=Math.floor(preferred*height);y>=Math.ceil(min*height);y--){
        let ink=0;
        for(let x=Math.ceil(x0*width);x<Math.floor(x1*width);x++){
            const i=(y*width+x)*4;
            if(data[i+3]>22&&Math.min(data[i],data[i+1],data[i+2])<225)ink++;
        }
        run=ink<=Math.max(1,(x1-x0)*width*.008)?run+1:0;
        if(run>=2)return (y+1)/height;
    }
    return preferred;
}

export function precedingPageFigureCrop(items:TextItem[],viewport:Viewport,pixels:Pixels):NormalRect|undefined {
    const rows=textRows(items,viewport);
    if(rows.some(row=>figureRequests(row.text).some(request=>captionHeading(row.text,request))))return;

    // A figure continued onto the next page's caption often occupies one large band
    // between the running header and the first lines of body text.
    const longRows=rows.filter(row=>row.y>.055&&bottom(row)<.94&&row.width>.31
        &&row.text.trim().split(/\s+/).length>=7).sort((a,b)=>a.y-b.y);
    const paragraphs=new Set<TextBox>();
    for(const first of longRows){
        const following=longRows.filter(row=>row.y>first.y+.004&&row.y<first.y+.042&&Math.abs(row.x-first.x)<.025);
        const second=following.find(row=>row.y-first.y<.022);
        const third=second&&following.find(row=>row.y>second.y+.004&&row.y-second.y<.022);
        if(second&&third){paragraphs.add(first);paragraphs.add(second);paragraphs.add(third);}
    }
    const prose=longRows.filter(row=>paragraphs.has(row));
    let top=.055;
    let band:{top:number;bottom:number}|undefined;
    for(const row of [...prose,{y:.94,height:0}]){
        if(row.y-top>.23&&(!band||row.y-top>band.bottom-band.top))band={top,bottom:row.y};
        top=Math.max(top,row.y+row.height);
    }
    if(!band)return;
    return trimFigureInk(pixels,.04,.96,band.top,band.bottom,.28,.21);
}

function trimFigureInk(pixels:Pixels,x0:number,x1:number,y0:number,y1:number,minWidth:number,minHeight:number):NormalRect|undefined {
    const {width,height,data}=pixels;
    let left=width,rightEdge=0,first=height,last=0;
    for(let y=Math.max(0,Math.ceil(y0*height));y<Math.min(height,Math.floor(y1*height));y++){
        for(let x=Math.max(0,Math.ceil(x0*width));x<Math.min(width,Math.floor(x1*width));x++){
            const i=(y*width+x)*4;
            if(data[i+3]<22||Math.min(data[i],data[i+1],data[i+2])>=225)continue;
            left=Math.min(left,x);rightEdge=Math.max(rightEdge,x+1);
            first=Math.min(first,y);last=Math.max(last,y+1);
        }
    }
    if(rightEdge-left<width*minWidth||last-first<height*minHeight)return;
    const x=Math.max(Math.floor(x0*width),left-3),y=Math.max(Math.floor(y0*height),first-3);
    const end=Math.min(Math.ceil(x1*width),rightEdge+3),bottomEdge=Math.min(Math.ceil(y1*height),last+3);
    const crop=normalRect({x,y,width:end-x,height:bottomEdge-y},{x:0,y:0,width,height});
    if(crop.width*crop.height<.8)return crop;
}

function vectorCrop(image:Pixels,rows:TextBox[],caption:TextBox,lineHeight:number):NormalRect|undefined {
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
    const captionGap=Math.max(gap,Math.ceil(.055*height));
    for(let y=limit-1;y>=top;y--){
        if((first<0?limit:first)-y>(first<0?captionGap:gap))break;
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
