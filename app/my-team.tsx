"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dateInTimezone } from "./scoring-model";
import { clampSeasonDate, eligibleForSlot, lineupSlots, playerLabel, rosterCapacity, validLineupDate } from "./my-team-model";
import type { MyTeamData, PlayerInfo, Slot } from "./my-team-model";
import { RosterDropPanel } from "./free-agents";

type Props = {
  client: SupabaseClient | null;
  leagueId: string | null;
  season: number;
  onFreeAgents?:()=>void;
};

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: MyTeamData };

export default function MyTeam({ client, leagueId, season, onFreeAgents }: Props) {
  const [date, setDate] = useState(() => clampSeasonDate(dateInTimezone("Asia/Tokyo"), season));
  const [refresh, setRefresh] = useState(0);
  const [rosterNotice,setRosterNotice]=useState("");
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    if (!client || !leagueId || !validLineupDate(date, season)) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    async function load() {
      try {
        const session = await client!.auth.getSession();
        if (controller.signal.aborted) return;
        if (session.error || !session.data.session) throw new Error("Sign in again to view your team.");
        const params = new URLSearchParams({ league_id: leagueId!, season: String(season), date });
        const result = await fetch(`/api/myteam?${params}`, {
          headers: { Authorization: `Bearer ${session.data.session.access_token}` },
          cache: "no-store", signal: controller.signal,
        });
        const body = await result.json().catch(() => ({ error: "Team service returned an unexpected response." }));
        if (!result.ok) throw new Error(typeof body.error === "string" ? body.error : "Unable to load your team.");
        if (!controller.signal.aborted) setState({ status: "ready", data: body as MyTeamData });
      } catch (error) {
        if (!controller.signal.aborted) setState({ status: "error", message: error instanceof Error ? error.message : "Unable to load your team." });
      }
    }
    void load();
    return () => controller.abort();
  }, [client, leagueId, season, date, refresh]);

  const data = state.status === "ready" && state.data.lineupDate === date ? state.data : null;
  return <>
    <div className="page-title">
      <div className="eyebrow accent">TEAM MANAGEMENT</div>
      <h1>{data?.team.team_name ?? "My Team"}</h1>
      <p className="subhead">{season} season · Your roster and daily lineups</p>
    </div>
    {!client || !leagueId ? <div className="panel empty-state"><strong>League membership required</strong><p>Sign in and join a league to view your team.</p></div> : <>
      <div className="panel scoring-period">
        <label htmlFor="my-team-date"><strong>Lineup date (Japan time)</strong></label>
        <div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"center"}}>
          <input id="my-team-date" type="date" value={date} min={`${season}-01-01`} max={`${season}-12-31`}
            onChange={e=>{if(validLineupDate(e.target.value,season))setDate(e.target.value);}} />
          <button className="toggle" onClick={()=>setRefresh(n=>n+1)}>Refresh team</button>
        </div>
        {rosterNotice&&<p role="status">{rosterNotice}</p>}
        <span className="muted">Select a date to view or edit its lineup. Roster ownership and auction budget reflect the current database state.</span>
      </div>
      {state.status === "error" ? <div className="panel"><h3>Team unavailable</h3><p role="alert">{state.message}</p><button className="primary" onClick={()=>setRefresh(n=>n+1)}>Retry</button></div>
        : !data ? <div className="panel" role="status"><p>Loading your team…</p></div>
        : <TeamDetails key={`${leagueId}-${date}-${refresh}`} data={data} client={client!} leagueId={leagueId!} season={season} onFreeAgents={onFreeAgents} onRosterChanged={()=>{setRosterNotice("Player dropped. Your roster has been refreshed.");setRefresh(n=>n+1);}} onSave={async assignments => {
          const session = await client!.auth.getSession();
          if (session.error || !session.data.session) throw new Error("Sign in again to save your lineup.");
          const result = await fetch("/api/myteam", {
            method: "POST",
            headers: { Authorization: `Bearer ${session.data.session.access_token}`, "Content-Type": "application/json" },
            body: JSON.stringify({league_id: leagueId, season, date, assignments}),
          });
          const body = await result.json().catch(() => ({error: "Team service returned an unexpected response."}));
          if (!result.ok || body.success !== true) throw new Error(body.error || "Unable to confirm the saved lineup.");
          setRefresh(n => n + 1);
        }}/>}
    </>}
  </>;
}

