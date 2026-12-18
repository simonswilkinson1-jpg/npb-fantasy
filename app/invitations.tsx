"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

const tokenPattern=/^(?:r_)?[0-9a-f]{64}$/;
export const INVITATION_STORAGE="csl-pending-invitation";
export function invitationToken(value:string):string|null{
  const clean=value.trim();
  if(tokenPattern.test(clean))return clean;
  try{
    const url=new URL(clean);
    const token=new URLSearchParams(url.hash.slice(1)).get("invite");
    return token&&tokenPattern.test(token)?token:null;
  }catch{return null;}
}
export function rememberLeague(userId:string,leagueId:string){
  try{sessionStorage.setItem("csl-preferred-league:"+userId,leagueId);}catch{}
}
async function api(client:SupabaseClient,leagueId?:string,action?:Record<string,unknown>,signal?:AbortSignal){
  const session=await client.auth.getSession();
  if(session.error||!session.data.session)throw new Error("Sign in again to continue.");
  const query=leagueId?`?league_id=${encodeURIComponent(leagueId)}`:"";
  const result=await fetch("/api/invitations"+query,{
    method:action?"POST":"GET",cache:"no-store",signal,
    headers:{Authorization:`Bearer ${session.data.session.access_token}`,...(action?{"Content-Type":"application/json"}:{})},
    body:action?JSON.stringify({...action,...(leagueId?{league_id:leagueId}:{})}):undefined,
  });
  const body=await result.json().catch(()=>({error:"The invitation service returned an unexpected response."}));
  if(!result.ok)throw new Error(typeof body.error==="string"?body.error:"Invitation service unavailable.");
  return body;
}
type Invite={id:string;invite_label:string|null;created_at:string;expires_at:string;redeemed_at:string|null;revoked_at:string|null;status:"pending"|"used"|"expired"|"revoked"};
type InviteState={invitations:Invite[];registered:number;ownerLimit:number;pending:number;available:number};
type NewLink={id:string;link:string;label:string|null;expires:string};
const dateLabel=(date:string)=>new Date(date).toLocaleString();

export function LeagueInvitations({client,leagueId}:{client:SupabaseClient;leagueId:string}){
  const [data,setData]=useState<InviteState|null>(null);
  const [label,setLabel]=useState("");
  const [links,setLinks]=useState<NewLink[]>([]);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [showHistory,setShowHistory]=useState(false);
  const pending=useRef(false);
  const mounted=useRef(true);
  const load=useCallback(async(signal?:AbortSignal)=>{
    const result=await api(client,leagueId,undefined,signal);
    if(mounted.current&&!signal?.aborted)setData(result);
  },[client,leagueId]);
  useEffect(()=>{
    mounted.current=true;
    const controller=new AbortController();
    load(controller.signal).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return()=>{mounted.current=false;controller.abort();};
  },[load]);
  async function refresh(){setError("");try{await load();}catch(e){setError(e instanceof Error?e.message:"Unable to refresh invitations.");}}
  async function create(){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError("");setNotice("");
    try{
      const result=await api(client,leagueId,{action:"create",label:label.trim()});
      if(result.success!==true||typeof result.token!=="string"||!tokenPattern.test(result.token))throw new Error("Unable to confirm invitation creation.");
      const link=window.location.origin+"/#invite="+result.token;
      setLinks(old=>[{id:result.invitation_id,link,label:result.label??null,expires:result.expires_at},...old]);
      setLabel("");setNotice("Invitation created. Copy the link and send it privately to the intended owner.");
      await load();
    }catch(e){setError(e instanceof Error?e.message:"Unable to create invitation.");}
    finally{pending.current=false;setBusy(false);}
  }
  async function revoke(id:string){
    if(pending.current||!window.confirm("Revoke this unused invitation? The link will stop working."))return;
    pending.current=true;setBusy(true);setError("");setNotice("");
    try{
      await api(client,leagueId,{action:"revoke",invitation_id:id});
      setLinks(old=>old.filter(link=>link.id!==id));setNotice("Invitation revoked.");await load();
    }catch(e){setError(e instanceof Error?e.message:"Unable to revoke invitation.");}
    finally{pending.current=false;setBusy(false);}
  }
  async function copy(link:string){
    try{await navigator.clipboard.writeText(link);setNotice("Invitation link copied.");}
    catch{setNotice("Select the invitation link and copy it manually.");}
  }
  const currentLinks=links.filter(link=>!data?.invitations.some(row=>row.id===link.id&&row.status!=="pending"));
  return <section className="panel" style={{marginTop:16}}>
    <div className="panel-top"><h3>Owner invitations</h3><button className="toggle" disabled={busy} onClick={()=>void refresh()}>Refresh</button></div>
    {error&&<p role="alert" style={{color:"#952d32"}}>{error}</p>}{notice&&<p role="status">{notice}</p>}
    {!data?<p>{error?"Unable to load invitations.":"Loading invitations…"}</p>:<>
      <div style={{display:"flex",flexWrap:"wrap",gap:24,margin:"18px 0"}}>
        <div><small className="muted">Registered</small><h2>{data.registered}/{data.ownerLimit}</h2></div>
        <div><small className="muted">Pending invites</small><h2>{data.pending}</h2></div>
        <div><small className="muted">Available invites</small><h2>{data.available}</h2></div>
      </div>
      <form onSubmit={e=>{e.preventDefault();void create();}} style={{display:"flex",alignItems:"end",gap:12,flexWrap:"wrap"}}>
        <label style={{flex:"1 1 220px"}}>Owner name or label (optional)<input style={{display:"block",width:"100%"}} maxLength={80} value={label} onChange={e=>setLabel(e.target.value)} placeholder="e.g. Team owner"/></label>
        <button type="submit" className="primary" disabled={busy||data.available<1}>{busy?"Please wait…":"Create invitation"}</button>
      </form>
      <p className="muted">Each link can be used once within seven days. Anyone with the link can claim the reserved spot, so send it privately. The original link is only available during this page visit; if lost, revoke it and create a new one.</p>
      {currentLinks.map(link=><div key={link.id} style={{border:"1px solid var(--line)",borderRadius:6,padding:12,marginTop:12}}>
        <strong>{link.label||"New invitation"}</strong><p className="muted">Expires {dateLabel(link.expires)}</p>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
          <input aria-label="Private invitation link" readOnly value={link.link} onFocus={e=>e.target.select()} style={{flex:"1 1 240px",minWidth:0}}/>
          <button type="button" className="primary" onClick={()=>void copy(link.link)}>Copy link</button>
        </div>
      </div>)}
      <div className="panel-top" style={{marginTop:24}}><h3>Invitation status</h3><label><input type="checkbox" checked={showHistory} onChange={e=>setShowHistory(e.target.checked)}/> Show past invitations</label></div>
      {data.invitations.filter(row=>showHistory||row.status==="pending").length?<div className="table-wrap"><table><thead><tr><th>Label</th><th>Status</th><th>Expires</th><th>Action</th></tr></thead><tbody>{data.invitations.filter(row=>showHistory||row.status==="pending").map(row=><tr key={row.id}><td>{row.invite_label||"Unlabelled"}</td><td><span className="status-chip">{row.status.toUpperCase()}</span></td><td>{dateLabel(row.expires_at)}</td><td>{row.status==="pending"&&<button className="toggle" disabled={busy} onClick={()=>void revoke(row.id)}>Revoke</button>}</td></tr>)}</tbody></table></div>:<p className="muted">No {showHistory?"":"pending "}invitations.</p>}
    </>}
  </section>;
}

