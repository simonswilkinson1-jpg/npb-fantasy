"use client";

import {useEffect,useRef,useState} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {categories,dateInTimezone,formatStatistic,innings,livePeriodMatchups,matchupStatus} from "./scoring-model";
import type {DailyTeam,LiveData,LiveMatchupDetail,LivePeriod,Matchup,Period} from "./scoring-model";

type Props={client:SupabaseClient|null;leagueId:string|null;season:number;guest:boolean;previewDate?:string};
const timeJapan=(value:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Tokyo",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(value));
export default function LiveScoring({client,leagueId,season,guest,previewDate}:Props){
 const [data,setData]=useState<LiveData|null>(null);
 const [error,setError]=useState("");
 const [refreshing,setRefreshing]=useState(false);
 const [selectedHome,setSelectedHome]=useState("");
 const [lastChecked,setLastChecked]=useState("");
 const reload=useRef<()=>void>(()=>{});
 useEffect(()=>{
  if(!client||!leagueId||guest)return;
  let active=true;
  let inFlight:AbortController|null=null;
  let requestId=0;
  async function load(){
   if(!active||inFlight)return;
   const controller=new AbortController();inFlight=controller;
   const current=++requestId;
   setRefreshing(true);
   try{
    const {data:auth,error:authError}=await client!.auth.getSession();
    if(!active||current!==requestId)return;
    if(authError||!auth.session){setData(null);throw Error("Sign in again to view scoring.");}
    const params=new URLSearchParams({league_id:leagueId!,season:String(season),view:"live"});
    if(previewDate)params.set("preseason","1");
    const res=await fetch("/api/scoring?"+params,{headers:{Authorization:"Bearer "+auth.session.access_token},cache:"no-store",signal:controller.signal});
    const body=await res.json();
    if(!active||current!==requestId)return;
    if(!res.ok){if(res.status===401||res.status===403)setData(null);throw Error(body.error??"Unable to load live scoring.");}
    setData(body as LiveData);setError("");setLastChecked(new Date().toISOString());
   }catch(e){if(active&&current===requestId&&!controller.signal.aborted)setError(e instanceof Error?e.message:"Unable to load live scoring.");}
   finally{if(active&&current===requestId){inFlight=null;setRefreshing(false);}}
  }
  reload.current=()=>void load();
  void load();
  // Read only; no ingestion or scoring worker requests originate in the browser.
  const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},60_000);
  const focus=()=>{if(document.visibilityState==="visible")void load();};
  document.addEventListener("visibilitychange",focus);
  return()=>{active=false;inFlight?.abort();window.clearInterval(timer);document.removeEventListener("visibilitychange",focus);reload.current=()=>{};};
 },[client,leagueId,season,guest,previewDate]);
 const settings=data?.settings;
 const today=previewDate??dateInTimezone(settings?.league_timezone??"Asia/Tokyo");
 const period=data?.periods.find(p=>p.start_date<=today&&today<=p.end_date);
 const upcoming=data?.periods.find(p=>p.start_date>today);
 const snapshot=period&&data?.live.find(l=>l.week_start===period.start_date);
 const matches=period&&data?livePeriodMatchups(data,period.start_date):[];
 const selectedMatch=matches.find(m=>m.home_team_id===selectedHome)??matches[0];
 const names=new Map(data?.teams.map(t=>[t.id,t.team_name])??[]);
 return <>
  <div className="page-title"><h1>Live Scoring</h1><p className="subhead">{season} season · Head-to-head matchups</p></div>
  {guest?<section className="panel"><h3>League members only</h3><p>Sign in to view live matchup scores.</p></section>:!leagueId?<section className="panel"><h3>No league selected</h3><p>Join a league to view its scores.</p></section>:!client?<section className="panel"><h3>Scoring unavailable</h3><p>Supabase configuration is missing.</p></section>:<>
   <section className="panel scoring-period">
    <div className="panel-top" style={{alignItems:"center",gap:12,flexWrap:"wrap"}}>
     <div><h3 style={{margin:"0 0 5px"}}>{snapshot?"Latest scoring update":"Awaiting scoring data"}</h3>
      <div className="muted" role="status">{snapshot?timeJapan(snapshot.updated_at)+" · "+(snapshot.is_final?"Final":"Provisional"): "Results will appear when game statistics are processed."}</div>
     </div>
     <button className="toggle" disabled={refreshing} onClick={()=>reload.current()}>{refreshing?"Checking…":"Refresh scores"}</button>
    </div>
    <p className="muted" style={{margin:0}}>{previewDate?"Read-only synthetic results for the selected completed scoring period.":"Automatically checks for new scores every minute while this page is open. Scores will reflect hourly processing once the data feed is enabled."}</p>
    {lastChecked&&<small className="muted">Last checked: {timeJapan(lastChecked)}</small>}
    {error&&<p role="alert" style={{color:"#962b32",margin:0}}>{error}{data?" — showing the last successfully loaded results.":""}</p>}
    {period&&<><strong>{period.period_name} · {period.start_date} to {period.end_date}</strong>
     <div className="scoring-period-meta"><span>Minimum pitching: <strong>{innings(period.minimum_pitching_outs)} IP</strong></span><span>{matches.length} matchups · {matches.filter(m=>m.is_final).length} final</span></div></>}
   </section>
   {!data&&!error?<section className="panel" role="status">Loading matchup scores…</section>:data&&!data.liveAvailable?<section className="panel"><h3>Live scoring not available yet</h3><p>The live scoring data store is not available. Existing Matchups and Standings are unchanged.</p></section>:data&&!period?<section className="panel"><h3>{data.periods.length?"No active scoring period today":"Scoring calendar not set"}</h3><p>{upcoming?`Next scoring period: ${upcoming.period_name} · ${upcoming.start_date} (Japan)`:"Live matchups will appear when a scoring period is active and pairings are configured."}</p></section>:data&&!matches.length?<section className="panel"><h3>No matchups scheduled</h3><p>Pairings have not been generated for this scoring period.</p></section>:settings&&<>
     {!snapshot&&<section className="panel" style={{marginBottom:14}}><h3>Waiting for the first scoring update</h3><p className="muted">Scheduled pairings appear below. Weekly statistics will be shown once the scoring worker publishes them.</p></section>}
     <div className="scoring-matchup-grid" aria-label="Select matchup" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,300px),1fr))"}}>
      {matches.map(m=>{
       const own=data!.viewer_team_id===m.home_team_id||data!.viewer_team_id===m.away_team_id;
       const active=selectedMatch?.home_team_id===m.home_team_id;
       const status=snapshot?m.is_final?"Final":"Provisional":matchupStatus(m);
       return <button key={m.home_team_id} type="button" aria-pressed={active} onClick={()=>setSelectedHome(m.home_team_id)}
        className="panel scoring-matchup" style={{cursor:"pointer",textAlign:"left",borderColor:active?"#962b32":own?"#ae873a":undefined,boxShadow:active?"0 0 0 2px #962b32":undefined}}>
        <div className="panel-top"><span className="eyebrow">{own?"Your matchup":"Matchup"}</span><span className={`status-chip scoring-${status.toLowerCase()}`}>{status}</span></div>
        <div className="scoring-scoreline" style={{margin:"12px 0 2px"}}>
         <div><span>{names.get(m.home_team_id)??"Unlisted team"}</span><strong>{status==="Scheduled"?"—":m.home_wins}</strong></div>
         <div className="scoring-ties"><strong>{status==="Scheduled"?"—":m.ties}</strong><small>Ties</small></div>
         <div><span>{names.get(m.away_team_id)??"Unlisted team"}</span><strong>{status==="Scheduled"?"—":m.away_wins}</strong></div>
        </div>
       </button>;
      })}
     </div>
     {selectedMatch&&period&&client&&leagueId&&<MatchupDetail key={period.start_date+":"+selectedMatch.home_team_id} client={client} leagueId={leagueId} season={season}
       previewDate={previewDate} period={period} matchup={selectedMatch} snapshot={snapshot} home={names.get(selectedMatch.home_team_id)??"Unlisted team"}
       away={names.get(selectedMatch.away_team_id)??"Unlisted team"} categoryList={categories(settings)}
       own={data!.viewer_team_id===selectedMatch.home_team_id||data!.viewer_team_id===selectedMatch.away_team_id}/>}
     {snapshot&&<p className="muted small-note">{!snapshot.is_final?"Provisional scores can change. ":""}The minimum-innings rule is applied to ERA and WHIP when the scoring period is finalized.</p>}
   </>}
  </>}
 </>;
}
function LiveMatchup({matchup,snapshot,home,away,categoryList,own}:{matchup:Matchup;snapshot?:LivePeriod;home:string;away:string;categoryList:string[];own:boolean}){
 const status=snapshot?matchup.is_final?"Final":"Provisional":matchupStatus(matchup);
 const awaiting=!snapshot&&status==="Scheduled";
 const pending=snapshot?categoryList.filter(c=>!["A","B","tie"].includes(matchup.category_results?.[c]??"")).length:0;
 const homeStats=snapshot?.team_statistics[matchup.home_team_id],awayStats=snapshot?.team_statistics[matchup.away_team_id];
 return <section className="panel scoring-matchup" style={own?{borderColor:"#ae873a"}:undefined}>
  <div className="panel-top"><span className="eyebrow">{own?"Your matchup · weekly totals":"Weekly running totals"}</span><span className={`status-chip scoring-${status.toLowerCase()}`}>{status.toUpperCase()}</span></div>
  <div className="scoring-scoreline">
   <div><span>{home}</span><strong>{awaiting?"—":matchup.home_wins}</strong><small>Wins</small></div>
   <div className="scoring-ties"><strong>{awaiting?"—":matchup.ties}</strong><small>Ties</small></div>
   <div><span>{away}</span><strong>{awaiting?"—":matchup.away_wins}</strong><small>Wins</small></div>
  </div>
  {pending>0&&<p className="muted" style={{fontSize:12,textAlign:"center"}}>{pending} categories pending</p>}
  <div className="table-wrap"><table className="scoring-table" aria-label={home+" versus "+away+" weekly statistics"} style={{minWidth:0,width:"100%",tableLayout:"fixed"}}>
   <thead><tr><th style={{textAlign:"center",overflowWrap:"anywhere"}}>{home}</th><th style={{textAlign:"center",width:"24%"}}>Category</th><th style={{textAlign:"center",overflowWrap:"anywhere"}}>{away}</th></tr></thead>
   <tbody>{categoryList.map(c=>{
    const result=snapshot?matchup.category_results?.[c]:null;
    const style=(winner:boolean):React.CSSProperties=>({textAlign:"center",fontVariantNumeric:"tabular-nums",fontWeight:winner?700:400,background:winner?"#e3efe5":undefined,color:winner?"#245537":undefined});
    return <tr key={c}><td style={style(result==="A")} aria-label={result==="A"?formatStatistic(c,homeStats?.[c])+", category leader":undefined}>{formatStatistic(c,homeStats?.[c])}</td><th scope="row" style={{textAlign:"center",fontSize:12}}>{c}{result==="tie"&&<small style={{display:"block",fontWeight:400}}>Tie</small>}</th><td style={style(result==="B")} aria-label={result==="B"?formatStatistic(c,awayStats?.[c])+", category leader":undefined}>{formatStatistic(c,awayStats?.[c])}</td></tr>;
   })}</tbody>
  </table></div>
 </section>;
}

