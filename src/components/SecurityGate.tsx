import { useEffect,useState,type ReactNode } from 'react';
import { useAuth } from '../lib/authState';
import { supabase } from '../lib/supabase';
import Button from './Button';
import Input from './Input';

export default function SecurityGate({children}:{children:ReactNode}){
 const {user,loading}=useAuth();
 const uid=user?.id;
 const [readyFor,setReadyFor]=useState(''),[status,setStatus]=useState('Checking secure access…'),[factor,setFactor]=useState(''),[qr,setQr]=useState(''),[secret,setSecret]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[enroll,setEnroll]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{
  if(!uid){setReadyFor('');return;}
  let active=true;
  setReadyFor('');setFactor('');setQr('');setSecret('');setEnroll(false);setCode('');setStatus('Checking secure access…');
  void (async()=>{
   try{
    const {data,error}=await supabase.rpc('finance_access_status');if(error||!data?.approved)throw new Error('This account is not approved for financial access.');
    const assurance=await supabase.auth.mfa.getAuthenticatorAssuranceLevel();if(assurance.error)throw assurance.error;
    if(!active)return;
    if(assurance.data.currentLevel==='aal2'){setReadyFor(uid);return;}
    const factors=await supabase.auth.mfa.listFactors();if(factors.error)throw factors.error;if(!active)return;
    const verified=factors.data.totp.find(f=>f.status==='verified');
    if(verified){setFactor(verified.id);setStatus('Enter your authenticator code.');}
    else{setEnroll(true);setStatus('Set up a login authenticator to protect your financial data.');}
   }catch(e){if(active)setStatus(e instanceof Error?e.message:'Secure access unavailable. Sign out and retry.');}
  })();
  return()=>{active=false;};
 },[uid,revision]);
 useEffect(()=>{
  if(!uid||readyFor!==uid)return;
  let alive=true;
  void (async()=>{try{
   const {data,error}=await supabase.from('company_settings').select('id').eq('user_id',uid).maybeSingle();
   if(error)throw error;
   if(alive&&!data){const {error:insertError}=await supabase.from('company_settings').insert([{user_id:uid}]);if(insertError&&insertError.code!=='23505')throw insertError;}
  }catch{console.error('Unable to initialize company settings.');}})();
  return()=>{alive=false;};
 },[uid,readyFor]);
 useEffect(()=>{
  if(!uid||readyFor!==uid)return;
  const timeout=15*60*1000;let last=Date.now(),timer:ReturnType<typeof setTimeout>;
  let expired=false;
  const expire=()=>{if(expired)return;expired=true;setReadyFor('');setStatus('Session timed out. Sign in again.');void supabase.auth.signOut({scope:'local'}).catch(()=>undefined);};
  const check=()=>{if(Date.now()-last>=timeout)expire();else{clearTimeout(timer);timer=setTimeout(check,timeout-(Date.now()-last));}};
  const activity=()=>{if(Date.now()-last>=timeout){expire();return;}last=Date.now();check();};
  for(const name of ['pointerdown','keydown','touchstart','scroll'])window.addEventListener(name,activity,{passive:true});
  document.addEventListener('visibilitychange',check);check();
  return()=>{clearTimeout(timer);for(const name of ['pointerdown','keydown','touchstart','scroll'])window.removeEventListener(name,activity);document.removeEventListener('visibilitychange',check);};
 },[uid,readyFor]);
 async function begin(){
  if(busy)return;setBusy(true);
  try{
   const existing=await supabase.auth.mfa.listFactors();if(existing.error)throw existing.error;
   for(const f of existing.data.all.filter(f=>f.factor_type==='totp'&&f.status==='unverified')){const r=await supabase.auth.mfa.unenroll({factorId:f.id});if(r.error)throw r.error;}
   const {data,error}=await supabase.auth.mfa.enroll({factorType:'totp',friendlyName:'RapidNest Finance Tracker'});if(error)throw error;
   setFactor(data.id);setQr(data.totp.qr_code);setSecret(data.totp.secret);setEnroll(false);setStatus('Scan the QR code in your authenticator app, then enter the six-digit code.');
  }catch{setStatus('Unable to enroll authenticator. Retry or contact the administrator.');}finally{setBusy(false);}
 }
 async function verify(e:React.FormEvent){e.preventDefault();if(busy||!/^\d{6}$/.test(code))return;setBusy(true);
  try{const {error}=await supabase.auth.mfa.challengeAndVerify({factorId:factor,code});if(error)throw error;setCode('');setQr('');setSecret('');setRevision(n=>n+1);}
  catch{setCode('');setStatus('Verification failed. Check your authenticator and try again.');}finally{setBusy(false);}
 }
 if(loading||!uid)return <>{children}</>;
 if(readyFor===uid)return <>{children}</>;
 return <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4"><section className="bg-white border rounded-xl shadow-sm p-6 w-full max-w-md space-y-4"><h1 className="text-xl font-bold">Secure sign-in</h1><p role="status">{status}</p>
 {enroll&&<Button disabled={busy} onClick={()=>void begin()}>Set up authenticator</Button>}
 {qr&&<><img src={qr} alt="Authenticator QR code" className="w-48 h-48 mx-auto"/><details><summary>Manual setup key</summary><code className="break-all select-all">{secret}</code></details></>}
 {factor&&<form onSubmit={verify} className="space-y-3"><Input label="Authenticator code" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,'').slice(0,6))} required/><Button type="submit" disabled={busy||code.length!==6}>Verify code</Button></form>}
 <div className="flex gap-2"><Button variant="secondary" onClick={()=>void supabase.auth.signOut({scope:'local'})}>Sign out</Button>{!factor&&!enroll&&<Button variant="secondary" onClick={()=>setRevision(n=>n+1)}>Retry access</Button>}</div></section></div>
}
