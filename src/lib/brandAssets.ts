import { supabase } from './supabase';
const bucket='company-assets';
const formats:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
export function brandPath(ref:string):string{
 let path=ref;
 if(ref.includes('://')){
  const url=new URL(ref),origin=new URL(import.meta.env.VITE_SUPABASE_URL).origin,prefix='/storage/v1/object/public/company-assets/';
  if(url.origin!==origin||url.username||url.password||url.search||url.hash||!url.pathname.startsWith(prefix))throw new Error('Invalid company asset reference.');
  path=decodeURIComponent(url.pathname.slice(prefix.length));
 }
 if(!/^(logos\/[0-9a-f-]{36}-[0-9]+|signatures\/[0-9a-f-]{36}-signature-[0-9]+)\.(png|jpg|jpeg|webp|gif)$/i.test(path))throw new Error('Invalid company asset path.');
 return path;
}
export async function validateBrand(file:File){
 const ext=formats[file.type];if(!ext||file.size<1||file.size>2*1024*1024)throw new Error('Select a PNG, JPEG or WebP image.');
 const b=new Uint8Array(await file.slice(0,12).arrayBuffer());
 const valid=ext==='png'?b.slice(0,8).join(',')==='137,80,78,71,13,10,26,10':ext==='jpg'?b[0]===255&&b[1]===216&&b[2]===255:String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP';
 if(!valid)throw new Error('Image contents do not match its format.');return ext;
}
export async function downloadBrand(ref:string){
 const {data,error}=await supabase.storage.from(bucket).download(brandPath(ref));if(error)throw error;
 if(!data||!['image/png','image/jpeg','image/webp','image/gif'].includes(data.type)||data.size>2*1024*1024)throw new Error('Invalid or oversized company asset.');
 return data;
}
export async function brandDataUrl(ref:string|null){
 if(!ref)return null;
 const blob=await downloadBrand(ref);
 return new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(new Error('Unable to read company asset'));r.readAsDataURL(blob);});
}
