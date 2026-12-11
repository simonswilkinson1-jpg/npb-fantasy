 "use client";

import { useMemo, useState, useEffect } from "react";
import AuthGate from "./auth-gate";
import { createClient } from "@supabase/supabase-js";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const db = url && key ? createClient(url,key) : null;
type League = { id:string; name:string; commissioner_id:string; owner_limit:number; auction_budget:number };
type Member = { user_id:string; team_name:string; role:string; auction_budget_remaining:number };

type Tab = "Overview" | "My Team" | "League" | "Auction Room" | "Players" | "Matchups" | "Standings" | "Settings";
type Player = { name: string; team: string; position: string; league: string; status: string };

const tabs: Tab[] = ["Overview", "My Team", "League", "Auction Room", "Players", "Matchups", "Standings", "Settings"];
const demoPlayers: Player[] = [
  { name: "Player data not connected", team: "NPB", position: "—", league: "—", status: "Awaiting import" }
];


export default function Home() { return <AuthGate><Dashboard /></AuthGate>; }

function Dashboard() {
  const [league,setLeague] = useState<League|null>(null);
  const [members,setMembers] = useState<Member[]>([]);
  const [userId,setUserId] = useState("");
  const [leagueName,setLeagueName] = useState("Clark Street League Japan");
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  async function loadLeague() {
    if (!db) throw new Error("Supabase configuration missing");
    const {data:auth,error:authError}=await db.auth.getUser();
    if(authError || !auth.user) throw new Error(authError?.message || "Sign in required");
    setUserId(auth.user.id);
    const {data,error}=await db.from("leagues").select("id,name,commissioner_id,owner_limit,auction_budget").order("created_at").limit(1);
    if(error) throw error;
    const current=data?.[0] as League|undefined;
    setLeague(current || null);
    if(current){const result=await db.from("league_members").select("user_id,team_name,role,auction_budget_remaining").eq("league_id",current.id).order("joined_at"); if(result.error) throw result.error; setMembers(result.data || []);}
  }
  useEffect(()=>{loadLeague().catch(e=>setError(e.message)).finally(()=>setLoading(false));},[]);
  async function createLeague(){
    if(!db || saving || !userId || league) return;
    setSaving(true);setError("");
    try {const {error}=await db.from("leagues").insert({name:leagueName.trim(),commissioner_id:userId,owner_limit:12,draft_type:"auction",auction_budget:260,competition_formats:["head_to_head","rotisserie"],scoring_type:"categories"});if(error)throw error;await loadLeague();}catch(e){setError(e instanceof Error?e.message: (e as {message?:string})?.message || "Unable to create league");}finally{setSaving(false);}
  }
  const owners=members.map(m=>m.team_name);
  const currentName=league?.name || "Clark Street League Japan";
  const myMember=members.find(m=>m.user_id===userId);
  const [tab, setTab] = useState<Tab>("Overview");
  const [format, setFormat] = useState<"Head-to-Head" | "Rotisserie">("Head-to-Head");
  const [playerQuery, setPlayerQuery] = useState("");
  const [bid, setBid] = useState(1);
  const [budget, setBudget] = useState(260);
  const [highBid, setHighBid] = useState(0);
  const [nominated, setNominated] = useState("Nominate a player");
  const [notice, setNotice] = useState("Auction room is in setup mode. Connect the league backend to invite owners and run a live auction.");

  const filteredPlayers = useMemo(() => demoPlayers.filter(p => `${p.name} ${p.team} ${p.position}`.toLowerCase().includes(playerQuery.toLowerCase())), [playerQuery]);

  function placeBid() {
    if (bid <= highBid) { setNotice("Your bid must be higher than the current high bid."); return; }
    if (bid > budget) { setNotice("Your bid exceeds your remaining budget."); return; }
    setHighBid(bid);
    setNotice(`Demo bid of $${bid} entered. This is local preview state, not a live league bid.`);
  }

  if(loading) return <main style={{padding:32}}>Loading league…</main>;
  if(!league) return <main style={{minHeight:"80vh",display:"grid",placeItems:"center",padding:24}}><section className="panel" style={{maxWidth:520,width:"100%"}}><h1>Create your league</h1><p>12 owners · $260 auction · Head-to-Head + Rotisserie · Categories</p><form onSubmit={e=>{e.preventDefault();void createLeague();}}><label>League name<input style={{display:"block",width:"100%",margin:"12px 0"}} value={leagueName} onChange={e=>setLeagueName(e.target.value)} required minLength={3} maxLength={60}/></label><button className="primary" disabled={saving || !userId}>{saving?"Creating…":"Create League"}</button></form><p role="status">{error}</p><button className="subtle-button" onClick={()=>window.location.reload()}>Refresh league</button></section></main>;
  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">NPB</div><div><strong>NPB FANTASY</strong><span>THE PACIFIC LEAGUE</span></div></div>
        <div className="league-switch"><span className="eyebrow">YOUR LEAGUE</span><strong>{currentName}</strong><small>12-team · Auction</small></div>
        <nav aria-label="Main navigation">
          {tabs.map((item, i) => <button key={item} className={`nav-item ${tab === item ? "active" : ""}`} onClick={() => setTab(item)}><span className="nav-icon">{["◫","♙","◎","＄","⌕","⇄","▤","⚙"][i]}</span>{item}{item === "Auction Room" && <i className="live-dot" />}</button>)}
        </nav>
        <div className="sidebar-bottom"><div className="avatar">YW</div><div><strong>{myMember?.team_name || "Your Team"}</strong><small>{myMember?.role || "Owner"}</small></div><span className="more">···</span></div>
      </aside>

      <section className="main-area">
        <header className="topbar"><div className="crumb">LEAGUE <span>/</span> {tab.toUpperCase()}</div><div className="top-actions"><span className="season-pill">2027 SEASON</span><button className="icon-button" aria-label="Notifications">♧</button><span className="season-pill">AUCTION & SCORING PREVIEW</span></div></header>
        <div className="content">{error && <p role="alert">{error}</p>}
          {tab === "Overview" && <>
            <div className="welcome-row"><div><div className="eyebrow accent">YOUR FRONT OFFICE</div><h1>Build a dynasty.</h1><p className="subhead">Your NPB fantasy season starts here. Make every move count.</p></div><button className="primary" onClick={() => setTab("Auction Room")}>Open auction room <span>↗</span></button></div>
            <div className="stat-grid">
              <Stat label="LEAGUE OWNERS" value="12 slots" note="Demo league · not registered owners" />
              <Stat label="DRAFT FORMAT" value="Auction" note="Open bidding · $260 budget" />
              <Stat label="SCORING" value="Categories" note="Traditional 5×5 framework" />
              <Stat label="ROSTER SIZE" value="22" note="17 starters · 5 bench" />
            </div>
            <div className="section-heading"><div><div className="eyebrow">LEAGUE CONTROL CENTER</div><h2>Season overview</h2></div><span className="muted">SETUP PHASE</span></div>
            <div className="feature-grid">
              <div className="panel auction-card"><div className="panel-top"><span className="eyebrow">NEXT UP</span><span className="status-chip">NOT SCHEDULED</span></div><div className="big-symbol">＄</div><h3>The auction room</h3><p>Set your budget strategy, nominate players, and compete for the best NPB talent.</p><button className="text-link" onClick={() => setTab("Auction Room")}>Enter draft room →</button><div className="auction-footer"><span>12 managers</span><span>$260 per team</span><span>Nomination format</span></div></div>
              <div className="panel"><div className="panel-top"><span className="eyebrow">LEAGUE MEMBERS</span><button className="subtle-button" onClick={() => setTab("League")}>View league →</button></div><div className="owner-list">{owners.slice(0,6).map((o,i)=><div className="owner" key={o}><div className={`owner-avatar tone-${i}`}>{o.split(" ").map(x=>x[0]).join("").slice(0,2)}</div><span>{o}</span><small>{members[i]?.user_id===userId?"YOU":"OWNER "+String(i+1).padStart(2,"0")}</small></div>)}</div><div className="list-foot">{Math.min(6,members.length)} of {members.length} registered teams shown</div></div>
            </div>
            <div className="section-heading compact"><div><div className="eyebrow">LEAGUE SETTINGS</div><h2>One league. Two ways to compete.</h2></div></div>
            <div className="format-grid"><button className={`format-card ${format==="Head-to-Head"?"selected":""}`} onClick={()=>setFormat("Head-to-Head")}><span className="format-number">01</span><strong>Head-to-Head</strong><p>Weekly category matchups. Win categories against one opponent each scoring period.</p><span className="format-link">Preview format ↗</span></button><button className={`format-card ${format==="Rotisserie"?"selected":""}`} onClick={()=>setFormat("Rotisserie")}><span className="format-number">02</span><strong>Rotisserie</strong><p>Season-long standings. Accumulate category performance against the full league.</p><span className="format-link">Preview format ↗</span></button></div>
            <div className="callout"><span className="callout-icon">i</span><div><strong>Both formats are enabled</strong><p>League administrators can configure separate Head-to-Head and Rotisserie competitions using the same player pool and category definitions.</p></div></div>
          </>}

          {tab === "Auction Room" && <><div className="page-title"><div className="eyebrow accent">DRAFT CENTER</div><h1>The auction room</h1><p className="subhead">12 owners · $260 opening budget · Open bidding</p></div><div className="auction-layout"><div className="panel nomination-panel"><div className="panel-top"><span className="eyebrow">ON THE BLOCK</span><span className="status-chip">PREVIEW MODE</span></div><div className="player-placeholder">NPB</div><h2>{nominated}</h2><p className="muted">Player profiles and verified statistics will appear here after the NPB player database is connected.</p><div className="bid-display"><span>CURRENT HIGH BID</span><strong>${highBid}</strong></div><div className="bid-controls"><label htmlFor="bid">Your bid ($)</label><div className="bid-row"><input id="bid" type="number" min="1" max={budget} value={bid} onChange={e=>setBid(Number(e.target.value))}/><button className="primary" onClick={placeBid}>Place bid</button></div></div><p className="notice">{notice}</p></div><div className="panel budget-panel"><div className="panel-top"><span className="eyebrow">YOUR AUCTION BUDGET</span><span className="muted">TEAM 12</span></div><div className="budget-number">${budget-highBid}<small> remaining</small></div><div className="budget-bar"><span style={{width:`${Math.max(0,Math.min(100,((budget-highBid)/budget)*100))}%`}} /></div><div className="budget-meta"><span>Spent <b>${highBid}</b></span><span>Starting <b>${budget}</b></span></div><div className="divider" /><h3>All 12 managers</h3>{owners.map((o,i)=><div className="budget-owner" key={o}><span className="mini-avatar">{o.split(" ").map(x=>x[0]).join("").slice(0,2)}</span><span>{o}</span><b>{`$${members[i]?.auction_budget_remaining ?? 260}`}</b></div>)}</div></div><div className="panel auction-rules"><div><div className="eyebrow">DRAFT SETTINGS</div><h3>Standard auction rules</h3></div><div className="rules-grid"><Rule label="Team budget" value="$260"/><Rule label="Minimum bid" value="$1"/><Rule label="Bid increments" value="$1+"/><Rule label="Draft type" value="Open auction"/><Rule label="Roster limit" value="22 players"/><Rule label="Nomination" value="Rotating order"/></div></div></>}

          {tab === "Players" && <><div className="page-title"><div className="eyebrow accent">PLAYER POOL</div><h1>Find your next star.</h1><p className="subhead">Search the NPB player pool and compare eligible positions and categories.</p></div><div className="panel"><div className="search-row"><input value={playerQuery} onChange={e=>setPlayerQuery(e.target.value)} placeholder="Search players, teams, or positions…"/><span className="muted">PLAYER DIRECTORY</span></div><div className="table-wrap"><table><thead><tr><th>PLAYER</th><th>TEAM</th><th>POSITION</th><th>LEAGUE</th><th>STATUS</th></tr></thead><tbody>{filteredPlayers.map(p=><tr key={p.name}><td>{p.name}</td><td>{p.team}</td><td>{p.position}</td><td>{p.league}</td><td><span className="status-chip">{p.status}</span></td></tr>)}</tbody></table></div><div className="empty-state"><div className="empty-icon">⌕</div><strong>Player data connection required</strong><p>The directory is ready for the official NPB player and statistics feed. No player names or performance data have been fabricated for this preview.</p></div></div></>}

          {tab === "My Team" && <Placeholder title="Your roster" eyebrow="TEAM MANAGEMENT" description="Your 22-player roster, position eligibility, active lineup, bench, and remaining auction budget will live here." />}
          {tab === "League" && <><div className="page-title"><div className="eyebrow accent">LEAGUE OFFICE</div><h1>{currentName}</h1><p className="subhead">12 owner private league · Commissioner-managed</p></div><div className="panel"><div className="panel-top"><h3>League members</h3><span className="status-chip">12 OWNER SLOTS</span></div><div className="member-grid">{owners.map((o,i)=><div className="member" key={o}><div className={`owner-avatar tone-${i%6}`}>{o.split(" ").map(x=>x[0]).join("").slice(0,2)}</div><div><strong>{o}</strong><small>{members[i]?.role === "commissioner" ? "Commissioner" : "Owner"}</small></div></div>)}</div></div><div className="callout"><span className="callout-icon">i</span><div><strong>Invitation and account setup are the next backend milestone.</strong><p>These are registered league members. Invitations will be added next.</p></div></div></>}
          {tab === "Matchups" && <><div className="page-title"><div className="eyebrow accent">WEEKLY COMPETITION</div><h1>Matchups</h1><p className="subhead">Head-to-head category scoring.</p></div><div className="panel"><div className="panel-top"><h3>Schedule preview</h3><span className="status-chip">AWAITING SEASON DATA</span></div><p className="muted">Weekly pairings and category results will be generated after league setup and season dates are configured.</p></div></>}
          {tab === "Standings" && <><div className="page-title"><div className="eyebrow accent">LEAGUE TABLE</div><h1>Standings</h1><p className="subhead">Switch between weekly head-to-head results and season-long rotisserie totals.</p></div><div className="toggle-row"><button className={format==="Head-to-Head"?"toggle active-toggle":"toggle"} onClick={()=>setFormat("Head-to-Head")}>Head-to-Head</button><button className={format==="Rotisserie"?"toggle active-toggle":"toggle"} onClick={()=>setFormat("Rotisserie")}>Rotisserie</button></div><div className="panel"><div className="panel-top"><h3>{format} standings</h3><span className="status-chip">NOT STARTED</span></div><p className="muted">Standings will populate automatically from official NPB statistics once scoring is active.</p></div></>}
          {tab === "Settings" && <><div className="page-title"><div className="eyebrow accent">COMMISSIONER DESK</div><h1>League settings</h1><p className="subhead">Configure the rules that shape your season.</p></div><div className="settings-grid"><Setting label="League size" value="12 owners"/><Setting label="Draft format" value="Auction draft"/><Setting label="Auction budget" value="$260 per owner"/><Setting label="Scoring" value="Traditional categories"/><Setting label="Competition formats" value="Head-to-Head + Rotisserie"/><Setting label="Roster size" value="22 players"/></div><div className="panel"><h3>Default roster construction</h3><div className="roster-grid">{["C · 1","1B · 1","2B · 1","3B · 1","SS · 1","OF · 3","UTIL · 1","SP · 5","RP · 3","BENCH · 5"].map(x=><span key={x}>{x}</span>)}</div><p className="muted small-note">Roster and auction rules are initial defaults and will become commissioner-editable.</p></div></>}
        </div>
      </section>
    </main>
  );
}

function Stat({label,value,note}:{label:string;value:string;note:string}) { return <div className="stat-card"><span className="eyebrow">{label}</span><strong>{value}</strong><small>{note}</small></div>; }
function Rule({label,value}:{label:string;value:string}) { return <div className="rule"><span>{label}</span><strong>{value}</strong></div>; }
function Setting({label,value}:{label:string;value:string}) { return <div className="setting"><span>{label}</span><strong>{value}</strong></div>; }
function Placeholder({title,eyebrow,description}:{title:string;eyebrow:string;description:string}) { return <><div className="page-title"><div className="eyebrow accent">{eyebrow}</div><h1>{title}</h1><p className="subhead">{description}</p></div><div className="panel empty-state"><div className="empty-icon">✳</div><strong>Roster tools are being built</strong><p>This section is part of the application foundation. League accounts, persistent rosters, and live statistics will be connected in the next development phase.</p></div></>; }
