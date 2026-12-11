import {createHash} from 'node:crypto';
import {canonicalDoi} from './domain';
export interface PdfIdentity {
 status:'matched'|'mismatch'|'unverified';
 method:'hash'|'doi'|'title'|'none';
 reason:string;
 hash:string;
 detectedTitle?:string;
 detectedDois:string[];
}
const matchDetails={hash:'파일 해시 일치',doi:'DOI와 제목 일치',title:'제목 일치'} as const;
export function pdfIdentityLabel(identity:PdfIdentity):string {
 const {status,method,reason}=identity;
 if(status==='matched'&&method!=='none')return matchDetails[method];
 return reason;
}
const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
/** Title/DOI establish paper identity, not byte-identical versions. */
export function verifyPdfIdentity(expected:{title:string;doi?:string|null;importedPdfHash?:string},bytes:Buffer,firstPage:string,metadataTitle=''):PdfIdentity{
 const hash=createHash('sha256').update(bytes).digest('hex');
 if(expected.importedPdfHash===hash)return {status:'matched',method:'hash',reason:matchDetails.hash,hash,detectedDois:[]};
 const detectedDois=[...new Set((firstPage.match(/10\.\d{4,9}\/[A-Za-z0-9._;()/:+-]+/g)||[]).map(x=>canonicalDoi(x.replace(/[.,;]+$/,''))))];
 const doi=canonicalDoi(expected.doi||''),title=normalized(expected.title),meta=normalized(metadataTitle);
 const titleMatches=title.length>=20&&(meta===title||normalized(firstPage).includes(title));
 if(doi&&detectedDois.includes(doi)&&titleMatches)return {status:'matched',method:'doi',reason:matchDetails.doi,hash,detectedTitle:metadataTitle||undefined,detectedDois};
 if(titleMatches&&(!doi||!detectedDois.length))return {status:'matched',method:'title',reason:matchDetails.title,hash,detectedTitle:metadataTitle||undefined,detectedDois};
 if(doi&&detectedDois.length&&!detectedDois.includes(doi)&&!titleMatches)return {status:'mismatch',method:'doi',reason:'PDF에 적힌 DOI를 선택한 논문의 DOI와 비교해 주세요.',hash,detectedTitle:metadataTitle||undefined,detectedDois};
 if(!titleMatches&&meta.length>=20&&meta!==title&&!/^(untitled|microsoftword|document|manuscript)/.test(meta))return {status:'mismatch',method:'title',reason:'PDF 문서 정보의 제목이 선택한 논문과 다릅니다.',hash,detectedTitle:metadataTitle,detectedDois};
 return {status:'unverified',method:'none',reason:'PDF에서 논문 DOI·제목을 확인하지 못했습니다. 본문을 확인한 뒤 연결하세요.',hash,detectedTitle:metadataTitle||undefined,detectedDois};
}
