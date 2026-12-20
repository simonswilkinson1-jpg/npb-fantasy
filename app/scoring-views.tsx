"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  categories, dateInTimezone, defaultPeriod, formatStatistic, headToHeadStandings,
  innings, matchupStatus, kasdinMovement,
} from "./scoring-model";
import type { Format, KasdinDisplayRow, Matchup, Period, ScoringData } from "./scoring-model";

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

type KasdinSort = { column: string; ascending: boolean };

function sortKasdinRows(
  rows: readonly KasdinDisplayRow[],
  names: ReadonlyMap<string,string>,
  previous: ReadonlyMap<string,KasdinDisplayRow>,
  sort: KasdinSort,
): KasdinDisplayRow[] {
  function value(row: KasdinDisplayRow): number | string | null {
    switch (sort.column) {
      case "Rank": return row.rank;
      case "Team": return names.get(row.team_id) ?? "Unlisted team";
      case "Index": return row.index;
      case "Change": return kasdinMovement(row,previous.get(row.team_id));
      default: return row.category_statistics?.[sort.column] ?? null;
    }
  }
  const byName = (a: KasdinDisplayRow,b: KasdinDisplayRow) =>
    (names.get(a.team_id) ?? "Unlisted team").localeCompare(names.get(b.team_id) ?? "Unlisted team",undefined,{numeric:true}) || a.team_id.localeCompare(b.team_id);
  return [...rows].sort((a,b)=>{
    const x=value(a),y=value(b);
    // Pending or missing values always appear last, in either direction.
    if(x===null && y!==null)return 1;
    if(x!==null && y===null)return -1;
    const cmp=typeof x==="number"&&typeof y==="number"?x-y:
      typeof x==="string"&&typeof y==="string"?x.localeCompare(y,undefined,{numeric:true}):0;
    return (sort.ascending?cmp:-cmp) || (a.rank??999)-(b.rank??999) || byName(a,b);
  });
}

function KasdinIndex({data}:{data:ScoringData}) {
  const [selected,setSelected]=useState("");
  const [sort,setSort]=useState<KasdinSort>({column:"Rank",ascending:true});
  const history=data.kasdin??[];
  const snapshot=history.find(h=>h.week_start===selected)??history.at(-1);
  const previous=snapshot?history[history.findIndex(h=>h.week_start===snapshot.week_start)-1]:undefined;
  const nameMap=new Map(data.teams.map(t=>[t.id,t.team_name]));
  const cats=["OBP","HR","R","RBI","SB","IP","K","ERA","WHIP","SVH"];
  const previousRows=new Map((previous?.complete?previous.teams:[]).map(row=>[row.team_id,row]));
  const sortedTeams=sortKasdinRows(snapshot?.teams??[],nameMap,previousRows,sort);
  function selectSort(column:string) {
    setSort(old=>({column,ascending:old.column===column?!old.ascending:
      ["Rank","Team","Index","ERA","WHIP"].includes(column)}));
  }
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
      </div>
      {!snapshot.complete?<p role="alert">This stored snapshot is incomplete. Refresh or contact the commissioner.</p>:<>
        <p className="muted" style={{marginTop:12}}>Season totals through <strong>{snapshot.through_date}</strong> (Japan time). Category rank is shown in parentheses. Click any column heading to sort. Ties share a rank; undefined categories remain pending.</p>
        <div className="table-wrap">
          <table className="scoring-table roto-table" aria-label="Kasdin Index season-to-date rankings">
            <thead><tr>{["Rank","Team","Index","Change",...cats].map(column=>
              <th key={column} scope="col" aria-sort={sort.column===column?(sort.ascending?"ascending":"descending"):undefined}>
                <button type="button" onClick={()=>selectSort(column)} title={`Sort by ${column}`}
                  style={{background:"transparent",border:0,padding:0,color:"inherit",font:"inherit",cursor:"pointer",whiteSpace:"nowrap"}}>
                  {column} <span aria-hidden="true" style={{color:sort.column===column?"#962b32":"var(--muted)"}}>{sort.column===column?(sort.ascending?"↑":"↓"):"↕"}</span>
                </button>
              </th>)}</tr></thead>
            <tbody>{sortedTeams.map(row=>{
              const move=kasdinMovement(row,previousRows.get(row.team_id));
              return <tr key={row.team_id}>
                <td>{row.rank??"—"}</td><td><strong>{nameMap.get(row.team_id)??"Unlisted team"}</strong></td>
                <td><strong>{row.index??"—"}</strong></td>
                <td><span style={{color:move!==null&&move>0?"#28633f":move!==null&&move<0?"#962b32":undefined}} aria-label={move===null?"No comparison":move>0?`Up ${move} ranks`:move<0?`Down ${-move} ranks`:"No change"}>{move===null?"—":move>0?`↑ ${move}`:move<0?`↓ ${-move}`:"0"}</span></td>
                {cats.map(c=><td key={c}>
                  <strong>{formatStatistic(c,row.category_statistics?.[c])}</strong>{" "}
                  <span style={{color:row.category_ranks?.[c]===1?"#28633f":"var(--muted)",fontWeight:row.category_ranks?.[c]===1?700:400}}
                    aria-label={row.category_ranks?.[c]==null?"Rank pending":`Rank ${row.category_ranks[c]}`}>({row.category_ranks?.[c]??"—"})</span>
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
