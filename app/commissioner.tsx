"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Team={id:string;team_name:string;role:string;auction_budget_remaining:number;auction_budget_total:number};
type Player={player_id:string;name:string;positions:string[]};
type Owned=Player&{id:number;team_id:string;acquisition_type:string;acquisition_price:number|null};
type Period={period_name:string;start_date:string;end_date:string;minimum_pitching_outs:number;maximum_acquisitions?:number|null};
type Invite={id:string;team_id:string;recipient_email:string;status:string;expires_at:string};
type Audit={id:number;season:number|null;target_team_id:string|null;action:string;reason:string;actorLabel:string;created_at:string;before_state:unknown;after_state:unknown};
type History={id:number;team_id:string;name:string;event:string;date:string;method:string;price:number|null};
type Penalty={week_start:string;team_id:string;points:number;reason:string;updated_at:string};
type State={commissionerTeamId:string;ownerLimit:number;auctionStatus:string;rosterCapacity:number;seasonConfigured:boolean;minimumWeeklyOuts:number;teams:Team[];rosters:Owned[];freePlayers:Player[];periods:Period[];matchupCount:number;rotoCount:number;lockDates:number;verifiedDates:number;scheduledGameDates:number;daysInCalendar:number;calendarVerifiedDays:number;replacements:Invite[];audit:Audit[];history:History[];kasdinPenaltiesAvailable?:boolean;kasdinPenalties?:Penalty[]};
type Props={client:SupabaseClient;leagueId:string;season:number;onTeamsChanged:()=>void;onAuction:()=>void;onInvitations:()=>void;onTrades:()=>void};
type Action=Record<string,unknown>;
const dateLabel=(v:string)=>new Date(v).toLocaleString();
const label=(v:string)=>v.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
const ip=(outs:number)=>`${Math.floor(outs/3)}.${outs%3}`;
const validReason=(v:string)=>v.trim().length>=3&&v.trim().length<=250;
const wrap={display:"flex",gap:10,alignItems:"end",flexWrap:"wrap" as const};
const wide={display:"block",width:"100%",marginTop:5};
async function api(client:SupabaseClient,leagueId:string,season:number,action?:Action,signal?:AbortSignal){
 const auth=await client.auth.getSession();
 if(auth.error||!auth.data.session)throw new Error("Sign in again to continue.");
 const q=new URLSearchParams({league_id:leagueId,season:String(season)});
 const result=await fetch(`/api/commissioner?${q}`,{method:action?"POST":"GET",signal,cache:"no-store",
   headers:{Authorization:`Bearer ${auth.data.session.access_token}`,...(action?{"Content-Type":"application/json"}:{})},
   body:action?JSON.stringify({league_id:leagueId,season,...action}):undefined});
 const body=await result.json().catch(()=>({error:"The commissioner service returned an unexpected response."}));
 if(!result.ok)throw new Error(typeof body.error==="string"?body.error:"Commissioner service unavailable.");
 return body;
}
function Reason({value,onChange,disabled}:{value:string;onChange:(v:string)=>void;disabled:boolean}) {
 return <label style={{display:"block",margin:"12px 0"}}>Reason for change<input style={wide} value={value} maxLength={250} placeholder="Required — recorded in the audit log" onChange={e=>onChange(e.target.value)} disabled={disabled}/></label>;
}
function Empty({children}:{children:React.ReactNode}){return <p className="muted" style={{marginTop:10}}>{children}</p>;}
function plusDays(date:string,days:number){const d=new Date(date+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
function dayCount(a:string,b:string){return Math.round((Date.parse(b)-Date.parse(a))/86400000)+1;}
function buildPeriods(start:string,end:string,weekly:number,extend:boolean):Period[]{
 if(!start||!end||start>end||!Number.isFinite(Date.parse(start))||!Number.isFinite(Date.parse(end)))return [];
 const list:Period[]=[];let day=start;
 while(day<=end&&list.length<366){
   const weekday=(new Date(day+"T00:00:00Z").getUTCDay()+6)%7;
   const sunday=plusDays(day,6-weekday+(list.length===0&&extend&&weekday>0?7:0));
   const finish=sunday<end?sunday:end;
   const days=dayCount(day,finish);
   // Preview only. Round prorated minimum to the nearest five innings.
   const outs=days===7?weekly:Math.max(0,Math.round((weekly*days/7)/15)*15);
   list.push({period_name:list.length===0&&days>7?"Opening Week":`Period ${list.length+1}`,start_date:day,end_date:finish,minimum_pitching_outs:outs});
   day=plusDays(finish,1);
 }
 return list;
}
function Calendar({state,season,busy,perform}:{state:State;season:number;busy:boolean;perform:(action:Action,notice:string)=>Promise<boolean>}){
 const [draft,setDraft]=useState<Period[]>(state.periods.map(p=>({...p}))),[start,setStart]=useState(""),[end,setEnd]=useState(""),[extend,setExtend]=useState(true),[why,setWhy]=useState(""),[scheduleWhy,setScheduleWhy]=useState("");
 const locked=state.matchupCount>0||state.rotoCount>0;
 function edit(i:number,patch:Partial<Period>){setDraft(current=>current.map((p,j)=>i===j?{...p,...patch}:p));}
 const sorted=[...draft].sort((a,b)=>a.start_date.localeCompare(b.start_date));
 const valid=sorted.length>0&&sorted.every((p,i)=>p.period_name.trim().length>0&&p.start_date.startsWith(String(season)+"-")&&p.end_date.startsWith(String(season)+"-")&&p.start_date<=p.end_date&&Number.isInteger(p.minimum_pitching_outs)&&p.minimum_pitching_outs>=0&&(!i||p.start_date===plusDays(sorted[i-1].end_date,1)));
 async function save(){
   if(!valid||!validReason(why)||locked||busy)return;
   if(!window.confirm(`Save ${draft.length} scoring periods? This replaces the existing calendar before any matchups or scoring are stored.`))return;
   if(await perform({action:"save_calendar",periods:draft.map(p=>({...p,maximum_acquisitions:null})),reason:why},"Scoring calendar saved."))setWhy("");
 }
 async function schedule(){
   if(busy||state.teams.length!==state.ownerLimit||!state.periods.length||state.matchupCount||!validReason(scheduleWhy))return;
   if(!window.confirm("Generate the season matchup schedule for all registered teams? This locks the calendar against replacement."))return;
   if(await perform({action:"generate_matchups",reason:scheduleWhy},"Matchup schedule generated."))setScheduleWhy("");
 }
 return <div style={{display:"grid",gap:16}}>
  <section className="panel">
   <div className="panel-top"><h3>Scoring calendar</h3><span className="status-chip">{locked?"LOCKED":`${state.periods.length} SAVED`}</span></div>
   {locked?<p className="muted">Stored scoring or matchups prevent calendar replacement.</p>:<>
    <p className="muted">Set dates once the NPB schedule is verified. This editor does not verify or import game schedules.</p>
    <div style={wrap}><label>Season start<input style={wide} type="date" min={`${season}-01-01`} max={`${season}-12-31`} value={start} onChange={e=>setStart(e.target.value)} disabled={busy}/></label>
     <label>Season end<input style={wide} type="date" min={`${season}-01-01`} max={`${season}-12-31`} value={end} onChange={e=>setEnd(e.target.value)} disabled={busy}/></label>
     <button className="toggle" disabled={busy||!start||!end||start>end||!start.startsWith(String(season))||!end.startsWith(String(season))} onClick={()=>{if(!draft.length||window.confirm("Replace the unsaved calendar draft with generated periods?"))setDraft(buildPeriods(start,end,state.minimumWeeklyOuts,extend));}}>Build draft weeks</button>
    </div>
    <label style={{display:"flex",gap:8,alignItems:"center",marginTop:10}}><input type="checkbox" checked={extend} onChange={e=>setExtend(e.target.checked)} disabled={busy}/> Combine a partial opening week with the following week</label>
    <p className="muted">Seven-day weeks use {ip(state.minimumWeeklyOuts)} IP. Draft short or long weeks use prorated minimums rounded to 5 IP; review and edit before saving. Acquisitions remain unlimited.</p>
   </>}
   <div className="table-wrap"><table><thead><tr><th>Period name</th><th>Start</th><th>End</th><th>Minimum outs</th><th>Minimum IP</th><th></th></tr></thead>
    <tbody>{(locked?state.periods:draft).map((p,i)=><tr key={i}>
     <td><input aria-label={`Period ${i+1} name`} style={{minWidth:125,width:"100%"}} value={p.period_name} maxLength={80} disabled={locked||busy} onChange={e=>edit(i,{period_name:e.target.value})}/></td>
     <td><input aria-label={`Period ${i+1} start`} type="date" value={p.start_date} disabled={locked||busy} onChange={e=>edit(i,{start_date:e.target.value})}/></td>
     <td><input aria-label={`Period ${i+1} end`} type="date" value={p.end_date} disabled={locked||busy} onChange={e=>edit(i,{end_date:e.target.value})}/></td>
     <td><input aria-label={`Period ${i+1} minimum outs`} type="number" min={0} step={1} style={{width:85}} value={Number.isFinite(p.minimum_pitching_outs)?p.minimum_pitching_outs:""} disabled={locked||busy} onChange={e=>edit(i,{minimum_pitching_outs:e.target.valueAsNumber})}/></td>
     <td>{Number.isInteger(p.minimum_pitching_outs)&&p.minimum_pitching_outs>=0?ip(p.minimum_pitching_outs):"—"}</td>
     <td>{!locked&&<button className="toggle" disabled={busy} onClick={()=>setDraft(draft.filter((_,j)=>j!==i))}>Remove</button>}</td>
    </tr>)}</tbody></table></div>
   {!draft.length&&!locked&&<Empty>No periods configured.</Empty>}
   {!locked&&<><div style={{display:"flex",gap:8,marginTop:12,flexWrap:"wrap"}}><button className="toggle" disabled={busy||draft.length>=366} onClick={()=>{const last=sorted.at(-1);const day=last?.end_date?plusDays(last.end_date,1):"";setDraft([...draft,{period_name:`Period ${draft.length+1}`,start_date:day,end_date:day?plusDays(day,6):"",minimum_pitching_outs:state.minimumWeeklyOuts}]);}}>Add period</button><button className="toggle" disabled={busy} onClick={()=>setDraft(state.periods.map(p=>({...p})))}>Reset to saved</button></div>
    {draft.length>0&&!valid&&<p role="alert" style={{color:"#982d32"}}>Periods must be contiguous, nonoverlapping, within the season, with valid minimums.</p>}
    <Reason value={why} onChange={setWhy} disabled={busy}/>
    <button className="primary" disabled={busy||!valid||!validReason(why)} onClick={()=>void save()}>Save calendar</button>
   </>}
  </section>
  <section className="panel"><div className="panel-top"><h3>Matchup schedule</h3><span className="status-chip">{state.matchupCount} MATCHUPS</span></div>
   {!state.matchupCount?<><p>{state.teams.length!==state.ownerLimit?`All ${state.ownerLimit} owners must register before scheduling.`:!state.periods.length?"Save a scoring calendar first.":`Ready to generate ${state.periods.length*state.ownerLimit/2} matchups.`}</p>
    <Reason value={scheduleWhy} onChange={setScheduleWhy} disabled={busy||state.teams.length!==state.ownerLimit||!state.periods.length}/>
    <button className="primary" disabled={busy||state.teams.length!==state.ownerLimit||!state.periods.length||!validReason(scheduleWhy)} onClick={()=>void schedule()}>Generate matchups</button>
   </>:<p className="muted">Matchups already exist. They cannot be overwritten using this control.</p>}
  </section>
 </div>;
}
function KasdinPenaltyControls({state,busy,perform}:{state:State;busy:boolean;perform:(action:Action,notice:string)=>Promise<boolean>}){
 const [week,setWeek]=useState(""),[team,setTeam]=useState(""),[why,setWhy]=useState("");
 const current=state.kasdinPenalties?.find(p=>p.week_start===week);
 const validWeek=state.periods.some(p=>p.start_date===week);
 const validTeam=state.teams.some(t=>t.id===team);
 const name=(id:string)=>state.teams.find(t=>t.id===id)?.team_name??"Unlisted team";
 const available=state.kasdinPenaltiesAvailable===true;
 async function apply(){
   if(!available||!validWeek||!validTeam||!validReason(why)||busy)return;
   if(!window.confirm(`Add 15 to ${name(team)}'s Kasdin Index for the selected scoring period only?${current?" This replaces the existing penalty for that period.":""}`))return;
   if(await perform({action:"set_kasdin_penalty",week_start:week,team_id:team,reason:why},"15-point Kasdin Index penalty saved."))setWhy("");
 }
 async function clear(){
   if(!available||!validWeek||!current||!validReason(why)||busy)return;
   if(!window.confirm("Remove the 15-point penalty for this scoring period?"))return;
   if(await perform({action:"clear_kasdin_penalty",week_start:week,reason:why},"Kasdin Index penalty removed."))setWhy("");
 }
 return <section className="panel">
  <div className="panel-top"><h3>Kasdin Index penalty</h3><span className="status-chip">+15 POINTS</span></div>
  <p className="muted">One designated team per scoring period. The penalty adds 15 to that period’s cumulative index score only. It does not change player statistics, category ranks, or later periods.</p>
  {!available?<p role="alert">Kasdin Index penalty controls are not available yet.</p>:!state.periods.length?<Empty>Configure the scoring calendar before assigning a penalty.</Empty>:<>
   <label>Scoring period<select style={{...wide,maxWidth:450}} value={week} disabled={busy} onChange={e=>{const w=e.target.value;setWeek(w);setTeam(state.kasdinPenalties?.find(p=>p.week_start===w)?.team_id??"");setWhy("");}}><option value="">Select scoring period</option>{state.periods.map(p=><option key={p.start_date} value={p.start_date}>{p.period_name} · through {p.end_date}</option>)}</select></label>
   {validWeek&&<>
    {current?<p style={{marginTop:12}}><strong>Current penalty:</strong> {name(current.team_id)} (+15) · {current.reason}</p>:<p className="muted" style={{marginTop:12}}>No penalty assigned for this period.</p>}
    <label>Designated owner<select style={{...wide,maxWidth:450}} value={team} disabled={busy} onChange={e=>setTeam(e.target.value)}><option value="">Select team</option>{state.teams.map(t=><option key={t.id} value={t.id}>{t.team_name}</option>)}</select></label>
    <Reason value={why} onChange={setWhy} disabled={busy}/>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="primary" disabled={busy||!validTeam||!validReason(why)} onClick={()=>void apply()}>{current?"Update penalty":"Assign penalty"}</button>
    {current&&<button className="toggle" disabled={busy||!validReason(why)} onClick={()=>void clear()}>Remove penalty</button>}</div>
   </>}
  </>}
 </section>;
}
export default function Commissioner({client,leagueId,season,onTeamsChanged,onAuction,onInvitations,onTrades}:Props){
 const [state,setState]=useState<State|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [view,setView]=useState<"teams"|"rosters"|"season"|"kasdin"|"history">("teams");
 const [selected,setSelected]=useState(""),[newName,setNewName]=useState(""),[renameWhy,setRenameWhy]=useState("");
 const [replacementEmail,setReplacementEmail]=useState(""),[replacementWhy,setReplacementWhy]=useState(""),[links,setLinks]=useState<{id:string;url:string;email:string}[]>([]);
 const [rosterTeam,setRosterTeam]=useState(""),[drop,setDrop]=useState(""),[search,setSearch]=useState(""),[add,setAdd]=useState(""),[rosterWhy,setRosterWhy]=useState("");
 const [historyView,setHistoryView]=useState<"audit"|"transactions">("audit");
 const working=useRef(false),mounted=useRef(true);
 const load=useCallback(async(signal?:AbortSignal)=>{
   const body=await api(client,leagueId,season,undefined,signal);
   if(!Array.isArray(body.teams)||!Array.isArray(body.audit)||!Array.isArray(body.rosters)||!Array.isArray(body.periods))throw new Error("Commissioner data is unavailable.");
   if(mounted.current&&!signal?.aborted){setState(body);setError("");}
 },[client,leagueId,season]);
 useEffect(()=>{mounted.current=true;const c=new AbortController();load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>{mounted.current=false;c.abort();};},[load]);
 async function refresh(){if(working.current)return;try{await load();}catch(e){setError(e instanceof Error?e.message:"Refresh failed.");}}
 async function perform(action:Action,success:string){
   if(working.current)return false;
   working.current=true;setBusy(true);setError("");setNotice("");
   try{
    const result=await api(client,leagueId,season,action);
    if(result.success!==true)throw new Error("Action could not be confirmed. Refresh before retrying.");
    if(action.action==="create_replacement"){
      if(!/^r_[0-9a-f]{64}$/.test(result.token)||typeof result.invitation_id!=="string")throw new Error("Replacement was created but the private link could not be confirmed. Refresh before retrying.");
      setLinks(old=>[{id:result.invitation_id,url:window.location.origin+"/#invite="+result.token,email:result.recipient_email},...old]);
    }
    if(action.action==="revoke_replacement")setLinks(old=>old.filter(l=>l.id!==action.invitation_id));
    setNotice(success);
    try{await load();}catch{setError("Action completed, but refresh failed. Refresh before making another change.");}
    if(action.action==="rename_team")onTeamsChanged();
    return true;
   }catch(e){setError(e instanceof Error?e.message:"Action could not be confirmed.");return false;}
   finally{working.current=false;if(mounted.current)setBusy(false);}
 }
 const team=state?.teams.find(t=>t.id===selected);
 const currentRoster=useMemo(()=>state?.rosters.filter(p=>p.team_id===rosterTeam)??[],[state,rosterTeam]);
 const filtered=useMemo(()=>(state?.freePlayers??[]).filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase())||p.player_id.includes(search.trim())),[state,search]);
 const chosen=state?.freePlayers.find(p=>p.player_id===add),dropped=currentRoster.find(p=>String(p.id)===drop);
 const teamName=(id:string|null)=>state?.teams.find(t=>t.id===id)?.team_name??(id?"Former team":"League");
 const activeAuction=state?.auctionStatus==="live"||state?.auctionStatus==="paused";
 async function rename(){
   if(!team||!newName.trim()||!validReason(renameWhy)||busy)return;
   if(!window.confirm(`Rename "${team.team_name}" to "${newName.trim()}"?`))return;
   if(await perform({action:"rename_team",team_id:team.id,team_name:newName,reason:renameWhy},"Team renamed."))setRenameWhy("");
 }
 async function replacement(){
   if(!team||team.role!=="owner"||!replacementEmail.trim()||!validReason(replacementWhy)||activeAuction||busy)return;
   if(!window.confirm(`Create a private replacement invitation for ${team.team_name} addressed to ${replacementEmail.trim()}? Current owner remains until acceptance.`))return;
   if(await perform({action:"create_replacement",team_id:team.id,recipient_email:replacementEmail,reason:replacementWhy},"Replacement invitation created. Copy and send it privately.")){setReplacementEmail("");setReplacementWhy("");}
 }
 async function correct(){
   if(!rosterTeam||(!chosen&&!dropped)||!!add&&!chosen||!!drop&&!dropped||!validReason(rosterWhy)||state?.auctionStatus!=="completed"||busy)return;
   if(!window.confirm(`Apply roster correction for ${teamName(rosterTeam)}? ${chosen?"Add "+chosen.name+". ":""}${dropped?"Drop "+dropped.name+".":""}`))return;
   if(await perform({action:"correct_roster",team_id:rosterTeam,add_player_id:chosen?.player_id??null,drop_ownership_id:dropped?.id??null,reason:rosterWhy},"Roster correction completed.")){setAdd("");setDrop("");setSearch("");setRosterWhy("");}
 }
 async function revoke(invite:Invite){
   const why=window.prompt("Reason for revoking this replacement invitation:");
   if(why===null)return;
   if(!validReason(why)){setError("Reason must contain 3 to 250 characters.");return;}
   await perform({action:"revoke_replacement",invitation_id:invite.id,reason:why},"Replacement invitation revoked.");
 }
 async function copy(url:string){try{await navigator.clipboard.writeText(url);setNotice("Private link copied.");}catch{setNotice("Select and copy the link manually.");}}
 return <div style={{display:"grid",gap:16}}>
  <div className="page-title"><h1>Commissioner control center</h1><p className="subhead">Manage teams, rosters, season setup and administrative history.</p></div>
  <section className="panel">
   <div className="panel-top"><h3>League readiness</h3><button className="toggle" onClick={()=>void refresh()} disabled={busy}>Refresh</button></div>
   {error&&<p role="alert" style={{color:"#982d32"}}>{error}</p>}{notice&&<p role="status">{notice}</p>}
   {!state?<Empty>{error?"Unable to load commissioner tools.":"Loading commissioner tools…"}</Empty>:<>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,155px),1fr))",gap:16,margin:"20px 0"}}>
      <div><small className="muted">Registered owners</small><h2>{state.teams.length}/{state.ownerLimit}</h2></div>
      <div><small className="muted">Auction status</small><h3>{label(state.auctionStatus)}</h3></div>
      <div><small className="muted">Scoring periods</small><h2>{state.periods.length}</h2></div>
      <div><small className="muted">Matchups scheduled</small><h2>{state.matchupCount}</h2></div>
      <div><small className="muted">Verified NPB dates</small><h2>{state.daysInCalendar?`${state.calendarVerifiedDays}/${state.daysInCalendar}`:state.verifiedDates}</h2></div>
    </div>
    <p className="muted">{!state.verifiedDates?"No verified NPB schedule is loaded. Lineup editing remains protected.":`${state.scheduledGameDates} verified dates with scheduled games; ${state.lockDates} total lineup-lock dates.`}</p>
    <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:12}}><button className="toggle" onClick={onInvitations}>Manage new-owner invitations</button><button className="toggle" onClick={onAuction}>Auction controls</button><button className="toggle" onClick={onTrades}>Completed trades</button></div>
   </>}
  </section>
  {state&&<>
   <div style={{display:"flex",flexWrap:"wrap",gap:8}}>{([["teams","Owners & teams"],["rosters","Roster corrections"],["season","Season setup"],["kasdin","Kasdin Index"],["history","Audit & transactions"]] as const).map(([key,l])=><button key={key} className={view===key?"primary":"toggle"} onClick={()=>setView(key)}>{l}</button>)}</div>
   {view==="teams"&&<>
    <section className="panel"><h3>Registered teams</h3><div className="table-wrap"><table><thead><tr><th>Team</th><th>Role</th><th>Players</th><th>Budget</th></tr></thead><tbody>{state.teams.map(t=><tr key={t.id}><td>{t.team_name}</td><td>{label(t.role)}</td><td>{state.rosters.filter(p=>p.team_id===t.id).length}/{state.rosterCapacity}</td><td>${t.auction_budget_remaining}/${t.auction_budget_total}</td></tr>)}</tbody></table></div></section>
    <section className="panel"><h3>Team management</h3>
      <label>Choose team<select style={{...wide,maxWidth:450}} value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setNewName(state.teams.find(t=>t.id===e.target.value)?.team_name??"");setRenameWhy("");setReplacementEmail("");setReplacementWhy("");}}><option value="">Select a team</option>{state.teams.map(t=><option key={t.id} value={t.id}>{t.team_name}</option>)}</select></label>
      {team&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,275px),1fr))",gap:18,marginTop:20}}>
       <div><h3>Rename team</h3><label>New team name<input style={wide} value={newName} onChange={e=>setNewName(e.target.value)} maxLength={40} disabled={busy}/></label><Reason value={renameWhy} onChange={setRenameWhy} disabled={busy}/><button className="primary" disabled={busy||!newName.trim()||newName.trim()===team.team_name||!validReason(renameWhy)} onClick={()=>void rename()}>Rename team</button></div>
       {team.role==="owner"&&<div><h3>Replace owner</h3><p className="muted">The current owner keeps access until the intended verified-email recipient accepts. The existing team is preserved.</p><label>Replacement owner's email<input style={wide} type="email" value={replacementEmail} onChange={e=>setReplacementEmail(e.target.value)} disabled={busy||activeAuction} maxLength={254}/></label><Reason value={replacementWhy} onChange={setReplacementWhy} disabled={busy||activeAuction}/><button className="primary" disabled={busy||activeAuction||!replacementEmail.includes("@")||!validReason(replacementWhy)||state.replacements.some(r=>r.team_id===team.id&&r.status==="pending")} onClick={()=>void replacement()}>Create replacement link</button>{activeAuction&&<Empty>Unavailable during an active auction.</Empty>}</div>}
      </div>}
      {links.filter(l=>state.replacements.some(r=>r.id===l.id&&r.status==="pending")||!state.replacements.some(r=>r.id===l.id)).map(l=><div key={l.id} style={{border:"1px solid var(--line)",padding:14,marginTop:14,borderRadius:6}}><strong>Private replacement link · {l.email}</strong><div style={{...wrap,marginTop:10}}><input aria-label="Private replacement link" style={{flex:"1 1 250px",minWidth:0}} value={l.url} readOnly onFocus={e=>e.target.select()}/><button className="toggle" onClick={()=>void copy(l.url)}>Copy link</button></div><p className="muted">Copy before leaving this page. The original token is never stored.</p></div>)}
    </section>
    <section className="panel"><h3>Replacement invitations</h3>{state.replacements.length?<div className="table-wrap"><table><thead><tr><th>Team</th><th>Intended email</th><th>Status</th><th>Expires</th><th>Action</th></tr></thead><tbody>{state.replacements.map(r=><tr key={r.id}><td>{teamName(r.team_id)}</td><td>{r.recipient_email}</td><td>{label(r.status)}</td><td>{dateLabel(r.expires_at)}</td><td>{r.status==="pending"&&<button className="toggle" disabled={busy} onClick={()=>void revoke(r)}>Revoke</button>}</td></tr>)}</tbody></table></div>:<Empty>No replacement invitations.</Empty>}</section>
   </>}
   {view==="rosters"&&<section className="panel"><h3>Correct team roster</h3><p className="muted">Add an unowned eligible player, drop an owned player or do both atomically. No auction budget changes. Locked and historical lineups remain unchanged.</p>
    {state.auctionStatus!=="completed"&&<p>Roster corrections open after auction completion.</p>}
    <label>Team<select style={{...wide,maxWidth:450}} value={rosterTeam} onChange={e=>{setRosterTeam(e.target.value);setDrop("");setAdd("");setSearch("");setRosterWhy("");}} disabled={busy||state.auctionStatus!=="completed"}><option value="">Select a team</option>{state.teams.map(t=><option key={t.id} value={t.id}>{t.team_name}</option>)}</select></label>
    {rosterTeam&&<>
     <p>{currentRoster.length}/{state.rosterCapacity} players. Projected roster: {currentRoster.length+(chosen?1:0)-(dropped?1:0)}/{state.rosterCapacity}</p>
     <div className="table-wrap"><table><thead><tr><th>Player</th><th>Eligibility</th><th>Acquisition</th></tr></thead><tbody>{currentRoster.map(p=><tr key={p.id}><td>{p.name}</td><td>{p.positions.join(" / ")}</td><td>{label(p.acquisition_type)}</td></tr>)}</tbody></table></div>
     <label style={{display:"block",marginTop:12}}>Drop player (optional)<select style={wide} value={drop} onChange={e=>setDrop(e.target.value)} disabled={busy}><option value="">Keep current players</option>{currentRoster.map(p=><option key={p.id} value={p.id}>{p.name} · {p.positions.join("/")}</option>)}</select></label>
     <label style={{display:"block",marginTop:12}}>Search available players<input style={wide} placeholder="Player name or ID" value={search} onChange={e=>{setSearch(e.target.value);setAdd("");}} disabled={busy}/></label>
     <label style={{display:"block",marginTop:12}}>Add player (optional)<select style={wide} value={add} onChange={e=>setAdd(e.target.value)} disabled={busy}><option value="">No addition</option>{filtered.slice(0,100).map(p=><option key={p.player_id} value={p.player_id}>{p.name} · {p.positions.join("/")}</option>)}</select></label>
     {filtered.length>100&&<Empty>Showing first 100 of {filtered.length} eligible free agents. Search to narrow results.</Empty>}
     <Reason value={rosterWhy} onChange={setRosterWhy} disabled={busy}/>
     <button className="primary" disabled={busy||(!chosen&&!dropped)||!!drop&&!dropped||!!add&&!chosen||!validReason(rosterWhy)||currentRoster.length+(chosen?1:0)-(dropped?1:0)>state.rosterCapacity} onClick={()=>void correct()}>Apply correction</button>
    </>}
   </section>}
   {view==="season"&&<Calendar state={state} season={season} busy={busy} perform={perform}/>}
   {view==="kasdin"&&<KasdinPenaltyControls state={state} busy={busy} perform={perform}/>}
   {view==="history"&&<section className="panel"><div className="panel-top"><h3>{historyView==="audit"?"Commissioner audit log":"Player transaction history"}</h3><button className="toggle" onClick={()=>setHistoryView(historyView==="audit"?"transactions":"audit")}>{historyView==="audit"?"View transactions":"View audit log"}</button></div>
     {historyView==="audit"?state.audit.length?<><p className="muted">Latest 100 administrative records. Earlier records remain in the database.</p><div className="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th>Team</th><th>Actor</th><th>Reason</th><th>Details</th></tr></thead><tbody>{state.audit.map(r=><tr key={r.id}><td>{dateLabel(r.created_at)}</td><td>{label(r.action)}</td><td>{teamName(r.target_team_id)}</td><td>{r.actorLabel}</td><td>{r.reason}</td><td><details><summary>View</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxWidth:330,fontSize:11}}>{JSON.stringify({before:r.before_state,after:r.after_state},null,2)}</pre></details></td></tr>)}</tbody></table></div></>:<Empty>No commissioner actions recorded.</Empty>:state.history.length?<><p className="muted">Latest 50 acquisitions and 50 releases. Completed trade details are available in Trades.</p><div className="table-wrap"><table><thead><tr><th>When</th><th>Team</th><th>Player</th><th>Event</th><th>Method</th><th>Price</th></tr></thead><tbody>{state.history.map(r=><tr key={r.id+"-"+r.event}><td>{dateLabel(r.date)}</td><td>{teamName(r.team_id)}</td><td>{r.name}</td><td>{label(r.event)}</td><td>{label(r.method??"unknown")}</td><td>{r.price===null?"—":"$"+r.price}</td></tr>)}</tbody></table></div></>:<Empty>No player transactions recorded.</Empty>}
    </section>}
  </>}
 </div>;
}