function TeamDetails({data,onSave,client,leagueId,season,onRosterChanged,onFreeAgents}:{data:MyTeamData;onSave:(assignments:{player_id:string;position:string}[])=>Promise<void>;client:SupabaseClient;leagueId:string;season:number;onRosterChanged:()=>void;onFreeAgents?:()=>void}) {
  const [draft, setDraft] = useState(() => Object.fromEntries(lineupSlots(data.positions,data.lineup).slots.map(slot => [slot.key, slot.entry?.player_id ?? ""])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()),1000);
    return () => clearInterval(timer);
  }, []);
  const state = data.lineupState;
  const lockPassed = !!state?.lock_at && Date.parse(state.lock_at) <= now;
  const editable = state?.editable === true && state.lock_status === "open" && !lockPassed;
  const lockStatus = lockPassed ? "locked" : state?.lock_status ?? "unverified";
  const statusText = lockStatus === "unverified" ? "Schedule not verified — lineup editing unavailable." :
    lockStatus === "rest_day" ? "No NPB games scheduled for this date." :
    lockStatus === "locked" ? "Lineup locked." :
    editable ? "Lineup editing is open." : "Lineup editing is unavailable for this date.";
  const cutoff = state?.lock_at ? new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Tokyo",dateStyle:"medium",timeStyle:"short"}).format(new Date(state.lock_at)) : null;
  const capacity = rosterCapacity(data.positions);
  const players = new Map(data.players.map(player => [player.player_id, player]));
  const sortedOwnership = [...data.ownership].sort((a,b) => playerLabel(players,a.player_id).localeCompare(playerLabel(players,b.player_id)));
  const assignments = lineupSlots(data.positions,data.lineup);
  const assigned = editable ? Object.values(draft).filter(Boolean).length : data.lineup.length;
  const dirty = assignments.slots.some(slot => (draft[slot.key] ?? "") !== (slot.entry?.player_id ?? ""));
  async function save() {
    if (!editable || saving || (state?.lock_at && Date.parse(state.lock_at) <= Date.now())) return;
    setSaving(true); setError("");
    try {
      await onSave(assignments.slots.flatMap(slot => draft[slot.key] ? [{player_id:draft[slot.key],position:slot.position}] : []));
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save lineup."); }
    finally { setSaving(false); }
  }

  return <>
    <div className="stat-grid" style={{marginTop:15,marginBottom:20}}>
      <Summary label="Rostered players" value={data.positions.length ? `${data.ownership.length}/${capacity.total}` : String(data.ownership.length)} note="Current ownership"/>
      <Summary label="Auction budget" value={`$${data.team.auction_budget_remaining}`} note={`of $${data.team.auction_budget_total} remaining`}/>
      <Summary label="Active slots" value={data.positions.length ? String(capacity.batting + capacity.pitching) : "—"} note={data.positions.length ? `${capacity.batting} batting · ${capacity.pitching} pitching` : "Roster settings not configured"}/>
      <Summary label="Bench slots" value={data.positions.length ? String(capacity.bench) : "—"} note="Configured league roster"/>
    </div>
    <section className="panel" style={{marginBottom:15}}>
      <div className="panel-top"><h3>Current roster</h3><span className="status-chip">{data.ownership.length} PLAYERS</span></div>
      {data.ownership.length === 0 ? <div className="empty-state"><strong>No players acquired yet</strong><p>Your roster will fill when players are acquired through the league.</p></div> :
        <div className="table-wrap"><table><thead><tr><th>Player</th><th>Eligible positions</th><th>Acquisition</th><th>Price</th></tr></thead>
          <tbody>{sortedOwnership.map(owner=><tr key={owner.player_id}><td><strong>{playerLabel(players,owner.player_id)}</strong></td><td>{players.get(owner.player_id)?.positions.join(" / ") || "Not recorded"}</td><td>{owner.acquisition_type.replace(/_/g," ")}</td><td>{owner.acquisition_price===null ? "—" : `$${owner.acquisition_price}`}</td></tr>)}</tbody>
        </table></div>}
      <RosterDropPanel client={client} leagueId={leagueId} season={season} disabled={dirty||saving} onChanged={onRosterChanged} onFreeAgents={onFreeAgents}/>
    </section>

    <section className="panel" style={{marginBottom:15}}>
      <div className="panel-top"><h3>Daily lineup · {data.lineupDate}</h3><span className="status-chip">{assigned} ASSIGNED</span></div>
      <p role="status"><strong>{statusText}</strong>{cutoff && <> Deadline: {cutoff} JST.</>}</p>
      {state?.source_lineup_date && state.source_lineup_date !== data.lineupDate && <p className="muted">Inherited from {state.source_lineup_date}.</p>}
      {editable && <p className="muted">Choose owned players for each slot. Clear a slot to move its player. Saving sets the lineup for this date; later dates inherit it unless overridden.</p>}
      {!editable && !state?.materialized && <p className="muted">No materialized lineup is confirmed for this date.</p>}
      {!data.positions.length && <p role="status">Roster positions have not been configured for this season.</p>}
      {!assigned && <p role="status">No lineup assignments for this date.</p>}
      {(["batting","pitching","bench"] as const).map(type => {
        const slots=assignments.slots.filter(slot => slot.type === type);
        if(!slots.length)return null;
        return <SlotTable key={type} title={type==="batting" ? "Batting" : type==="pitching" ? "Pitching" : "Bench"} slots={slots} players={players} editable={editable} saving={saving} draft={draft}
          owned={sortedOwnership.map(row=>row.player_id)} onChange={(key,value)=>setDraft(old=>({...old,[key]:value}))}/>;
      })}
      {editable && <div style={{marginTop:20,display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        <button className="primary" disabled={saving} onClick={()=>void save()}>{saving ? "Saving…" : "Save lineup"}</button>
        <button className="toggle" disabled={saving || !dirty} onClick={()=>{setDraft(Object.fromEntries(assignments.slots.map(slot=>[slot.key,slot.entry?.player_id??""])));setError("");}}>Reset changes</button>
        {dirty && <span className="muted">Unsaved changes</span>}
        {error && <p role="alert">{error}</p>}
      </div>}
      {assignments.extra.length>0 && <><h3 style={{marginTop:20}}>Additional stored assignments</h3><p role="alert">These records do not fit the configured slots.</p>
        <div className="table-wrap"><table><thead><tr><th>Position</th><th>Player</th><th>Status</th></tr></thead><tbody>
          {assignments.extra.map((row,i)=><tr key={`${row.player_id}-${i}`}><td>{row.position}</td><td>{playerLabel(players,row.player_id)}</td><td>{row.is_active ? "Active":"Inactive"}</td></tr>)}
        </tbody></table></div></>}
    </section>
  </>;
}

function Summary({label,value,note}:{label:string;value:string;note:string}) {
  return <div className="stat-card"><span className="eyebrow">{label.toUpperCase()}</span><strong>{value}</strong><small>{note}</small></div>;
}

function SlotTable({title,slots,players,editable,saving,draft,owned,onChange}:{title:string;slots:Slot[];players:Map<string,PlayerInfo>;editable:boolean;saving:boolean;draft:Record<string,string>;owned:string[];onChange:(key:string,value:string)=>void}) {
  return <div style={{marginTop:20}}>
    <div className="panel-top"><h3 style={{margin:0}}>{title}</h3><span className="muted">{slots.filter(slot=>editable ? draft[slot.key] : slot.entry).length}/{slots.length} assigned</span></div>
    <div className="table-wrap" style={{marginTop:8}}>
      <table><thead><tr><th style={{width:"20%"}}>Slot</th><th>Player</th><th style={{width:"25%"}}>Status</th></tr></thead><tbody>
        {slots.map(slot=><tr key={slot.key}>
          <td><strong>{slot.label}</strong></td>
          <td>{editable ? <select disabled={saving} aria-label={`${slot.label} player`} value={draft[slot.key] ?? ""} onChange={event=>onChange(slot.key,event.target.value)} style={{maxWidth:"100%",minWidth:160}}>
            <option value="">Unassigned</option>
            {owned.filter(id=>eligibleForSlot(players.get(id),slot.position) || id===draft[slot.key]).map(id=><option key={id} value={id} disabled={Object.entries(draft).some(([key,value])=>key!==slot.key&&value===id)}>{playerLabel(players,id)}{players.get(id)?.positions.length ? ` · ${players.get(id)!.positions.join("/")}` : ""}</option>)}
          </select> : slot.entry ? playerLabel(players,slot.entry.player_id) : <span className="muted">Unassigned</span>}</td>
          <td>{editable ? draft[slot.key] ? slot.type==="bench"?"Bench":"Active" : "—" : slot.entry ? slot.entry.is_active ? "Active" : slot.type==="bench" ? "Bench" : "Inactive" : "—"}</td>
        </tr>)}
      </tbody></table>
    </div>
  </div>;
}