function MatchupDetail({client,leagueId,season,period,matchup,snapshot,home,away,categoryList,own,previewDate}:{client:SupabaseClient;previewDate?:string;leagueId:string;season:number;period:Period;matchup:Matchup;snapshot?:LivePeriod;home:string;away:string;categoryList:string[];own:boolean}){
 const [detail,setDetail]=useState<LiveMatchupDetail|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(false),[attempt,setAttempt]=useState(0);
 const date=previewDate??dateInTimezone("Asia/Tokyo");
 const homeId=matchup.home_team_id;
 const lastUpdated=snapshot?.updated_at;
 useEffect(()=>{
  if(!lastUpdated)return;
  const controller=new AbortController();
  setLoading(true);
  async function load(){
   try{
    const {data:auth,error:authError}=await client.auth.getSession();
    if(controller.signal.aborted)return;
    if(authError||!auth.session){setDetail(null);throw Error("Sign in again to view daily player scoring.");}
    const params=new URLSearchParams({view:"live-detail",league_id:leagueId,season:String(season),week_start:period.start_date,home_team_id:homeId});
    if(previewDate){params.set("preseason","1");params.set("preview_date",previewDate);}
    const response=await fetch("/api/scoring?"+params,{headers:{Authorization:"Bearer "+auth.session.access_token},cache:"no-store",signal:controller.signal});
    const body=await response.json();
    if(controller.signal.aborted)return;
    if(!response.ok){if(response.status===401||response.status===403)setDetail(null);throw Error(body.error??"Unable to load player stats.");}
    setDetail(body as LiveMatchupDetail);setError("");
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Unable to load daily player stats.");}
   finally{if(!controller.signal.aborted)setLoading(false);}
  }
  void load();return()=>controller.abort();
 },[client,leagueId,season,period.start_date,homeId,lastUpdated,attempt,date,previewDate]);
 const currentDetail=detail&&snapshot&&Date.parse(detail.updated_at)>=Date.parse(snapshot.updated_at)?detail:null;
 const shown=currentDetail??snapshot;
 const m=currentDetail?.matchups[0]?{...currentDetail.matchups[0],week_start:period.start_date}:matchup;
 const daily=detail?.daily_players[date];
 const name=(id:string)=>detail?.player_names[id]??id;
 return <div style={{marginTop:20,display:"grid",gap:14}}>
  <LiveMatchup matchup={m} snapshot={shown} home={home} away={away} categoryList={categoryList} own={own}/>
  <section className="panel scoring-period">
   <div className="panel-top"><h3>Daily active player stats</h3>{detail&&<small className="muted">{timeJapan(detail.updated_at)}</small>}</div>
   <strong>{date} · Japan time</strong>
   {loading&&<p role="status" className="muted">Checking daily player statistics…{detail&&!currentDetail?" Showing the previous update until the new totals arrive.":""}</p>}
   {error&&<><p role="alert" style={{color:"#962b32"}}>{error}{detail?" — showing the last successfully loaded player statistics.":""}</p><button className="toggle" onClick={()=>setAttempt(n=>n+1)}>Retry</button></>}
   {!daily&&!loading&&<p className="muted">No active player statistics have been published for this date.</p>}
   {daily&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,380px),1fr))",gap:16}}>
    <DailyTeamStats title={home} day={daily[m.home_team_id]} playerName={name}/>
    <DailyTeamStats title={away} day={daily[m.away_team_id]} playerName={name}/>
   </div>}
  </section>
 </div>;
}
const battingSlots=["C","1B","2B","3B","SS","OF","UTIL"];
function DailyTeamStats({title,day,playerName}:{title:string;day?:DailyTeam;playerName:(id:string)=>string}){
 const batting=["OBP","HR","R","RBI","SB"],pitching=["IP","K","ERA","WHIP","SVH"];
 return <section style={{minWidth:0}}>
  <h3>{title}</h3>
  {([["BAT","Batting",batting],["PITCH","Pitching",pitching]] as const).map(([role,label,cats])=>{
   const rows=(day?.players??[]).filter(p=>p.role===role).sort((a,b)=>battingSlots.indexOf(a.position)-battingSlots.indexOf(b.position)||playerName(a.player_id).localeCompare(playerName(b.player_id)));
   return <div key={role} style={{marginTop:12}}>
    <h4 style={{margin:"8px 0"}}>{label}</h4>
    <div className="table-wrap"><table className="scoring-table" aria-label={title+" daily "+label.toLowerCase()} style={{minWidth:0,width:"100%"}}>
     <thead><tr><th>Pos</th><th>Player</th>{cats.map(c=><th key={c} style={{textAlign:"right"}}>{c}</th>)}</tr></thead>
     <tbody>{rows.map(p=><tr key={p.player_id}><td>{p.position}</td><td>{playerName(p.player_id)}{!p.games&&<small style={{display:"block",color:"#777"}}>No stats</small>}</td>{cats.map(c=><td key={c} style={{textAlign:"right"}}>{formatStatistic(c,p.statistics?.[c])}</td>)}</tr>)}
      {!rows.length&&<tr><td colSpan={7} className="muted">No active {label.toLowerCase()} players reported.</td></tr>}
      <tr><td colSpan={2}><strong>Daily total</strong></td>{cats.map(c=><td key={c} style={{textAlign:"right"}}><strong>{formatStatistic(c,day?.totals?.[c])}</strong></td>)}</tr>
     </tbody>
    </table></div>
   </div>;
  })}
 </section>;
}
