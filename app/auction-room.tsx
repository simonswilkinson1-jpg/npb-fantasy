"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activeLot, countdownMs, teamMaxBid } from "./auction-model";
import type { AuctionAction, AuctionPlayer, AuctionState, AuctionTeam } from "./auction-model";

type Props = { client: SupabaseClient | null; leagueId: string | null; season: number };
const dollars = (amount: number | null) => amount === null ? "—" : `$${amount}`;
const whole = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value)>0;

export default function AuctionRoom(props: Props) {
  if (!props.client || !props.leagueId) return <section className="panel empty-state"><h3>League membership required</h3><p>Sign in to enter your league’s live auction room.</p></section>;
  return <LiveRoom key={`${props.leagueId}-${props.season}`} client={props.client} leagueId={props.leagueId} season={props.season}/>;
}
function LiveRoom({client,leagueId,season}:{client:SupabaseClient;leagueId:string;season:number}) {
  const [data,setData]=useState<AuctionState|null>(null);
  const [catalog,setCatalog]=useState<AuctionPlayer[]>([]);
  const [catalogReady,setCatalogReady]=useState(false);
  const [catalogError,setCatalogError]=useState("");
  const [catalogRetry,setCatalogRetry]=useState(0);
  const [error,setError]=useState("");
  const [actionError,setActionError]=useState("");
  const [busy,setBusy]=useState(false);
  const [search,setSearch]=useState("");
  const [position,setPosition]=useState("All");
  const [selected,setSelected]=useState("");
  const [opening,setOpening]=useState("1");
  const [bid,setBid]=useState("2");
  const [rosterTeam,setRosterTeam]=useState("");
  const [customOrder,setCustomOrder]=useState(false);
  const [order,setOrder]=useState<string[]>([]);
  const [now,setNow]=useState(Date.now);
  const [offset,setOffset]=useState(0);
  const [lastUpdated,setLastUpdated]=useState(0);
  const alive=useRef(true);
  const serial=useRef(0);
  const actionBusy=useRef(false);
  const latest=useRef<AuctionState|null>(null);
  const settleAttempt=useRef<{key:string;at:number}|null>(null);

  const call=useCallback(async (action?:AuctionAction,view?:string,signal?:AbortSignal)=>{
    const session=await client.auth.getSession();
    if(session.error||!session.data.session)throw new Error("Sign in again to enter the auction.");
    const query = new URLSearchParams({league_id:leagueId,season:String(season),...(view?{view}:{})});
    const result=await fetch(`/api/auction?${query}`,{
      method:action?"POST":"GET",
      headers:{Authorization:`Bearer ${session.data.session.access_token}`,...(action?{"Content-Type":"application/json"}:{})},
      body:action?JSON.stringify({...action,league_id:leagueId,season}):undefined,
      cache:"no-store",signal,
    });
    const body=await result.json().catch(()=>({error:"The auction service returned an unexpected response."}));
    if(!result.ok)throw new Error(typeof body.error==="string"?body.error:"Auction service unavailable.");
    return body;
  },[client,leagueId,season]);

  const readState=useCallback(async (signal?:AbortSignal)=>{
    const request=++serial.current;
    const sentAt=Date.now();
    const body=await call(undefined,undefined,signal) as AuctionState;
    if(!body?.room||!Array.isArray(body.teams)||!Array.isArray(body.lots))throw new Error("Auction state is unavailable.");
    if(alive.current&&!signal?.aborted&&request===serial.current){
      latest.current=body;
      setData(body);setError("");setLastUpdated(Date.now());
      const serverTime=Date.parse(body.serverNow);
      if(Number.isFinite(serverTime))setOffset(serverTime-(sentAt+Date.now())/2);
    }
    return body;
  },[call]);

  useEffect(()=>{
    alive.current=true;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try{
        const snapshot=await readState(controller.signal);
        const lot=activeLot(snapshot.lots);
        // Early or duplicated settlement is harmless at the database; the
        // background job also closes expired lots when all owners disconnect.
        if(lot?.status==="open"&&snapshot.room.status==="live"&&lot.deadline_at&&Date.parse(lot.deadline_at)<=Date.parse(snapshot.serverNow)){
          const key=`${lot.lot_number}:${lot.deadline_at}`;
          if(settleAttempt.current?.key!==key||Date.now()-settleAttempt.current.at>5000){
            settleAttempt.current={key,at:Date.now()};
            await call({action:"settle",lot_number:lot.lot_number},undefined,controller.signal);
            await readState(controller.signal);
          }
        }
      }catch(e){
        if(!controller.signal.aborted){setError(e instanceof Error?e.message:"Unable to refresh auction.");}
      }finally{
        if(!controller.signal.aborted)timer=setTimeout(poll,latest.current?.room.status==="live"?2000:6000);
      }
    }
    void poll();
    return()=>{alive.current=false;controller.abort();clearTimeout(timer);};
  },[call,readState]);

  useEffect(()=>{
    const controller=new AbortController();
    setCatalogReady(false);setCatalogError("");
    call(undefined,"candidates",controller.signal).then(result=>{
      if(!controller.signal.aborted){
        if(!Array.isArray(result.players))throw new Error("Player catalog unavailable.");
        setCatalog(result.players);setCatalogReady(true);
      }
    }).catch(e=>{if(!controller.signal.aborted)setCatalogError(e instanceof Error?e.message:"Unable to load players.");});
    return()=>controller.abort();
  },[call,catalogRetry]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),200);return()=>clearInterval(timer);},[]);

  const playerMap=useMemo(()=>new Map(catalog.map(p=>[p.player_id,p])),[catalog]);
  const owned=useMemo(()=>new Set([...(data?.ownership??[]).map(p=>p.player_id),...(data?.lots??[]).filter(l=>l.status==="sold").map(l=>l.player_id)]),[data]);
  const available=useMemo(()=>catalog.filter(p=>!owned.has(p.player_id)&&(position==="All"||p.positions.includes(position)||(position==="UTIL"&&p.positions.some(pos=>["C","1B","2B","3B","SS","OF","UTIL"].includes(pos))))&&(`${p.name} ${p.player_id}`).toLowerCase().includes(search.trim().toLowerCase())),[catalog,owned,position,search]);
  const lot=data?activeLot(data.lots):null;
  const nextBid=lot&&data?lot.current_bid+data.room.bid_increment:1;
  useEffect(()=>{setBid(String(nextBid));},[lot?.lot_number,nextBid]);
  useEffect(()=>{if(!data)return;setOpening(String(data.room.minimum_bid));},[data?.room.minimum_bid]);
  useEffect(()=>{
    if(!data||data.room.status!=="setup")return;
    const ids=data.teams.map(team=>team.id);
    setOrder(previous=>[...previous.filter(id=>ids.includes(id)),...ids.filter(id=>!previous.includes(id))]);
  },[data?.teams.map(t=>t.id).join("|"),data?.room.status]); // identity changes only

  async function act(action:AuctionAction){
    if(actionBusy.current)return;
    actionBusy.current=true;setBusy(true);setActionError("");
    try{
      const result=await call(action);
      if(result.success!==true)throw new Error("Auction action was not completed. Refresh and retry.");
      if(action.action==="nominate"){setSelected("");setSearch("");}
      await readState();
    }catch(e){
      if(alive.current)setActionError(e instanceof Error?e.message:"Auction action failed.");
      try{await readState();}catch{}
    }finally{actionBusy.current=false;if(alive.current)setBusy(false);}
  }

  if(!data)return <section className="panel" role="status"><h3>{error?"Auction unavailable":"Loading auction room…"}</h3>{error&&<><p role="alert">{error}</p><button className="primary" onClick={()=>void readState().catch(e=>setError(e.message))}>Retry</button></>}</section>;
  const {room,teams,ownership}=data;
  const me=teams.find(t=>t.id===data.myTeamId);
  const name=(id:string)=>playerMap.get(id)?.name??data.playerNames[id]??id;
  const teamName=(id:string)=>teams.find(t=>t.id===id)?.team_name??"Unknown team";
  const rosterCount=(id:string)=>ownership.filter(o=>o.team_id===id).length;
  const maxBid=me?teamMaxBid(me,rosterCount(me.id),data.rosterCapacity,room.minimum_bid):0;
  const nominator=data.order.find(entry=>entry.nomination_order===room.nomination_turn)?.team_id;
  const remaining=countdownMs(lot,now+offset);
  const seconds=Math.ceil(remaining/1000);
  const stale=now-lastUpdated>10000||!!error;
  const canOperate=!busy&&!stale;
  const canNominate=room.status==="live"&&!lot&&nominator===data.myTeamId&&maxBid>=room.minimum_bid;
  const canBid=room.status==="live"&&lot?.status==="open"&&remaining>0&&lot.leading_team_id!==data.myTeamId&&maxBid>=nextBid;
  const lastSale=data.lots.find(l=>l.status==="sold");
  const rosterId=rosterTeam&&teams.some(t=>t.id===rosterTeam)?rosterTeam:data.myTeamId;
  const showPlayers=available.slice(0,80);
  const move=(id:string,direction:number)=>setOrder(old=>{
    const copy=[...old];const i=copy.indexOf(id);const j=i+direction;
    if(i<0||j<0||j>=copy.length)return old;
    [copy[i],copy[j]]=[copy[j],copy[i]];return copy;
  });

  return <div style={{display:"grid",gap:15,marginTop:16}}>
    <section className="panel">
      <div className="panel-top"><h2 style={{margin:0}}>Live auction</h2><span className="status-chip" style={room.status==="live"?{background:"#e0ebde",color:"#264c2f"}:{}}>{room.status.toUpperCase()}</span></div>
      {stale&&<p role="alert" style={{color:"#982d32"}}>{error||"Connection delayed. Refreshing auction state…"} Bidding controls are disabled until the room reconnects.</p>}
      {actionError&&<p role="alert" style={{color:"#982d32"}}>{actionError}</p>}
      <div style={{display:"flex",flexWrap:"wrap",gap:20,marginTop:20}}>
        <div><small className="muted">Registered owners</small><h2>{teams.length}/{data.ownerLimit}</h2></div>
        <div><small className="muted">Players sold</small><h2>{data.lots.filter(l=>l.status==="sold").length}/{data.ownerLimit*data.rosterCapacity}</h2></div>
        <div><small className="muted">Your budget</small><h2>{me?dollars(me.auction_budget_remaining):"—"}</h2></div>
        <div><small className="muted">Your maximum bid</small><h2>{dollars(maxBid)}</h2></div>
      </div>
      {room.status==="setup"&&<><p>{teams.length===data.ownerLimit?"All owner slots are filled. The commissioner can start the auction.":`Waiting for ${data.ownerLimit-teams.length} more owners to register.`}</p>
        {data.commissioner&&<div style={{marginTop:12}}>
          <label><input type="checkbox" checked={customOrder} onChange={e=>setCustomOrder(e.target.checked)}/> Set custom nomination order (otherwise randomized)</label>
          {customOrder&&<div className="table-wrap"><table><thead><tr><th>Order</th><th>Team</th><th>Move</th></tr></thead><tbody>{order.map((id,index)=><tr key={id}><td>{index+1}</td><td>{teamName(id)}</td><td><button className="toggle" disabled={index===0} onClick={()=>move(id,-1)} aria-label={`Move ${teamName(id)} up`}>↑</button> <button className="toggle" disabled={index===order.length-1} onClick={()=>move(id,1)} aria-label={`Move ${teamName(id)} down`}>↓</button></td></tr>)}</tbody></table></div>}
          <button style={{marginTop:12}} className="primary" disabled={!canOperate||teams.length!==data.ownerLimit||data.rosterCapacity!==22} onClick={()=>{if(window.confirm("Start the live auction for all registered teams?"))void act({action:"start",...(customOrder?{team_order:order}:{})});}}>Start auction</button>
        </div>}
      </>}
      {data.commissioner&&(room.status==="live"||room.status==="paused")&&<button className="toggle" disabled={!canOperate} onClick={()=>void act({action:room.status==="live"?"pause":"resume"})}>{room.status==="live"?"Pause auction":"Resume auction"}</button>}
      {room.status==="completed"&&<p>All teams have completed their auction rosters.</p>}
    </section>

    <div className="auction-layout" style={{alignItems:"start"}}>
      <section className="panel">
        <div className="panel-top"><h3>{lot?"On the block":"Nomination"}</h3>{lot&&<span className="status-chip">LOT {lot.lot_number}</span>}</div>
        {lot?<><h2 style={{marginTop:20}}>{name(lot.player_id)}</h2><p className="muted">{playerMap.get(lot.player_id)?.positions.join(" / ")||"Position information loading"}</p>
          <div className="bid-display"><span>HIGH BID · {teamName(lot.leading_team_id)}</span><strong>{dollars(lot.current_bid)}</strong></div>
          <div aria-label={room.status==="paused"?"Countdown paused":"Seconds remaining"} style={{textAlign:"center",padding:"14px 0"}}><div className="eyebrow">{room.status==="paused"?"PAUSED":remaining<=0?"SETTLING":"TIME REMAINING"}</div><strong style={{fontSize:42,fontVariantNumeric:"tabular-nums",color:remaining<=10000&&room.status==="live"?"#982d32":undefined}}>{seconds}s</strong></div>
          <div style={{height:6,background:"#e6e0d5",borderRadius:3,overflow:"hidden"}}><div style={{height:"100%",width:`${Math.min(100,100*remaining/(room.bid_seconds*1000))}%`,background:remaining<=10000?"#982d32":"#335a6d",transition:"width 0.2s linear"}}/></div>
          {lot.leading_team_id===data.myTeamId&&<p><strong>You have the leading bid.</strong></p>}
          {canBid&&<form onSubmit={e=>{e.preventDefault();if(whole(bid)&&Number(bid)>=nextBid&&Number(bid)<=maxBid)void act({action:"bid",lot_number:lot.lot_number,amount:Number(bid)});}} style={{marginTop:18}}>
            <label htmlFor="auction-bid">Your next bid</label>
            <div className="bid-row"><input id="auction-bid" type="number" min={nextBid} max={maxBid} step={room.bid_increment} value={bid} onChange={e=>setBid(e.target.value)} disabled={!canOperate}/><button type="submit" className="primary" disabled={!canOperate||!whole(bid)||Number(bid)<nextBid||Number(bid)>maxBid}>Place bid</button></div>
            <p className="muted">Minimum {dollars(nextBid)} · Maximum {dollars(maxBid)}</p>
          </form>}
          {room.status==="live"&&remaining>0&&lot.leading_team_id!==data.myTeamId&&maxBid<nextBid&&<p>Your remaining budget or roster space does not allow another bid.</p>}
          {room.status==="paused"&&<p>Bidding is paused by the commissioner.</p>}
        </>:<>
          {room.status==="live"&&<p><strong>{nominator===data.myTeamId?"Your turn to nominate":`Waiting for ${nominator?teamName(nominator):"the next owner"}`}</strong></p>}
          {room.status==="paused"&&<p>Waiting for the commissioner to resume.</p>}
          {room.status==="setup"&&<p>Player nominations will open when the commissioner starts the auction.</p>}
          {canNominate&&<form onSubmit={e=>{e.preventDefault();if(!owned.has(selected)&&playerMap.has(selected)&&whole(opening)&&Number(opening)>=room.minimum_bid&&Number(opening)<=maxBid)void act({action:"nominate",lot_number:room.next_lot_number,player_id:selected,amount:Number(opening)});}} style={{display:"grid",gap:10}}>
            {!catalogReady&&<p role="status">{catalogError||"Loading draft-eligible players…"}</p>}
            {catalogError&&<button type="button" className="toggle" onClick={()=>setCatalogRetry(n=>n+1)}>Retry player catalog</button>}
            <label htmlFor="auction-search">Find available players</label>
            <input id="auction-search" value={search} placeholder="Search by name" onChange={e=>{setSearch(e.target.value);setSelected("");}}/>
            <label htmlFor="auction-position">Eligible position</label>
            <select id="auction-position" value={position} onChange={e=>{setPosition(e.target.value);setSelected("");}}>{["All","C","1B","2B","3B","SS","OF","UTIL","P"].map(pos=><option key={pos}>{pos}</option>)}</select>
            <label htmlFor="auction-player">Player ({available.length} matching)</label>
            <select id="auction-player" value={selected} onChange={e=>setSelected(e.target.value)} required><option value="">Select a player</option>{showPlayers.map(p=><option value={p.player_id} key={p.player_id}>{p.name} · {p.positions.join("/")} {p.auction_value!==null?` · Est. $ ${p.auction_value}`:""}</option>)}</select>
            {available.length>80&&<small className="muted">Use search or position to narrow the list.</small>}
            <label htmlFor="auction-opening">Opening bid ($)</label>
            <input id="auction-opening" type="number" min={room.minimum_bid} max={maxBid} value={opening} onChange={e=>setOpening(e.target.value)}/>
            <button className="primary" type="submit" disabled={!canOperate||!catalogReady||!selected||owned.has(selected)||!whole(opening)||Number(opening)<room.minimum_bid||Number(opening)>maxBid}>Nominate player</button>
          </form>}
          {lastSale&&<div style={{marginTop:20,padding:12,border:"1px solid var(--line)",borderRadius:6}}><small className="eyebrow">LAST SALE</small><p><strong>{name(lastSale.player_id)}</strong> · {dollars(lastSale.current_bid)} · {teamName(lastSale.leading_team_id)}</p></div>}
        </>}
      </section>
      <section className="panel">
        <div className="panel-top"><h3>Bid history</h3><span className="muted">{lot?`Lot ${lot.lot_number}`:lastSale?`Lot ${lastSale.lot_number}`:""}</span></div>
        {data.bids.length?<div className="table-wrap" style={{maxHeight:400}}><table><thead><tr><th>Team</th><th>Bid</th></tr></thead><tbody>{data.bids.map(b=><tr key={b.bid_number}><td>{teamName(b.team_id)}</td><td><strong>{dollars(b.amount)}</strong></td></tr>)}</tbody></table></div>:<p className="muted">No bids yet.</p>}
        <hr style={{border:0,borderTop:"1px solid var(--line)",margin:"20px 0"}}/>
        <h3>Nomination order</h3>
        {data.order.length?<div className="table-wrap"><table><thead><tr><th>Turn</th><th>Team</th></tr></thead><tbody>{data.order.map(o=><tr key={o.team_id}><td>{o.nomination_order}</td><td>{teamName(o.team_id)} {o.nomination_order===room.nomination_turn&&room.status!=="completed"&&<strong>· Current turn</strong>}{rosterCount(o.team_id)>=data.rosterCapacity&&" · Full"}</td></tr>)}</tbody></table></div>:<p className="muted">Nomination order is set when the auction starts.</p>}
      </section>
    </div>

    <section className="panel"><h3>Team budgets and rosters</h3><div className="table-wrap"><table><thead><tr><th>Team</th><th>Roster</th><th>Remaining</th><th>Max bid</th></tr></thead><tbody>{teams.map(team=><tr key={team.id}><td><strong>{team.team_name}</strong>{team.id===data.myTeamId?" (You)":""}</td><td>{rosterCount(team.id)}/{data.rosterCapacity}</td><td>{dollars(team.auction_budget_remaining)}</td><td>{dollars(teamMaxBid(team,rosterCount(team.id),data.rosterCapacity,room.minimum_bid))}</td></tr>)}</tbody></table></div>
      <div style={{marginTop:20,display:"flex",flexWrap:"wrap",gap:12,alignItems:"center"}}><label htmlFor="auction-roster-team"><strong>View team roster</strong></label><select id="auction-roster-team" value={rosterId} onChange={e=>setRosterTeam(e.target.value)}>{teams.map(team=><option key={team.id} value={team.id}>{team.team_name}</option>)}</select></div>
      {ownership.some(o=>o.team_id===rosterId)?<div className="table-wrap"><table><thead><tr><th>Player</th><th>Eligibility</th><th>Price</th></tr></thead><tbody>{ownership.filter(o=>o.team_id===rosterId).sort((a,b)=>name(a.player_id).localeCompare(name(b.player_id))).map(o=><tr key={o.player_id}><td>{name(o.player_id)}</td><td>{playerMap.get(o.player_id)?.positions.join("/")||"—"}</td><td>{dollars(o.acquisition_price)}</td></tr>)}</tbody></table></div>:<p className="muted">No players acquired yet.</p>}
    </section>
    <section className="panel"><h3>Completed sales</h3>{data.lots.some(l=>l.status==="sold")?<div className="table-wrap"><table><thead><tr><th>Lot</th><th>Player</th><th>Winning team</th><th>Price</th></tr></thead><tbody>{data.lots.filter(l=>l.status==="sold").map(l=><tr key={l.lot_number}><td>{l.lot_number}</td><td>{name(l.player_id)}</td><td>{teamName(l.leading_team_id)}</td><td>{dollars(l.current_bid)}</td></tr>)}</tbody></table></div>:<p className="muted">No completed sales.</p>}</section>
    <section className="panel"><h3>Auction rules</h3><p>{dollars(room.minimum_bid)} minimum bid · {dollars(room.bid_increment)} increments · {room.bid_seconds} second bidding window · Late bids extend remaining time to {room.late_bid_seconds} seconds.</p><p className="muted">Each owner must reserve {dollars(room.minimum_bid)} for every open roster slot. All bids and awards are validated by the league database.</p></section>
  </div>;
}
