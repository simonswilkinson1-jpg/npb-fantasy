"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  categories, dateInTimezone, defaultPeriod, formatStatistic, headToHeadStandings,
  innings, matchupStatus, kasdinMovement,
} from "./scoring-model";
import type { Format, Matchup, Period, ScoringData } from "./scoring-model";

type Props = {
  client: SupabaseClient | null;
  leagueId: string | null;
  season: number;
  guest: boolean;
  view: "Matchups" | "Standings";
  format: Format;
  onFormatChange: (format: Format) => void;
  preseason?: boolean;
};
type LoadState =
  | { status: "loading" }
  | { status: "ready"; data: ScoringData }
  | { status: "error"; message: string };

export default function ScoringViews({ client, leagueId, season, guest, view, format, onFormatChange, preseason = false }: Props) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [refresh, setRefresh] = useState(0);
  const [selectedPeriod, setSelectedPeriod] = useState("");

  useEffect(() => {
    if (!client || guest || !leagueId) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    async function load() {
      try {
        const { data, error } = await client!.auth.getSession();
        if (controller.signal.aborted) return;
        if (error || !data.session) {
          setState({ status: "error", message: "Sign in again to view scoring." });
          return;
        }
        const params = new URLSearchParams({ league_id: leagueId!, season: String(season) });
        if (preseason) params.set("preseason", "1");
        const result = await fetch(`/api/scoring?${params}`, {
          headers: { Authorization: `Bearer ${data.session.access_token}` },
          cache: "no-store", signal: controller.signal,
        });
        const body = await result.json();
        if (!result.ok) throw new Error(typeof body.error === "string" ? body.error : "Unable to load scoring.");
        if (!controller.signal.aborted) setState({ status: "ready", data: body as ScoringData });
      } catch (error) {
        if (!controller.signal.aborted) {
          setState({ status: "error", message: error instanceof Error ? error.message : "Unable to load scoring." });
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [client, leagueId, season, guest, refresh, preseason]);

  const heading = view === "Matchups" ? "SCORING PERIODS" : "LEAGUE TABLE";
  return <>
    <div className="page-title">
      <div className="eyebrow accent">{heading}</div>
      <h1>{view}</h1>
      <p className="subhead">{season} season · {view === "Matchups" ? "Head-to-head category scoring" : "Head-to-head records, rotisserie totals and the Kasdin Index"}</p>
    </div>
    {view === "Standings" && <div className="toggle-row">
      {(["Head-to-Head", "Rotisserie"] as const).map(option => <button
        key={option} className={format === option ? "toggle active-toggle" : "toggle"}
        aria-pressed={format === option} onClick={() => onFormatChange(option)}>{option}</button>)}
    </div>}
    {guest ? <Message title="League members only">Sign in to view the league’s matchups and standings.</Message>
      : !leagueId ? <Message title="No league selected">Join or create a league to view its scoring.</Message>
      : !client ? <Message title="Scoring unavailable">Supabase configuration is missing.</Message>
      : state.status === "loading" ? <section className="panel" role="status"><p>Loading scoring data…</p></section>
      : state.status === "error" ? <section className="panel">
        <h3>Scoring unavailable</h3><p role="alert">{state.message}</p>
        <button className="primary" onClick={() => setRefresh(n => n + 1)}>Retry</button>
      </section>
      : <>
        <div className="scoring-toolbar"><span className="muted">Stored league results</span>
          <button className="toggle" onClick={() => setRefresh(n => n + 1)}>Refresh results</button>
        </div>
        {!state.data.settings ? <Message title="Season not configured">Scoring settings have not been saved for {season}.</Message>
          : view === "Matchups" ? <Matchups data={state.data} selectedPeriod={selectedPeriod} onPeriodChange={setSelectedPeriod} />
          : format === "Head-to-Head" ? <H2HStandings data={state.data}/>
          : <RotoStandings data={state.data}/>}
        {view === "Standings" && state.data.settings && <KasdinIndex data={state.data}/>}
      </>}
  </>;
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="panel empty-state"><strong>{title}</strong><p>{children}</p></section>;
}

function Matchups({ data, selectedPeriod, onPeriodChange }: {
  data: ScoringData; selectedPeriod: string; onPeriodChange: (value: string) => void;
}) {
  if (!data.settings) return null;
  if (!data.periods.length) {
    return <Message title="Scoring calendar not set">No scoring periods have been configured for the {data.season} season.</Message>;
  }
  const today = dateInTimezone(data.settings.league_timezone);
  const selection = data.periods.some(p => p.start_date === selectedPeriod)
    ? selectedPeriod : defaultPeriod(data.periods, today);
  const period = data.periods.find(p => p.start_date === selection)!;
  const matchups = data.matchups.filter(m => m.week_start === selection);
  const names = new Map(data.teams.map(team => [team.id, team.team_name]));
  const categoryList = categories(data.settings);
  const name = (id: string) => names.get(id) ?? "Unlisted team";
  const finished = matchups.filter(m => m.is_final).length;

  return <>
    <section className="panel scoring-period">
      <label htmlFor="scoring-period"><strong>Scoring period</strong></label>
      <select id="scoring-period" value={selection} onChange={e => onPeriodChange(e.target.value)}>
        {data.periods.map((p: Period) => <option key={p.start_date} value={p.start_date}>
          {p.period_name} · {p.start_date} to {p.end_date}
        </option>)}
      </select>
      <div className="scoring-period-meta">
        <span>Minimum pitching: <strong>{innings(period.minimum_pitching_outs)} IP</strong></span>
        <span>{matchups.length} matchups · {finished} final</span>
      </div>
    </section>
    {matchups.length === 0
      ? <Message title="No matchups scheduled">Pairings have not been generated for this scoring period.</Message>
      : <div className="scoring-matchup-grid">
        {matchups.map(matchup => <MatchupCard key={matchup.home_team_id} matchup={matchup}
          home={name(matchup.home_team_id)} away={name(matchup.away_team_id)} categoryList={categoryList}/>)}
      </div>}
  </>;
}

function MatchupCard({ matchup, home, away, categoryList }: {
  matchup: Matchup; home: string; away: string; categoryList: string[];
}) {
  const status = matchupStatus(matchup);
  const scheduled = status === "Scheduled";
  return <section className="panel scoring-matchup">
    <div className="panel-top">
      <span className="eyebrow">Category matchup</span>
      <span className={`status-chip scoring-${status.toLowerCase()}`}>{status.toUpperCase()}</span>
    </div>
    <div className="scoring-scoreline">
      <div><span>{home}</span><strong>{scheduled ? "—" : matchup.home_wins}</strong><small>Wins</small></div>
      <div className="scoring-ties"><strong>{scheduled ? "—" : matchup.ties}</strong><small>Ties</small></div>
      <div><span>{away}</span><strong>{scheduled ? "—" : matchup.away_wins}</strong><small>Wins</small></div>
    </div>
    {!scheduled && <div className="scoring-categories" aria-label="Category results">
      {categoryList.map(category => {
        const result = matchup.category_results?.[category];
        const label = result === "A" ? home : result === "B" ? away : result === "tie" ? "Tie" : "Pending";
        return <div key={category} className={`scoring-category ${result === "A" || result === "B" ? "scoring-category-won" : ""}`}>
          <span>{category}</span><strong title={label}>{label}</strong>
        </div>;
      })}
    </div>}
    {status === "Provisional" && <p className="muted small-note">Unfinalized results may change.</p>}
  </section>;
}

function H2HStandings({ data }: { data: ScoringData }) {
  const rows = headToHeadStandings(data.teams, data.matchups);
  const hasFinalResults = rows.some(row => row.percentage !== null);
  if (!rows.length) return <Message title="No registered teams">Standings will appear after teams join the league.</Message>;
  return <section className="panel">
    <div className="panel-top"><h3>Head-to-head standings</h3><span className="status-chip">{hasFinalResults ? "FINAL RESULTS ONLY" : "AWAITING FINAL RESULTS"}</span></div>
    <p className="muted">Category wins, losses and ties from finalized scoring periods. A tie counts as half a win.</p>
    {!hasFinalResults && <p role="status">No finalized matchups have been scored yet.</p>}
    <div className="table-wrap"><table className="scoring-table">
      <thead><tr><th>Rank</th><th>Team</th><th>W</th><th>L</th><th>T</th><th>Win %</th><th>Final matchups</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td>{row.rank ?? "—"}</td><td><strong>{row.team_name}</strong></td>
        <td>{row.wins}</td><td>{row.losses}</td><td>{row.ties}</td>
        <td>{row.percentage === null ? "—" : (row.percentage * 100).toFixed(1) + "%"}</td><td>{row.periods}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}

function RotoStandings({ data }: { data: ScoringData }) {
  if (!data.settings) return null;
  if (!data.roto.length) return <Message title="No rotisserie results">No season-long scoring totals have been stored yet.</Message>;
  const categoryList = categories(data.settings);
  const names = new Map(data.teams.map(team => [team.id, team.team_name]));
  const rows = [...data.roto].sort((a, b) => (a.overall_rank ?? Infinity) - (b.overall_rank ?? Infinity) || (names.get(a.team_id) ?? "").localeCompare(names.get(b.team_id) ?? ""));
  return <section className="panel">
    <div className="panel-top"><h3>Rotisserie standings</h3><span className="status-chip">STORED SEASON TOTALS</span></div>
    <p className="muted">Category points are shown above the underlying statistic. Season totals can change as games are scored.</p>
    <div className="table-wrap"><table className="scoring-table roto-table">
      <thead><tr><th>Rank</th><th>Team</th><th>Total pts</th>{categoryList.map(category => <th key={category}>{category}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.team_id}>
        <td>{row.overall_rank ?? "—"}</td><td><strong>{names.get(row.team_id) ?? "Unlisted team"}</strong></td><td><strong>{row.total_points ?? "—"}</strong></td>
        {categoryList.map(category => <td key={category}><strong>{row.category_points?.[category] ?? "—"}</strong><small>{formatStatistic(category, row.category_statistics?.[category])}</small></td>)}
      </tr>)}</tbody>
    </table></div>
  </section>;
}

function KasdinIndex({data}:{data:ScoringData}) {
  const [selected,setSelected]=useState("");
  const [display,setDisplay]=useState<"ranks"|"totals">("ranks");
  const history=data.kasdin??[];
  const snapshot=history.find(h=>h.week_start===selected)??history.at(-1);
  const previous=snapshot?history[history.findIndex(h=>h.week_start===snapshot.week_start)-1]:undefined;
  const nameMap=new Map(data.teams.map(t=>[t.id,t.team_name]));
  const cats=["OBP","HR","R","RBI","SB","IP","K","ERA","WHIP","SVH"];
  const periodName=(date:string)=>data.periods.find(p=>p.start_date===date)?.period_name??date;
  return <section className="panel" style={{marginTop:16}}>
    <div className="panel-top"><h3>Kasdin Index</h3>{snapshot?.complete&&<span className="status-chip">SEASON TO DATE</span>}</div>
    <p className="muted">Cumulative season statistics through each completed scoring period. Lower index scores rank higher.</p>
    {data.kasdinAvailable!==true?<p role="status">Kasdin Index history is not available yet.</p>:!snapshot?<p role="status">The first snapshot will appear after the opening scoring period is fully reconciled.</p>:<>
      <div style={{display:"flex",flexWrap:"wrap",alignItems:"flex-end",gap:12,marginTop:15}}>
        <label style={{display:"grid",gap:6}}><strong>Scoring period</strong>
          <select value={snapshot.week_start} onChange={e=>setSelected(e.target.value)}>
            {history.map(h=><option key={h.week_start} value={h.week_start}>{periodName(h.week_start)} · through {h.through_date}</option>)}
          </select>
        </label>
        <div className="toggle-row" style={{margin:0}}>
          <button className={display==="ranks"?"toggle active-toggle":"toggle"} aria-pressed={display==="ranks"} onClick={()=>setDisplay("ranks")}>Category ranks</button>
          <button className={display==="totals"?"toggle active-toggle":"toggle"} aria-pressed={display==="totals"} onClick={()=>setDisplay("totals")}>Season totals</button>
        </div>
      </div>
      {!snapshot.complete?<p role="alert">This stored snapshot is incomplete. Refresh or contact the commissioner.</p>:<>
        <p className="muted" style={{marginTop:12}}>Season totals through <strong>{snapshot.through_date}</strong> (Japan time). Ties share a rank; undefined categories remain pending.</p>
        <div className="table-wrap">
          <table className="scoring-table roto-table" aria-label="Kasdin Index season-to-date rankings">
            <thead><tr><th>Rank</th><th>Team</th><th>Index</th><th>Change</th>{cats.map(c=><th key={c}>{c}</th>)}</tr></thead>
            <tbody>{snapshot.teams.map(row=>{
              const prior=previous?.complete?previous.teams.find(t=>t.team_id===row.team_id):undefined;
              const move=kasdinMovement(row,prior);
              return <tr key={row.team_id}>
                <td>{row.rank??"—"}</td><td><strong>{nameMap.get(row.team_id)??"Unlisted team"}</strong></td>
                <td><strong>{row.index??"—"}</strong></td>
                <td><span style={{color:move!==null&&move>0?"#28633f":move!==null&&move<0?"#962b32":undefined}} aria-label={move===null?"No comparison":move>0?`Up ${move} ranks`:move<0?`Down ${-move} ranks`:"No change"}>{move===null?"—":move>0?`↑ ${move}`:move<0?`↓ ${-move}`:"0"}</span></td>
                {cats.map(c=><td key={c}>
                  {display==="ranks"?<strong style={row.category_ranks?.[c]===1?{color:"#28633f"}:undefined}>{row.category_ranks?.[c]??"—"}</strong>:<strong>{formatStatistic(c,row.category_statistics?.[c])}</strong>}
                </td>)}
              </tr>;
            })}</tbody>
          </table>
        </div>
        <p className="muted small-note">Change compares overall rank with the prior stored scoring period. A lower ERA and WHIP rank better; all other categories reward higher season totals.</p>
      </>}
    </>}
  </section>;
}
