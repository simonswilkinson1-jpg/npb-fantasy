"use client";
import { createClient, type Session } from '@supabase/supabase-js';
import { useEffect, useState, type ReactNode, type FormEvent } from 'react';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && key ? createClient(url, key) : null;
export default function AuthGate({children}:{children:(userId:string)=>ReactNode}) {
 const [session,setSession]=useState<Session|null>(null);
 const [loading,setLoading]=useState(true);
 const [showLogin,setShowLogin]=useState(false);
 const [signup,setSignup]=useState(false);
 const [email,setEmail]=useState('');
 const [password,setPassword]=useState('');
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!supabase){setLoading(false);return;}
  let active=true;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,s)=>{if(active){setSession(s);setLoading(false);}});
  return ()=>{active=false;subscription.unsubscribe();};
 },[]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault(); if(!supabase||busy)return; setBusy(true);setMessage('');
  try {const result=signup?await supabase.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin}}):await supabase.auth.signInWithPassword({email,password});
   if(result.error)setMessage(result.error.message);else if(signup&&!result.data.session)setMessage('Check your email for a confirmation link, then sign in.');
  }catch{setMessage('Connection failed. Please try again.');}finally{setBusy(false);}
 }
 async function logout(){if(!supabase)return;setMessage('');const {error}=await supabase.auth.signOut();if(error)setMessage(error.message);}
 if(!supabase)return <main style={{padding:32}}>Supabase configuration is missing. Check Vercel environment variables.</main>;
 if(loading)return <main style={{padding:32}}>Checking your session…</main>;
 if(session)return <><div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:12,padding:'10px 20px',background:'#183329',color:'white',flexWrap:'wrap'}}><span>Signed in: {session.user.email}</span><button className="primary" onClick={logout}>Sign out</button><span role="status">{message}</span></div>{children(session.user.id)}</>;
 if(!showLogin)return <><div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:12,padding:'10px 20px',background:'#183329',color:'white',flexWrap:'wrap'}}><span>Guest mode · Public preview</span><button className="primary" onClick={()=>{setShowLogin(true);setMessage('');}}>Sign in / Register</button></div>{children('')}</>;
 return <main style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:24,background:'#142a22'}}><section className="panel" style={{width:'100%',maxWidth:440,background:'#fff',color:'#172b23',padding:32}}><div className="eyebrow">NPB FANTASY · 2027</div><h1 style={{fontSize:32,margin:'16px 0'}}>{signup?'Create account':'Sign in'}</h1><p>12 owners · Auction · Head-to-Head + Rotisserie</p><form onSubmit={submit} style={{display:'grid',gap:14,marginTop:24}}><label>Email<input style={{display:'block',width:'100%'}} type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input style={{display:'block',width:'100%'}} type="password" autoComplete={signup?'new-password':'current-password'} minLength={8} required value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary" disabled={busy} type="submit">{busy?'Please wait…':signup?'Create account':'Sign in'}</button></form><p role="status" style={{marginTop:16,overflowWrap:'anywhere'}}>{message}</p><button className="subtle-button" onClick={()=>{setSignup(!signup);setMessage('');}}>{signup?'Already registered? Sign in':'New owner? Create account'}</button><button className="subtle-button" onClick={()=>{setShowLogin(false);setPassword('');setMessage('');}}>Continue as guest</button></section></main>;
}
