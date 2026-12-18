"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Player = { player_id: string; name: string; positions: string[] };
type RosterPlayer = Player & { ownership_id: number; team_id: string };
type Team = { id: string; name: string };
type Trade = { id: number; proposer_team_id: string; recipient_team_id: string; status: string; created_at: string; resolved_at: string | null; offered: Player[]; requested: Player[] };
type State = { auctionStatus: string; tradesOpen: boolean; teamId: string; rosterCapacity: number; teams: Team[]; rosters: RosterPlayer[]; offers: Trade[] };
type Props = { client: SupabaseClient; leagueId: string; season: number };
type Action = { action: "propose"; recipient_team_id: string; offered_ownership_ids: number[]; requested_ownership_ids: number[] } | { action: "accept" | "decline" | "withdraw"; trade_id: number };
const labels: Record<string,string> = { pending: "Pending", accepted: "Accepted", declined: "Declined", withdrawn: "Withdrawn", stale: "Outdated" };
const dates = (date: string) => new Date(date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

async function call(client: SupabaseClient, leagueId: string, season: number, action?: Action, signal?: AbortSignal) {
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) throw new Error("Sign in again to use trades.");
  const q = new URLSearchParams({ league_id: leagueId, season: String(season) });
  const result = await fetch(`/api/trades?${q}`, {
    method: action ? "POST" : "GET", cache: "no-store", signal,
    headers: { Authorization: `Bearer ${data.session.access_token}`, ...(action ? { "Content-Type": "application/json" } : {}) },
    body: action ? JSON.stringify({ league_id: leagueId, season, ...action }) : undefined
  });
  const body = await result.json().catch(() => ({ error: "Trade service returned an unexpected response." }));
  if (!result.ok) throw new Error(typeof body.error === "string" ? body.error : "Trade service unavailable.");
  return body;
}

function Picker({ title, roster, chosen, setChosen, disabled }: {
  title: string; roster: RosterPlayer[]; chosen: number[]; setChosen: (ids: number[]) => void; disabled: boolean
}) {
  return <fieldset disabled={disabled} style={{ border: "1px solid var(--line)", borderRadius: 6, minWidth: 0, padding: 14, margin: 0 }}>
    <legend style={{ fontWeight: 600, padding: "0 6px" }}>{title}</legend>
    <small className="muted">{chosen.length} selected · {roster.length} on roster</small>
    {!roster.length ? <p className="muted">No players on this roster.</p> :
      <div style={{ display: "grid", gap: 9, marginTop: 12, maxHeight: 300, overflowY: "auto" }}>
        {roster.map(p => <label key={p.ownership_id} style={{ display: "flex", alignItems: "center", gap: 10, cursor: disabled ? "default" : "pointer" }}>
          <input type="checkbox" style={{ width: 17, height: 17, flexShrink: 0 }} checked={chosen.includes(p.ownership_id)}
            onChange={e => setChosen(e.target.checked ? [...chosen, p.ownership_id] : chosen.filter(i => i !== p.ownership_id))} />
          <span style={{ minWidth: 0 }}><strong>{p.name}</strong> <small className="muted">{p.positions.join(" / ") || "Eligibility pending"}</small></span>
        </label>)}
      </div>}
  </fieldset>;
}

function PlayerList({ title, players }: { title: string; players: Player[] }) {
  return <div><strong>{title}</strong><ul style={{ margin: "8px 0", paddingLeft: 20 }}>
    {players.map(p => <li key={p.player_id}>{p.name} <small className="muted">{p.positions.join(" / ")}</small></li>)}
  </ul></div>;
}

