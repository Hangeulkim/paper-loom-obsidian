import {expect,it} from 'vitest';
import {figureCrop,labeledFigureCrop,precedingPageFigureCrop,startsWithFigureCaption} from './figure-crop';

const viewport={width:200,height:200,scale:1,convertToViewportPoint:(x:number,y:number)=>[x,200-y]};
const label={label:'Figure 2',number:'2'};
const caption={str:'Figure 2. Experimental results',transform:[1,0,0,1,20,59],width:158,height:5};
const pixels=()=>({width:200,height:200,data:new Uint8ClampedArray(200*200*4)});

it('combines aligned images that form one figure across a caption gap',()=>{
    const tiles=[.1,.25,.46,.25,.1,.63,.48,.25,.88,.25,.48,.63];
    const crop=figureCrop([caption],viewport,label,tiles,pixels)!;
    expect(crop.x).toBeCloseTo(.1);
    expect(crop.width).toBeCloseTo(.78);
    expect(crop.height).toBeCloseTo(.38);
});

it('finds a vector figure separated from its caption by whitespace',()=>{
    const image=pixels();
    for(let y=88;y<132;y++)for(let x=22;x<120;x++)if(x===22||x===119||y===88||y===131){
        image.data[(y*200+x)*4+3]=255;
    }
    const crop=figureCrop([caption],viewport,label,null,()=>image)!;
    expect(crop.width).toBeGreaterThan(.45);
    expect(crop.width).toBeLessThan(.65);
    expect(crop.height).toBeLessThan(.4);
});

it('returns no crop when the caption has no drawing or image above it',()=>{
    expect(figureCrop([caption],viewport,label,null,pixels)).toBeUndefined();
});

it('crops a detached figure above body text only when the source page has no other caption',()=>{
    const nextCaption={...caption,transform:[1,0,0,1,20,185]};
    expect(startsWithFigureCaption([nextCaption],viewport,label)).toBe(true);
    expect(startsWithFigureCaption([caption],viewport,label)).toBe(false);
    const body={...caption,str:'This is a long line of body text below the detached drawing',transform:[1,0,0,1,20,33]};
    const paragraph=[body,{...body,transform:[1,0,0,1,20,30]},{...body,transform:[1,0,0,1,20,27]}];
    const image=pixels();
    for(let y=20;y<133;y++)for(let x=30;x<151;x++)image.data[(y*200+x)*4+3]=255;
    const crop=precedingPageFigureCrop(paragraph,viewport,image)!;
    expect(crop.x).toBeCloseTo(.135);
    expect(crop.y).toBeCloseTo(.085);
    expect(crop.width).toBeCloseTo(.635);
    expect(crop.height).toBeCloseTo(.595);
    expect(precedingPageFigureCrop([caption,...paragraph],viewport,image)).toBeUndefined();
});

it('crops a labeled right-hand final panel without neighboring plots',()=>{
    const panel=(str:string,x:number,y:number)=>({str,transform:[1,0,0,1,x,200-y],width:2,height:3});
    const panels=[panel('a',22,35),panel('b',110,35),panel('c',125,95)];
    const image=pixels();
    for(let y=90;y<125;y++)for(let x=25;x<170;x++)image.data[(y*200+x)*4+3]=255;
    const crop=labeledFigureCrop([caption,...panels],viewport,{...label,panel:'C'},image,true)!;
    expect(crop.x).toBeGreaterThan(.59);
    expect(crop.width).toBeLessThan(.3);
    expect(labeledFigureCrop([caption,...panels],viewport,{...label,panel:'Z'},image,true)).toBeUndefined();
    const savedRegion={x:.10,y:.12,width:.78,height:.55};
    expect(labeledFigureCrop(panels,viewport,{...label,panel:'C'},image,true,savedRegion)).toBeDefined();
});
