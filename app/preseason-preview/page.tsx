"use client";

import { useState } from "react";
import { createClient } from "@supabase/supabase-js";
import AuthGate from "../auth-gate";
import LiveScoring from "../live-scoring";
import ScoringViews from "../scoring-views";
import type { Format } from "../scoring-model";

const seasons = { leagueId: "c5100000-0000-4000-8000-000000002026", season: 2026 };
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const client = url && key ? createClient(url, key) : null;
const views = ["Live Scoring", "Standings", "Matchups"] as const;
type View = typeof views[number];

export default function PreseasonPreviewPage() {
  return <AuthGate>{id => <Preview key={id || "guest"} signedIn={Boolean(id)} />}</AuthGate>;
}

function Preview({ signedIn }: { signedIn: boolean }) {
  const [view, setView] = useState<View>("Live Scoring");
  const [format, setFormat] = useState<Format>("Head-to-Head");
  const [date, setDate] = useState("2026-12-13");

  return <main style={{ maxWidth: 1500, margin: "0 auto", padding: "clamp(16px, 4vw, 48px)" }}>
    <header className="panel" style={{ marginBottom: 24, borderLeft: "5px solid #ae873a" }}>
      <div className="panel-top" style={{ alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <span className="eyebrow">CLARK STREET LEAGUE JAPAN</span>
          <h1 style={{ margin: "8px 0" }}>Preseason preview</h1>
        </div>
        <a href="/" className="toggle">Return to 2027 league</a>
      </div>
      <p>12 simulated teams · November 30–December 13, 2026 · Synthetic statistics, read-only.</p>
      <p className="muted" style={{ marginBottom: 0 }}>This is a separate test league. Player names are real, but game results and roster assignments are simulated. Nothing here changes the 2027 league.</p>
    </header>
    {!signedIn ? <section className="panel"><h2>Sign in to preview the simulation</h2><p>Available to signed-in Clark Street League Japan members.</p></section> : <>
      <nav className="toggle-row" aria-label="Preseason pages">
        {views.map(tab => <button key={tab} type="button" className={view===tab?"toggle active-toggle":"toggle"} aria-pressed={view===tab} onClick={()=>setView(tab)}>{tab}</button>)}
      </nav>
      {view === "Live Scoring" ? <>
        <section className="panel" style={{ marginBottom: 20 }}>
          <label>Scoring snapshot (Japan time) {" "}
            <select value={date} onChange={e=>setDate(e.target.value)}>
              <option value="2026-12-06">Week 1 · December 6</option>
              <option value="2026-12-13">Week 2 · December 13</option>
            </select>
          </label>
          <p className="muted" style={{marginBottom:0}}>View the last game's daily player statistics and completed weekly totals.</p>
        </section>
        <LiveScoring key={date} client={client} {...seasons} guest={false} previewDate={date}/>
      </> : <ScoringViews client={client} {...seasons} guest={false} preseason view={view} format={format} onFormatChange={setFormat}/>}
    </>}
  </main>;
}
