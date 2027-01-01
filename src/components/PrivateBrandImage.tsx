import { useEffect,useState } from 'react';
import { downloadBrand } from '../lib/brandAssets';
export default function PrivateBrandImage({reference,alt,className}:{reference:string;alt:string;className?:string}){
 const [src,setSrc]=useState(''),[failed,setFailed]=useState(false);
 useEffect(()=>{let active=true,url='';setSrc('');setFailed(false);downloadBrand(reference).then(blob=>{if(active){url=URL.createObjectURL(blob);setSrc(url);}}).catch(()=>{if(active)setFailed(true);});return()=>{active=false;if(url)URL.revokeObjectURL(url);};},[reference]);
 return src?<img src={src} alt={alt} className={className}/>:<span className="text-xs">{failed?alt+' unavailable':'Loading '+alt+'…'}</span>;
}
