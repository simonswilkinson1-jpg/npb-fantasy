"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dateInTimezone } from "./scoring-model";
import { clampSeasonDate, lineupSlots, playerLabel, rosterCapacity, validLineupDate } from "./my-team-model";
import type { MyTeamData, PlayerInfo, Slot } from "./my-team-model";

type Props = {
  client: SupabaseClient | null;
  leagueId: string | null;
  season: number;
};

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: MyTeamData };

export default function MyTeam({ client, leagueId, season }: Props) {
  const [date, setDate] = useState(() => clampSeasonDate(dateInTimezone("Asia/Tokyo"), season));
  const [refresh, setRefresh] = useState(0);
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
        const result = await fetch(`/api/my-team?${params}`, {
          headers: { Authorization: `Bearer ${session.data.session.access_token}` },
          cache: "no-store", signal: controller.signal,
        });
        const body = await result.json();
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
      <p className="subhead">{season} season · Your roster and saved daily lineups</p>
    </div>
    {!client || !leagueId ? <div className="panel empty-state"><strong>League membership required</strong><p>Sign in and join a league to view your team.</p></div> : <>
      <div className="panel scoring-period">
        <label htmlFor="my-team-date"><strong>Lineup date (Japan time)</strong></label>
        <div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"center"}}>
          <input id="my-team-date" type="date" value={date} min={`${season}-01-01`} max={`${season}-12-31`}
            onChange={e=>{if(validLineupDate(e.target.value,season))setDate(e.target.value);}} />
          <button className="toggle" onClick={()=>setRefresh(n=>n+1)}>Refresh team</button>
        </div>
        <span className="muted">Saved lineups are shown for this date. Roster ownership and auction budget reflect the current database state.</span>
      </div>
      {state.status === "error" ? <div className="panel"><h3>Team unavailable</h3><p role="alert">{state.message}</p><button className="primary" onClick={()=>setRefresh(n=>n+1)}>Retry</button></div>
        : !data ? <div className="panel" role="status"><p>Loading your team…</p></div>
        : <TeamDetails data={data}/>}
    </>}
  </>;
}

function TeamDetails({data}:{data:MyTeamData}) {
  const capacity = rosterCapacity(data.positions);
  const players = new Map(data.players.map(player => [player.player_id, player]));
  const sortedOwnership = [...data.ownership].sort((a,b) => playerLabel(players,a.player_id).localeCompare(playerLabel(players,b.player_id)));
  const assignments = lineupSlots(data.positions,data.lineup);
  const assigned = data.lineup.length;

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
    </section>

    <section className="panel" style={{marginBottom:15}}>
      <div className="panel-top"><h3>Daily lineup · {data.lineupDate}</h3><span className="status-chip">{assigned} SAVED</span></div>
      <p className="muted">Read-only view of stored assignments. Lineup editing is not enabled yet.</p>
      {!data.positions.length && <p role="status">Roster positions have not been configured for this season.</p>}
      {!assigned && <p role="status">No lineup assignments saved for this date.</p>}
      {(["batting","pitching","bench"] as const).map(type => {
        const slots=assignments.slots.filter(slot => slot.type === type);
        if(!slots.length)return null;
        return <SlotTable key={type} title={type==="batting" ? "Batting" : type==="pitching" ? "Pitching" : "Bench"} slots={slots} players={players}/>;
      })}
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

function SlotTable({title,slots,players}:{title:string;slots:Slot[];players:Map<string,PlayerInfo>}) {
  return <div style={{marginTop:20}}>
    <div className="panel-top"><h3 style={{margin:0}}>{title}</h3><span className="muted">{slots.filter(slot=>slot.entry).length}/{slots.length} assigned</span></div>
    <div className="table-wrap" style={{marginTop:8}}>
      <table><thead><tr><th style={{width:"20%"}}>Slot</th><th>Player</th><th style={{width:"25%"}}>Status</th></tr></thead><tbody>
        {slots.map(slot=><tr key={slot.key}>
          <td><strong>{slot.label}</strong></td>
          <td>{slot.entry ? playerLabel(players,slot.entry.player_id) : <span className="muted">Unassigned</span>}</td>
          <td>{slot.entry ? slot.entry.is_active ? "Active" : slot.type==="bench" ? "Bench" : "Inactive" : "—"}</td>
        </tr>)}
      </tbody></table>
    </div>
  </div>;
}
