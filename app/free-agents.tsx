"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type RosterPlayer={player_id:string;name:string;positions:string[];acquisition_type:string;acquisition_price:number|null};
type AvailablePlayer={player_id:string;name:string;positions:string[];owner_team_id:string|null;owner_team_name:string|null};
type TransactionState={auctionStatus:string;transactionsOpen:boolean;teamId:string;rosterCapacity:number;roster:RosterPlayer[];players:AvailablePlayer[]};
type Props={client:SupabaseClient;leagueId:string;season:number};
async function request(client:SupabaseClient,leagueId:string,season:number,catalog:boolean,action?:{add_player_id:string|null;drop_player_id:string|null},signal?:AbortSignal){
  const auth=await client.auth.getSession();
  if(auth.error||!auth.data.session)throw new Error("Sign in again to manage your roster.");
  const q=new URLSearchParams({league_id:leagueId,season:String(season),view:catalog?"players":"state"});
  const response=await fetch(`/api/transactions?${q}`,{
    method:action?"POST":"GET",cache:"no-store",signal,
    headers:{Authorization:`Bearer ${auth.data.session.access_token}`,...(action?{"Content-Type":"application/json"}:{})},
    body:action?JSON.stringify({...action,league_id:leagueId,season}):undefined
  });
  const body=await response.json().catch(()=>({error:"Player transaction service returned an unexpected response."}));
  if(!response.ok)throw new Error(typeof body.error==="string"?body.error:"Player transaction service unavailable.");
  return body;
}
function useTransactions({client,leagueId,season}:Props,catalog:boolean){
  const [state,setState]=useState<TransactionState|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const pending=useRef(false),mounted=useRef(true),serial=useRef(0);
  const load=useCallback(async(signal?:AbortSignal)=>{
    const id=++serial.current;
    const data=await request(client,leagueId,season,catalog,undefined,signal);
    if(!Array.isArray(data.roster)||!Array.isArray(data.players))throw new Error("Roster availability is unavailable.");
    if(mounted.current&&!signal?.aborted&&id===serial.current){setState(data);setError("");}
  },[client,leagueId,season,catalog]);
  useEffect(()=>{
    mounted.current=true;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      try{await load(controller.signal);}
      catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Unable to load player availability.");}
      finally{if(!controller.signal.aborted)timer=setTimeout(refresh,15000);}
    }
    void refresh();return()=>{mounted.current=false;controller.abort();clearTimeout(timer);};
  },[load]);
  async function refresh(){try{await load();}catch(e){setError(e instanceof Error?e.message:"Unable to refresh.");}}
  async function transact(add:string|null,drop:string|null){
    if(pending.current)return false;
    pending.current=true;setBusy(true);setError("");setNotice("");
    try{
      const result=await request(client,leagueId,season,catalog,{add_player_id:add,drop_player_id:drop});
      if(result.success!==true)throw new Error("Unable to confirm the transaction.");
      if(mounted.current)setNotice(add&&drop?"Player replacement completed.":add?"Player added to your roster.":"Player dropped from your roster.");
      try{await load();}catch{if(mounted.current)setError("Transaction completed, but the roster could not be refreshed. Refresh before another transaction.");}
      return true;
    }catch(e){
      const message=e instanceof Error?e.message:"Player transaction failed.";
      try{await load();}catch{}
      if(mounted.current)setError(message);
      return false;
    }finally{pending.current=false;if(mounted.current)setBusy(false);}
  }
  return {state,error,notice,busy,refresh,transact,setNotice};
}
const positions=["All","C","1B","2B","3B","SS","OF","UTIL","P"];
function qualifies(player:AvailablePlayer,position:string){return position==="All"||player.positions.includes(position)||(position==="UTIL"&&player.positions.some(p=>["C","1B","2B","3B","SS","OF","UTIL"].includes(p)));}
export function FreeAgentBrowser(props:Props){
  const {state,error,notice,busy,refresh,transact}=useTransactions(props,true);
  const [search,setSearch]=useState("");
  const [position,setPosition]=useState("All");
  const [availability,setAvailability]=useState("free");
  const [page,setPage]=useState(0);
  const [selected,setSelected]=useState("");
  const [drop,setDrop]=useState("");
  const filtered=useMemo(()=>(state?.players??[]).filter(p=>qualifies(p,position)&&
    (availability==="all"||(availability==="free"?!p.owner_team_id:p.owner_team_id===state?.teamId))&&
    `${p.name} ${p.player_id}`.toLowerCase().includes(search.trim().toLowerCase())),[state,search,position,availability]);
  const pages=Math.max(1,Math.ceil(filtered.length/40)),current=Math.min(page,pages-1);
  const chosen=state?.players.find(p=>p.player_id===selected);
  const dropped=state?.roster.find(p=>p.player_id===drop);
  const full=!!state&&state.roster.length>=state.rosterCapacity;
  const canAct=!!state?.transactionsOpen&&!busy&&!error;
  async function add(){
    if(!chosen||chosen.owner_team_id||!canAct||(full&&!dropped))return;
    if(!window.confirm(dropped?`Add ${chosen.name} and drop ${dropped.name}?`:`Add ${chosen.name} to your roster?`))return;
    if(await transact(chosen.player_id,dropped?.player_id??null)){setSelected("");setDrop("");}
  }
  return <div style={{display:"grid",gap:15}}>
    <div className="page-title"><h1>Free agents</h1><p className="subhead">First-come, first-served acquisitions · Unlimited transactions · No auction budget charge</p></div>
    <section className="panel">
      <div className="panel-top"><h3>Player availability</h3><button className="toggle" disabled={busy} onClick={()=>void refresh()}>Refresh</button></div>
      {error&&<p role="alert" style={{color:"#982d32"}}>{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      {!state?<p>{error?"Unable to load available players.":"Loading player availability…"}</p>:<>
        <div style={{display:"flex",flexWrap:"wrap",gap:24,margin:"18px 0"}}>
          <div><small className="muted">Your roster</small><h2>{state.roster.length}/{state.rosterCapacity}</h2></div>
          <div><small className="muted">Available players</small><h2>{state.players.filter(p=>!p.owner_team_id).length}</h2></div>
          <div><small className="muted">Transactions</small><h3>{state.transactionsOpen?"Open":"Awaiting auction completion"}</h3></div>
        </div>
        {!state.transactionsOpen&&<p role="status">Player acquisitions and drops will open after the auction is completed.</p>}
        {chosen&&<div style={{border:"1px solid var(--line)",borderRadius:6,padding:16,marginBottom:16}}>
          <div className="panel-top"><h3>Acquire {chosen.name}</h3><button className="toggle" disabled={busy} onClick={()=>{setSelected("");setDrop("");}}>Cancel</button></div>
          <p>{chosen.positions.join(" / ")} · No acquisition cost</p>
          {chosen.owner_team_id&&<p role="alert">This player is no longer available. Refresh or choose another player.</p>}
          <label>{full?"Select a player to drop (required)":"Drop a player (optional)"}<select style={{display:"block",width:"100%",maxWidth:420,marginTop:8}} value={drop} onChange={e=>setDrop(e.target.value)} disabled={busy}><option value="">{full?"Select a player":"Keep all current players"}</option>{state.roster.map(p=><option key={p.player_id} value={p.player_id}>{p.name} · {p.positions.join("/")}</option>)}</select></label>
          <p className="muted">The new player is unassigned until you save a valid daily lineup. Locked lineups will not change.</p>
          <button className="primary" disabled={!canAct||!!chosen.owner_team_id||(full&&!dropped)||(!!drop&&!dropped)} onClick={()=>void add()}>{busy?"Processing…":dropped?"Add & drop":"Add player"}</button>
        </div>}
        <div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"end",marginTop:16}}>
          <label style={{flex:"1 1 230px"}}>Search players<input style={{display:"block",width:"100%"}} value={search} placeholder="Player name" onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label>
          <label>Position<select style={{display:"block"}} value={position} onChange={e=>{setPosition(e.target.value);setPage(0);}}>{positions.map(p=><option key={p}>{p}</option>)}</select></label>
          <label>Availability<select style={{display:"block"}} value={availability} onChange={e=>{setAvailability(e.target.value);setPage(0);}}><option value="free">Free agents</option><option value="all">All eligible players</option><option value="mine">My roster</option></select></label>
        </div>
        <div className="table-wrap"><table><thead><tr><th>Player</th><th>Eligible positions</th><th>Fantasy ownership</th><th>Action</th></tr></thead><tbody>{filtered.slice(current*40,current*40+40).map(p=><tr key={p.player_id}><td><strong>{p.name}</strong></td><td>{p.positions.join(" / ")}</td><td>{p.owner_team_id===state.teamId?"Your team":p.owner_team_name??"Free agent"}</td><td>{!p.owner_team_id&&state.transactionsOpen?<button className="toggle" disabled={!canAct} onClick={()=>{setSelected(p.player_id);setDrop("");window.scrollTo({top:0,behavior:"smooth"});}}>Add</button>:"—"}</td></tr>)}</tbody></table></div>
        {!filtered.length&&<p className="muted">No players match these filters.</p>}
        <div style={{display:"flex",gap:12,alignItems:"center",justifyContent:"space-between",marginTop:12}}><small>{filtered.length} players · Page {current+1} of {pages}</small><div><button className="toggle" disabled={current===0} onClick={()=>setPage(current-1)}>Previous</button> <button className="toggle" disabled={current>=pages-1} onClick={()=>setPage(current+1)}>Next</button></div></div>
      </>}
    </section>
  </div>;
}