export default function Trades({ client, leagueId, season }: Props) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [offered, setOffered] = useState<number[]>([]);
  const [requested, setRequested] = useState<number[]>([]);
  const mounted = useRef(true), working = useRef(false), serial = useRef(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const seq = ++serial.current;
    const data = await call(client, leagueId, season, undefined, signal);
    if (!Array.isArray(data.teams) || !Array.isArray(data.rosters) || !Array.isArray(data.offers)) throw new Error("Trade information is unavailable.");
    if (mounted.current && !signal?.aborted && seq === serial.current) { setState(data); setError(""); }
  }, [client, leagueId, season]);
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try { if (!working.current) await refresh(controller.signal); }
      catch (e) { if (!controller.signal.aborted && !working.current) setError(e instanceof Error ? e.message : "Unable to load trades."); }
      finally { if (!controller.signal.aborted) timer = setTimeout(poll, 15000); }
    }
    void poll();
    return () => { mounted.current = false; controller.abort(); clearTimeout(timer); };
  }, [refresh]);
  async function reload() { try { await refresh(); } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : "Unable to refresh trades."); } }
  const myRoster = useMemo(() => state?.rosters.filter(p => p.team_id === state.teamId) ?? [], [state]);
  const targetRoster = useMemo(() => state?.rosters.filter(p => p.team_id === recipient) ?? [], [state, recipient]);
  const target = state?.teams.find(t => t.id === recipient && t.id !== state.teamId);
  const mySelected = myRoster.filter(p => offered.includes(p.ownership_id));
  const theirSelected = targetRoster.filter(p => requested.includes(p.ownership_id));
  const selectionsValid = mySelected.length === offered.length && theirSelected.length === requested.length;
  const myAfter = myRoster.length - mySelected.length + theirSelected.length;
  const theirAfter = targetRoster.length - theirSelected.length + mySelected.length;
  const fitsCount = !!state && myAfter <= state.rosterCapacity && theirAfter <= state.rosterCapacity;
  const canAct = !!state?.tradesOpen && !busy && !error;
  const pending = state?.offers.filter(t => t.status === "pending") ?? [];
  const incoming = pending.filter(t => t.recipient_team_id === state?.teamId);
  const outgoing = pending.filter(t => t.proposer_team_id === state?.teamId);
  const history = state?.offers.filter(t => t.status !== "pending") ?? [];
  const teamName = (id: string) => state?.teams.find(t => t.id === id)?.name ?? "League team";

  async function perform(action: Action) {
    if (working.current || !canAct) return;
    working.current = true; ++serial.current; setBusy(true); setError(""); setNotice("");
    try {
      const result = await call(client, leagueId, season, action);
      if (result.success !== true) throw new Error("Trade could not be confirmed. Refresh before retrying.");
      if (mounted.current) {
        setNotice({ propose: "Trade offer sent.", accept: "Trade accepted. Both rosters have been updated.", decline: "Trade declined.", withdraw: "Trade offer withdrawn." }[action.action]);
        if (action.action === "propose") { setOffered([]); setRequested([]); }
      }
      try { await refresh(); } catch { if (mounted.current) setError("Trade updated, but refresh failed. Refresh before making another move."); }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Trade could not be confirmed.";
      try { await refresh(); } catch {}
      if (mounted.current) setError(message);
    } finally { working.current = false; if (mounted.current) setBusy(false); }
  }
  function propose() {
    if (!target || !canAct || !offered.length || !requested.length || !selectionsValid || !fitsCount) return;
    if (!window.confirm(`Send trade offer to ${target.name}? You give ${mySelected.map(p => p.name).join("; ")} and receive ${theirSelected.map(p => p.name).join("; ")}.`)) return;
    void perform({ action: "propose", recipient_team_id: target.id, offered_ownership_ids: offered, requested_ownership_ids: requested });
  }
  function respond(t: Trade, action: "accept" | "decline" | "withdraw") {
    if (!canAct) return;
    const message = action === "accept" ? `Accept this trade? ${t.offered.length + t.requested.length} players will change teams immediately if both rosters remain valid.` :
      action === "decline" ? "Decline this trade offer?" : "Withdraw your trade offer?";
    if (window.confirm(message)) void perform({ action, trade_id: t.id });
  }
  function card(t: Trade) {
    const mine = t.proposer_team_id === state?.teamId;
    return <article key={t.id} style={{ border: "1px solid var(--line)", borderRadius: 6, padding: 14, marginTop: 12 }}>
      <div className="panel-top" style={{ flexWrap: "wrap", gap: 8 }}>
        <strong>{teamName(t.proposer_team_id)} ↔ {teamName(t.recipient_team_id)}</strong>
        <span className="status-chip">{labels[t.status] ?? t.status}</span>
      </div>
      <small className="muted">{dates(t.resolved_at ?? t.created_at)}</small>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,210px),1fr))", gap: 16, marginTop: 14 }}>
        <PlayerList title={`${teamName(t.proposer_team_id)} sends`} players={t.offered} />
        <PlayerList title={`${teamName(t.recipient_team_id)} sends`} players={t.requested} />
      </div>
      {t.status === "stale" && <small className="muted">Player ownership or team control has changed. This offer cannot be accepted.</small>}
      {t.status === "pending" && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {mine ? <button className="toggle" disabled={!canAct} onClick={() => respond(t, "withdraw")}>Withdraw</button> : <>
          <button className="primary" disabled={!canAct} onClick={() => respond(t, "accept")}>Accept trade</button>
          <button className="toggle" disabled={!canAct} onClick={() => respond(t, "decline")}>Decline</button>
        </>}
      </div>}
    </article>;
  }
  return <div style={{ display: "grid", gap: 16 }}>
    <div className="page-title"><h1>Player trades</h1><p className="subhead">Player-for-player exchanges · No auction budget charge</p></div>
    <section className="panel">
      <div className="panel-top"><h3>Trade center</h3><button className="toggle" disabled={busy} onClick={() => void reload()}>Refresh</button></div>
      {error && <p role="alert" style={{ color: "#982d32" }}>{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!state ? <p>{error ? "Unable to load trades." : "Loading trade center…"}</p> : <>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 24, margin: "18px 0" }}>
          <div><small className="muted">Trades</small><h3>{state.tradesOpen ? "Open" : "Awaiting auction completion"}</h3></div>
          <div><small className="muted">Incoming offers</small><h2>{incoming.length}</h2></div>
          <div><small className="muted">Outgoing offers</small><h2>{outgoing.length}</h2></div>
        </div>
        {!state.tradesOpen && <p>Trades will open after the auction is completed.</p>}
        {state.tradesOpen && !myRoster.length && <p className="muted">Acquire players before proposing a trade.</p>}
      </>}
    </section>
    {state && <>
      <section className="panel">
        <div className="panel-top"><h3>Propose a trade</h3></div>
        <label>Trade partner<select style={{ display: "block", width: "100%", maxWidth: 440, marginTop: 8 }}
          disabled={!state.tradesOpen || busy} value={recipient} onChange={e => { setRecipient(e.target.value); setOffered([]); setRequested([]); }}>
          <option value="">Select a team</option>
          {state.teams.filter(t => t.id !== state.teamId).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        {target && <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,260px),1fr))", gap: 12, marginTop: 16 }}>
            <Picker title="You give" roster={myRoster} chosen={offered} setChosen={setOffered} disabled={!canAct} />
            <Picker title={`You receive from ${target.name}`} roster={targetRoster} chosen={requested} setChosen={setRequested} disabled={!canAct} />
          </div>
          {!selectionsValid && <p role="alert">A selected player's ownership changed. <button className="toggle" onClick={() => { setOffered([]); setRequested([]); }}>Clear selections</button></p>}
          <p>After trade: your roster <strong>{myAfter}/{state.rosterCapacity}</strong> · {target.name} <strong>{theirAfter}/{state.rosterCapacity}</strong></p>
          {!fitsCount && <p role="alert" style={{ color: "#982d32" }}>This offer would exceed a roster limit.</p>}
          <p className="muted">Both teams must have valid rosters when the trade is accepted. Incoming players are unassigned until a lineup is saved; locked lineups are preserved.</p>
          <button className="primary" disabled={!canAct || !offered.length || !requested.length || !selectionsValid || !fitsCount}
            onClick={propose}>{busy ? "Processing…" : "Send trade offer"}</button>
        </>}
      </section>
      <section className="panel"><h3>Incoming offers</h3>{incoming.length ? incoming.map(card) : <p className="muted">No incoming offers.</p>}</section>
      <section className="panel"><h3>Outgoing offers</h3>{outgoing.length ? outgoing.map(card) : <p className="muted">No outgoing offers.</p>}</section>
      <section className="panel"><h3>Trade history</h3><p className="muted">Recent completed league trades and your resolved offers (up to 50 stored results, plus outdated pending offers).</p>
        {history.length ? history.map(card) : <p className="muted">No past trades.</p>}</section>
    </>}
  </div>;
}
