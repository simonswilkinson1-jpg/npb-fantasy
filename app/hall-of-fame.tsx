"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Player = {
  bbref_id: string;
  display_name: string;
  first_mlb_year: number;
  last_mlb_year: number;
};
type HallEntry = {
  bbref_id: string;
  inducted_at: string;
  player: Player;
};

const PLAYER_COLUMNS = "bbref_id,display_name,first_mlb_year,last_mlb_year";
const PAGE_SIZE = 500;
const SEARCH_LIMIT = 30;

function normalize(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function career(player: Player) {
  return player.first_mlb_year === player.last_mlb_year
    ? String(player.first_mlb_year)
    : `${player.first_mlb_year}–${player.last_mlb_year}`;
}
function ProfileLink({ player }: { player: Player }) {
  const id = player.bbref_id;
  // The register supplies each player's Baseball-Reference ID. No external fetch is needed.
  if (!/^[a-z][a-z0-9_.']{3,30}$/.test(id)) return <span>Profile unavailable</span>;
  const href = `https://www.baseball-reference.com/players/${id[0]}/${encodeURIComponent(id).replace(/'/g, "%27")}.shtml`;
  return <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Baseball-Reference profile for ${player.display_name}`}>Baseball-Reference ↗</a>;
}

export default function HallOfFame({ client, leagueId, commissioner }: {
  client: SupabaseClient;
  leagueId: string;
  commissioner: boolean;
}) {
  const [entries, setEntries] = useState<HallEntry[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<{ query: string; players: Player[]; failed: boolean } | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const normalized = normalize(query);
  const inducted = useMemo(() => new Set(entries.map(entry => entry.bbref_id)), [entries]);

  useEffect(() => {
    let active = true;
    async function load() {
      setListLoading(true);
      setListError(false);
      try {
        const all: HallEntry[] = [];
        for (let offset = 0; ; offset += PAGE_SIZE) {
          const result = await client.from("csl_hall_of_fame")
            .select(`bbref_id,inducted_at,player:csl_mlb_player_directory!inner(${PLAYER_COLUMNS})`)
            .eq("league_id", leagueId).order("bbref_id").range(offset, offset + PAGE_SIZE - 1);
          if (!active) return;
          if (result.error) throw result.error;
          const batch = (result.data ?? []) as unknown as HallEntry[];
          all.push(...batch);
          if (batch.length < PAGE_SIZE) break;
        }
        if (active) setEntries(all.sort((a, b) => a.player.display_name.localeCompare(b.player.display_name) || a.bbref_id.localeCompare(b.bbref_id)));
      } catch {
        if (active) setListError(true);
      } finally {
        if (active) setListLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [client, leagueId, refresh]);

  useEffect(() => {
    if (normalized.length < 2) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        let request = client.from("csl_mlb_player_directory").select(PLAYER_COLUMNS);
        for (const token of normalized.split(" ")) request = request.ilike("search_name", `%${token}%`);
        const result = await request.order("display_name").order("bbref_id").limit(SEARCH_LIMIT).abortSignal(controller.signal);
        if (active) setSearch({ query: normalized, players: (result.data ?? []) as Player[], failed: Boolean(result.error) });
      } catch {
        if (active) setSearch({ query: normalized, players: [], failed: true });
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [client, normalized]);

  async function add(player: Player) {
    if (busy || listLoading || listError || inducted.has(player.bbref_id)) return;
    setBusy(player.bbref_id); setError(""); setNotice("");
    try {
      const { error: failure } = await client.from("csl_hall_of_fame").insert({ league_id: leagueId, bbref_id: player.bbref_id });
      if (failure?.code === "23505") {
        setNotice(`${player.display_name} is already in the Hall of Fame.`);
      } else if (failure) {
        throw failure;
      } else {
        setNotice(`${player.display_name} has been inducted.`);
      }
      setRefresh(value => value + 1);
    } catch {
      setError("Unable to add this player. Please try again.");
    } finally {
      setBusy("");
    }
  }
  async function remove(player: Player) {
    if (!commissioner || busy || listLoading || listError || !window.confirm(`Remove ${player.display_name} from the CSL Hall of Fame?`)) return;
    setBusy(player.bbref_id); setError(""); setNotice("");
    try {
      const result = await client.from("csl_hall_of_fame").delete()
        .eq("league_id", leagueId).eq("bbref_id", player.bbref_id).select("bbref_id");
      if (result.error || !result.data?.length) throw new Error("Removal not confirmed");
      setNotice(`${player.display_name} has been removed.`);
      setRefresh(value => value + 1);
    } catch {
      setError("Unable to remove this member. Please refresh the list and try again.");
    } finally {
      setBusy("");
    }
  }
  const currentSearch = search?.query === normalized ? search : null;
  return <>
    <div className="page-title">
      <h1>CSL Hall of Fame</h1>
      <p className="subhead">Major League Baseball players honored by the Clark Street League.</p>
    </div>
    <section className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-top">
        <h2 style={{ marginBottom: 0 }}>Hall of Fame members</h2>
        <button className="subtle-button" type="button" disabled={listLoading || !!busy} onClick={() => setRefresh(value => value + 1)}>Refresh</button>
      </div>
      {listError ? <p role="alert" style={{ marginTop: 16 }}>Unable to load Hall of Fame members. Please refresh.</p>
        : listLoading && entries.length === 0 ? <p role="status" style={{ marginTop: 16 }}>Loading members…</p>
        : entries.length === 0 ? <p className="empty-state">No players have been inducted yet.</p>
        : <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Player</th><th scope="col">MLB career</th><th scope="col">Career statistics</th>{commissioner && <th scope="col">Manage</th>}</tr></thead>
            <tbody>{entries.map(({ player }) => <tr key={player.bbref_id}>
              <td><strong>{player.display_name}</strong></td>
              <td>{career(player)}</td>
              <td><ProfileLink player={player} /></td>
              {commissioner && <td><button className="subtle-button" type="button" disabled={!!busy || listLoading} onClick={() => void remove(player)}>{busy === player.bbref_id ? "Please wait…" : "Remove"}</button></td>}
            </tr>)}</tbody>
          </table>
          <p className="small-note muted">{entries.length} {entries.length === 1 ? "member" : "members"}</p>
        </div>}
    </section>
    <section className="panel">
      <h2>Add a player</h2>
      <div style={{ marginBottom: 18 }}>
        <h3>How to induct a player</h3>
        <ol style={{ paddingLeft: 22, lineHeight: 1.7, marginBottom: 8 }}>
          <li>Search for a Major League Baseball player by name.</li>
          <li>Check the career years or open the Baseball-Reference profile to confirm you have the right player.</li>
          <li>Select <strong>Add player</strong>. The player and their profile link will appear in the Hall of Fame for all league owners.</li>
        </ol>
        <p className="small-note muted">Already inducted players cannot be added twice. Contact the commissioner if an entry needs to be corrected.</p>
      </div>
      <label htmlFor="csl-hof-search">Search MLB player names</label>
      <div className="search-row" style={{ marginTop: 6 }}>
        <input id="csl-hof-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="e.g. Billy Hamilton" maxLength={100} autoComplete="off" style={{ width: "min(100%, 480px)" }} />
      </div>
      {notice && <p role="status" style={{ marginTop: 12 }}>{notice}</p>}
      {error && <p role="alert" style={{ marginTop: 12 }}>{error}</p>}
      {normalized.length < 2 ? <p className="small-note muted">Enter at least two characters to search.</p>
        : !currentSearch ? <p role="status" style={{ marginTop: 16 }}>Searching…</p>
        : currentSearch.failed ? <p role="alert" style={{ marginTop: 16 }}>Player search unavailable. Refresh the page and try again.</p>
        : currentSearch.players.length === 0 ? <p style={{ marginTop: 16 }}>No matching players. Try a last name.</p>
        : <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Player</th><th scope="col">MLB career</th><th scope="col">Career statistics</th><th scope="col">Action</th></tr></thead>
            <tbody>{currentSearch.players.map(player => <tr key={player.bbref_id}>
              <td><strong>{player.display_name}</strong></td>
              <td>{career(player)}</td>
              <td><ProfileLink player={player} /></td>
              <td>{inducted.has(player.bbref_id) ? <span>Inducted</span> : <button type="button" className="primary" disabled={!!busy || listLoading || listError} onClick={() => void add(player)}>{busy === player.bbref_id ? "Adding…" : "Add player"}</button>}</td>
            </tr>)}</tbody>
          </table>
          {currentSearch.players.length === SEARCH_LIMIT && <p className="small-note muted">Showing the first 30 matches. Refine your search to see others.</p>}
        </div>}
      <p className="small-note muted">MLB player directory: <a href="https://github.com/chadwickbureau/register" target="_blank" rel="noopener noreferrer">Chadwick Baseball Bureau Persons Register</a> · <a href="https://opendatacommons.org/licenses/by/1-0/" target="_blank" rel="noopener noreferrer">ODC-BY 1.0</a>. Career years help distinguish players with the same name.</p>
    </section>
  </>;
}
