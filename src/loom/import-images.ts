import {createHash} from 'node:crypto';
import {http} from './network';
export function imageExtension(bytes:Buffer):'png'|'jpg'|'gif'|'webp' {
 if(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'png';
 if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'jpg';
 if(bytes.length>=13&&/^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii')))return 'gif';
 if(bytes.length>=16&&bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP')return 'webp';
 throw new Error('그림 대신 웹페이지 또는 지원하지 않는 파일이 반환되었습니다.');
}
export async function localizeImportedImages(text:string,signal:AbortSignal,io:{find:(stem:string)=>Promise<string|undefined>;write:(filename:string,bytes:Buffer)=>Promise<string>;maxMb:number}):Promise<{text:string;warnings:string[];saved:number}> {
 if(!Number.isFinite(io.maxMb)||io.maxMb<0)throw new Error('그림 크기 한도는 0 이상의 수로 지정하세요.');
 const matches=[...text.matchAll(/\[이미지: ((?:\\.|[^\]\\])*)\]\((https:\/\/[^\s)]+)\)/g)];
 const replacements=new Map<string,string>(),warnings:string[]=[];let saved=0;
 for(const match of matches){signal.throwIfAborted();if(replacements.has(match[0]))continue;
  const stem='문라이트 그림 '+createHash('sha256').update(match[2]).digest('hex').slice(0,20);
  try {let path=await io.find(stem);signal.throwIfAborted();if(!path){const result=await http(match[2],signal,{limit:io.maxMb?io.maxMb*1024*1024:Infinity});signal.throwIfAborted();if(result.status!==200)throw new Error(`서버 응답 ${result.status}`);const ext=imageExtension(result.bytes);path=await io.write(stem+'.'+ext,result.bytes);saved++;}
   signal.throwIfAborted();const embed=`![](<${path.replace(/[<>]/g,'')}>)`;
   // Keep the original address and never insert another embed on a repeat import.
   replacements.set(match[0],text.includes(match[0]+'\n\n'+embed)?match[0]:match[0]+'\n\n'+embed);
  }catch(error){signal.throwIfAborted();warnings.push(`그림 미확보 · 출처 링크 유지 · ${error instanceof Error?error.message:String(error)}`);}
 }
 return {text:text.replace(/\[이미지: ((?:\\.|[^\]\\])*)\]\((https:\/\/[^\s)]+)\)/g,link=>replacements.get(link)||link),warnings,saved};
}