export function RosterDropPanel({client,leagueId,season,disabled,onChanged,onFreeAgents}:{client:SupabaseClient;leagueId:string;season:number;disabled:boolean;onChanged:()=>void;onFreeAgents?:()=>void}){
  const {state,error,notice,busy,refresh,transact}=useTransactions({client,leagueId,season},false);
  const [selected,setSelected]=useState("");
  const player=state?.roster.find(p=>p.player_id===selected);
  async function drop(){
    if(!player||!state?.transactionsOpen||busy||disabled||error)return;
    if(!window.confirm(`Drop ${player.name}? Other owners will be able to acquire this player.`))return;
    if(await transact(null,player.player_id)){setSelected("");onChanged();}
  }
  return <div style={{marginTop:20,borderTop:"1px solid var(--line)",paddingTop:16}}>
    <div className="panel-top"><h3>Roster transactions</h3>{onFreeAgents&&<button className="toggle" onClick={onFreeAgents} disabled={disabled||busy}>Find free agents</button>}</div>
    {error&&<p role="alert" style={{color:"#982d32"}}>{error} <button className="toggle" onClick={()=>void refresh()}>Retry</button></p>}
    {notice&&<p role="status">{notice}</p>}
    {!state?<p className="muted">Checking roster transaction status…</p>:!state.transactionsOpen?<p className="muted">Player acquisitions and drops will open after the auction is completed.</p>:state.roster.length?<>
      <label>Player to drop<select style={{display:"block",maxWidth:"100%",marginTop:8}} value={selected} disabled={busy||disabled} onChange={e=>setSelected(e.target.value)}><option value="">Select a player</option>{state.roster.map(p=><option key={p.player_id} value={p.player_id}>{p.name} · {p.positions.join("/")}</option>)}</select></label>
      <button className="primary" style={{marginTop:10}} disabled={busy||disabled||!player||!!error} onClick={()=>void drop()}>{busy?"Processing…":"Drop player"}</button>
      <p className="muted">{disabled?"Save or reset your lineup changes before dropping a player.":"Released players become available immediately. Locked lineups are preserved."}</p>
    </>:<p className="muted">No players to drop.</p>}
  </div>;
}
