"use client";
import { createClient, type Session } from '@supabase/supabase-js';
import { useEffect, useState, type ReactNode, type FormEvent } from 'react';
import { JoinLeague, invitationToken, INVITATION_STORAGE, rememberLeague } from './invitations';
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
 const [inviteReady,setInviteReady]=useState(false);
 const [invite,setInvite]=useState('');
 useEffect(()=>{
  let pending='';
  try{
   const fragment=new URLSearchParams(window.location.hash.slice(1));
   if(fragment.has('invite')){
    pending=invitationToken(window.location.href)||'';
    if(pending)sessionStorage.setItem(INVITATION_STORAGE,pending);
    else sessionStorage.removeItem(INVITATION_STORAGE);
    // Remove the private invitation from the URL without changing Supabase auth redirect fragments.
    window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
    if(!pending){setShowLogin(true);setMessage('Invalid invitation link. Request a new link from your commissioner.');}
   }else{
    pending=invitationToken(sessionStorage.getItem(INVITATION_STORAGE)||'')||'';
   }
  }catch{}
  if(pending){setInvite(pending);setSignup(true);setShowLogin(true);}
  setInviteReady(true);
 },[]);
 function clearInvite(){setInvite('');try{sessionStorage.removeItem(INVITATION_STORAGE);}catch{}}

 useEffect(()=>{
  if(!supabase){setLoading(false);return;}
  let active=true;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,s)=>{if(active){setSession(s);setLoading(false);}});
  return ()=>{active=false;subscription.unsubscribe();};
 },[]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault(); if(!supabase||busy)return; setBusy(true);setMessage('');
  try {const result=signup?await supabase.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin}}):await supabase.auth.signInWithPassword({email,password});
   if(result.error)setMessage(result.error.message);else if(signup&&!result.data.session)setMessage(invite?'Check your email to confirm your account. If confirmation opens a new tab, reopen your original invitation link after signing in.':'Check your email for a confirmation link, then sign in.');
  }catch{setMessage('Connection failed. Please try again.');}finally{setBusy(false);}
 }
 async function logout(){if(!supabase)return;setMessage('');const {error}=await supabase.auth.signOut();if(error)setMessage(error.message);}
 if(!supabase)return <main style={{padding:32}}>Supabase configuration is missing. Check Vercel environment variables.</main>;
 if(loading||!inviteReady)return <main style={{padding:32}}>Checking your session…</main>;
 if(session)return <><div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:12,padding:'10px 20px',background:'#183329',color:'white',flexWrap:'wrap'}}><span>Signed in: {session.user.email}</span><button className="primary" onClick={logout}>Sign out</button><span role="status">{message}</span></div>{invite?<main style={{minHeight:'80vh',display:'grid',placeItems:'center',padding:24}}><JoinLeague key={session.user.id+invite} client={supabase} initialToken={invite} onCancel={clearInvite} onJoined={leagueId=>{rememberLeague(session.user.id,leagueId);clearInvite();}}/></main>:children(session.user.id)}</>;
 if(!showLogin)return <><div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:12,padding:'10px 20px',background:'#183329',color:'white',flexWrap:'wrap'}}><span>Guest mode · Public preview</span><button className="primary" onClick={()=>{setShowLogin(true);setMessage('');}}>Sign in / Register</button></div>{children('')}</>;
 return <main style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:24,background:'#142a22'}}><section className="panel" style={{width:'100%',maxWidth:440,background:'#fff',color:'#172b23',padding:32}}><div className="eyebrow">NPB FANTASY · 2027</div><h1 style={{fontSize:32,margin:'16px 0'}}>{signup?'Create account':'Sign in'}</h1><p>{invite?(invite.startsWith('r_')?'You have a private team replacement invitation. Sign in or register using the intended verified email.':'You have a private league invitation. Create or sign in to your account, then choose your team name.'):'12 owners · Auction · Head-to-Head + Rotisserie'}</p><form onSubmit={submit} style={{display:'grid',gap:14,marginTop:24}}><label>Email<input style={{display:'block',width:'100%'}} type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input style={{display:'block',width:'100%'}} type="password" autoComplete={signup?'new-password':'current-password'} minLength={8} required value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary" disabled={busy} type="submit">{busy?'Please wait…':signup?'Create account':'Sign in'}</button></form><p role="status" style={{marginTop:16,overflowWrap:'anywhere'}}>{message}</p><button className="subtle-button" onClick={()=>{setSignup(!signup);setMessage('');}}>{signup?'Already registered? Sign in':'New owner? Create account'}</button><button className="subtle-button" onClick={()=>{clearInvite();setShowLogin(false);setPassword('');setMessage('');}}>Continue as guest</button></section></main>;
}