export function JoinLeague({client,initialToken="",onJoined,onCancel}:{client:SupabaseClient;initialToken?:string;onJoined:(leagueId:string)=>void;onCancel?:()=>void}){
  const [link,setLink]=useState(initialToken);
  const [team,setTeam]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const replacement=invitationToken(link)?.startsWith("r_")===true;
  async function join(){
    if(pending.current)return;
    const token=invitationToken(link);
    if(!token){setError("Paste a valid invitation link or code.");return;}
    if(!replacement&&(!team.trim()||team.trim().length>40)){setError("Choose a team name with 1 to 40 characters.");return;}
    pending.current=true;setBusy(true);setError("");
    try{
      const result=await api(client,undefined,{action:"redeem",token,...(replacement?{}:{team_name:team.trim()})});
      if(result.success!==true||typeof result.league_id!=="string")throw new Error("Unable to confirm registration. Retry the same link.");
      onJoined(result.league_id);
    }catch(e){setError(e instanceof Error?e.message:"Unable to join league.");}
    finally{pending.current=false;setBusy(false);}
  }
  return <section className="panel" style={{width:"100%",maxWidth:540,padding:24}}>
    <h2>{replacement?"Accept existing team":"Join a league"}</h2>
    <p>{replacement?"This private invitation transfers an existing team to your verified email. Its name, roster and history are preserved.":initialToken?"Choose your team name to redeem your private invitation.":"Have an invitation from your commissioner? Paste it below."}</p>
    <form onSubmit={e=>{e.preventDefault();void join();}} style={{display:"grid",gap:12,marginTop:18}}>
      {!initialToken&&<label>Invitation link<input style={{display:"block",width:"100%"}} value={link} onChange={e=>setLink(e.target.value)} placeholder="Paste your invitation link" required autoComplete="off" spellCheck={false}/></label>}
      {!replacement&&<label>Team name<input style={{display:"block",width:"100%"}} value={team} onChange={e=>setTeam(e.target.value)} maxLength={40} required placeholder="Your team name"/></label>}
      <button type="submit" className="primary" disabled={busy||(!replacement&&!team.trim())}>{busy?"Please wait…":replacement?"Accept team":"Join league"}</button>
    </form>
    {error&&<p role="alert" style={{color:"#952d32"}}>{error}</p>}
    {onCancel&&<button type="button" className="subtle-button" disabled={busy} onClick={onCancel}>Cancel invitation</button>}
  </section>;
}
