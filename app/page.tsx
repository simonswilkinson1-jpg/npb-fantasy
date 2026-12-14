 "use client";

import { useMemo, useState, useEffect } from "react";
import AuthGate from "./auth-gate";
import { createClient } from "@supabase/supabase-js";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const db = url && key ? createClient(url,key) : null;
type League = { id:string; name:string; commissioner_id:string; owner_limit:number; auction_budget:number };
type Member = { user_id:string; team_name:string; role:string; auction_budget_remaining:number };

type Tab = "Overview" | "My Team" | "League" | "Auction Room" | "Players" | "Draft Rankings" | "My Watchlist" | "Matchups" | "Standings" | "Past Champions" | "Settings";
const tabs: Tab[] = ["Overview", "My Team", "League", "Auction Room", "Players", "Draft Rankings", "My Watchlist", "Matchups", "Standings", "Past Champions", "Settings"];

export default function Home() { return <AuthGate>{id=><Dashboard key={id||"guest"} sessionId={id}/>}</AuthGate>; }

function Dashboard({sessionId}:{sessionId:string}) {
  const guest=!sessionId;
  const [league,setLeague] = useState<League|null>(null);
  const [members,setMembers] = useState<Member[]>([]);
  const [userId,setUserId] = useState("");
  const [leagueName,setLeagueName] = useState("Clark Street League Japan");
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  async function loadLeague() {
    if(guest)return;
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
  const owners=guest?Array.from({length:12},(_,i)=>`Demo Team ${i+1}`):members.map(m=>m.team_name);
  const currentName=league?.name || "Clark Street League Japan";
  const myMember=guest?undefined:members.find(m=>m.user_id===userId);
  const [photo,setPhoto]=useState("");
  const [welcome,setWelcome]=useState(false);
  useEffect(()=>{if(!myMember||!userId)return;try{setWelcome(!sessionStorage.getItem("pla-welcome-"+userId));}catch{setWelcome(true);}},[userId,myMember]);
  useEffect(()=>{if(!db||!myMember)return;let active=true;let objectUrl="";db.storage.from("league-private").download("league-photo.webp").then(({data,error})=>{if(active&&data&&!error){objectUrl=URL.createObjectURL(data);setPhoto(objectUrl);}});return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);setPhoto("");};},[userId,myMember]);
  function dismissWelcome(){setWelcome(false);try{sessionStorage.setItem("pla-welcome-"+userId,"1");}catch{}}
  const [tab, setTab] = useState<Tab>("Overview");
  const [format, setFormat] = useState<"Head-to-Head" | "Rotisserie">("Head-to-Head");
  const [bid, setBid] = useState(1);
  const [budget, setBudget] = useState(260);
  const [highBid, setHighBid] = useState(0);
  const [nominated, setNominated] = useState("Nominate a player");
  const [notice, setNotice] = useState("Auction room is in setup mode. Connect the league backend to invite owners and run a live auction.");


  function placeBid() {
    if (bid <= highBid) { setNotice("Your bid must be higher than the current high bid."); return; }
    if (bid > budget) { setNotice("Your bid exceeds your remaining budget."); return; }
    setHighBid(bid);
    setNotice(`Demo bid of $${bid} entered. This is local preview state, not a live league bid.`);
  }

  if(loading) return <main style={{padding:32}}>Loading league…</main>;
  if(!guest&&!league) return <main style={{minHeight:"80vh",display:"grid",placeItems:"center",padding:24}}><section className="panel" style={{maxWidth:520,width:"100%"}}><h1>Create your league</h1><p>12 owners · $260 auction · Head-to-Head + Rotisserie · Categories</p><form onSubmit={e=>{e.preventDefault();void createLeague();}}><label>League name<input style={{display:"block",width:"100%",margin:"12px 0"}} value={leagueName} onChange={e=>setLeagueName(e.target.value)} required minLength={3} maxLength={60}/></label><button className="primary" disabled={saving || !userId}>{saving?"Creating…":"Create League"}</button></form><p role="status">{error}</p><button className="subtle-button" onClick={()=>window.location.reload()}>Refresh league</button></section></main>;
  return (
    <main className="shell">
      {welcome && myMember && <div className="pla-overlay" onClick={dismissWelcome}><section className="pla-dialog" role="dialog" aria-modal="true" aria-label="League welcome" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==="Escape")dismissWelcome();}}><div className="pla-trophies" aria-hidden="true">🏆 🏆 🏆</div><h2>Presented by the PLA, CSL Champions 2016, 2017 and 2020</h2><button autoFocus className="primary" onClick={dismissWelcome}>Enter league</button></section></div>}

      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">⚔</div><div><strong>NPB FANTASY</strong><span>CLARK STREET LEAGUE JAPAN</span></div></div>
        <div className="league-switch"><span className="eyebrow">YOUR LEAGUE</span><strong>{currentName}</strong><small>12-team · Auction</small></div>
        <nav aria-label="Main navigation">
          {tabs.map((item, i) => guest&&["My Team","My Watchlist","Settings"].includes(item)?null:<button key={item} className={`nav-item ${tab === item ? "active" : ""}`} onClick={() => setTab(item)}><span className="nav-icon">{["◫","♙","◎","＄","⌕","★","☆","⇄","▤","🏆","⚙"][i]}</span>{item}{item === "Auction Room" && <i className="live-dot" />}</button>)}
        </nav>
        <div className="sidebar-bottom"><div className="avatar">YW</div><div><strong>{myMember?.team_name || (guest?"Guest":"Your Team")}</strong><small>{myMember?.role || (guest?"Read-only preview":"Owner")}</small></div><span className="more">···</span></div>
      </aside>

      <section className="main-area">
        <header className="topbar"><div className="crumb">LEAGUE <span>/</span> {tab.toUpperCase()}</div><div className="top-actions"><span className="season-pill">2027 SEASON</span><button className="icon-button" aria-label="Notifications">♧</button><span className="season-pill">AUCTION & SCORING PREVIEW</span></div></header>
        <div className="content">{error && <p role="alert">{error}</p>}
          {tab === "Past Champions" ? <ChampionsBanner /> : <LeagueBanners />}
          {pageThemes[tab] && <img className="page-art" src={pageThemes[tab]} alt={`${tab} artwork`} />}
          {tab === "Overview" && <>
            <div className="welcome-row"><div><div className="eyebrow accent">YOUR FRONT OFFICE</div><h1>Build a dynasty.</h1><p className="subhead">Your NPB fantasy season starts here. Make every move count.</p></div><button className="primary" onClick={() => setTab("Auction Room")}>Open auction room <span>↗</span></button></div>
            <div className="theme-strip"><div><span>PEARL HARBOR · PACIFIC AVIATION</span><strong>Clark Street League Japan</strong></div></div>
            <div className="stat-grid">
              <Stat label="LEAGUE OWNERS" value={guest?"12 slots":`${members.length}/12`} note={guest?"Demo league":"Registered league members"} />
              <Stat label="DRAFT FORMAT" value="Auction" note="Open bidding · $260 budget" />
              <Stat label="SCORING" value="Categories" note="Modified 5×5 · OBP, IP, SVH" />
              <Stat label="ROSTER SIZE" value="22" note="17 starters · 5 bench" />
            </div>
            <div className="section-heading"><div><div className="eyebrow">LEAGUE CONTROL CENTER</div><h2>Season overview</h2></div><span className="muted">SETUP PHASE</span></div>
            <div className="feature-grid">
              <div className="panel auction-card"><div className="panel-top"><span className="eyebrow">NEXT UP</span><span className="status-chip">NOT SCHEDULED</span></div><div className="big-symbol">＄</div><h3>The auction room</h3><p>Set your budget strategy, nominate players, and compete for the best NPB talent.</p><button className="text-link" onClick={() => setTab("Auction Room")}>Enter draft room →</button><div className="auction-footer"><span>12 managers</span><span>$260 per team</span><span>Nomination format</span></div></div>
              <div className="panel"><div className="panel-top"><span className="eyebrow">LEAGUE MEMBERS</span><button className="subtle-button" onClick={() => setTab("League")}>View league →</button></div><div className="owner-list">{owners.slice(0,6).map((o,i)=><div className="owner" key={o}><div className={`owner-avatar tone-${i}`}>{o.split(" ").map(x=>x[0]).join("").slice(0,2)}</div><span>{o}</span><small>{members[i]?.user_id===userId?"YOU":"OWNER "+String(i+1).padStart(2,"0")}</small></div>)}</div><div className="list-foot">{guest?"Illustrative teams only":`${Math.min(6,members.length)} of ${members.length} registered teams shown`}</div></div>
            </div>
            <div className="section-heading compact"><div><div className="eyebrow">LEAGUE SETTINGS</div><h2>One league. Two ways to compete.</h2></div></div>
            <div className="format-grid"><button className={`format-card ${format==="Head-to-Head"?"selected":""}`} onClick={()=>setFormat("Head-to-Head")}><span className="format-number">01</span><strong>Head-to-Head</strong><p>Weekly category matchups. Win categories against one opponent each scoring period.</p><span className="format-link">Preview format ↗</span></button><button className={`format-card ${format==="Rotisserie"?"selected":""}`} onClick={()=>setFormat("Rotisserie")}><span className="format-number">02</span><strong>Rotisserie</strong><p>Season-long standings. Accumulate category performance against the full league.</p><span className="format-link">Preview format ↗</span></button></div>
            <div className="callout"><span className="callout-icon">i</span><div><strong>Both formats are enabled</strong><p>League administrators can configure separate Head-to-Head and Rotisserie competitions using the same player pool and category definitions.</p></div></div>
            {photo && myMember && <div className="private-photo"><img src={photo} alt="League photograph" /></div>}
          </>}

          {tab === "Auction Room" && <><div className="page-title"><div className="eyebrow accent">DRAFT CENTER</div><h1>The auction room</h1><p className="subhead">12 owners · $260 opening budget · Open bidding</p></div><div className="auction-car-hero" role="img" aria-label="Red Porsche 928 GTS"><span>1990s · PORSCHE 928 GTS</span></div><img className="auction-jaws" src="/banners/jaws.webp" alt="Jaws parody artwork"/><div className="auction-layout"><div className="panel nomination-panel"><div className="panel-top"><span className="eyebrow">ON THE BLOCK</span><span className="status-chip">PREVIEW MODE</span></div><div className="player-placeholder">NPB</div><h2>{nominated}</h2><p className="muted">Player profiles and verified statistics will appear here after the NPB player database is connected.</p><div className="bid-display"><span>CURRENT HIGH BID</span><strong>${highBid}</strong></div><div className="bid-controls"><label htmlFor="bid">Your bid ($)</label><div className="bid-row"><input id="bid" type="number" min="1" max={budget} value={bid} onChange={e=>setBid(Number(e.target.value))}/><button className="primary" onClick={placeBid}>{guest?"Try demo bid":"Place bid"}</button></div></div><p className="notice">{notice}</p></div><div className="panel budget-panel"><div className="panel-top"><span className="eyebrow">YOUR AUCTION BUDGET</span><span className="muted">TEAM 12</span></div><div className="budget-number">${budget-highBid}<small> remaining</small></div><div className="budget-bar"><span style={{width:`${Math.max(0,Math.min(100,((budget-highBid)/budget)*100))}%`}} /></div><div className="budget-meta"><span>Spent <b>${highBid}</b></span><span>Starting <b>${budget}</b></span></div><div className="divider" /><h3>All 12 managers</h3>{owners.map((o,i)=><div className="budget-owner" key={o}><span className="mini-avatar">{o.split(" ").map(x=>x[0]).join("").slice(0,2)}</span><span>{o}</span><b>{`$${members[i]?.auction_budget_remaining ?? 260}`}</b></div>)}</div></div><div className="panel auction-rules"><div><div className="eyebrow">DRAFT SETTINGS</div><h3>Standard auction rules</h3></div><div className="rules-grid"><Rule label="Team budget" value="$260"/><Rule label="Minimum bid" value="$1"/><Rule label="Bid increments" value="$1+"/><Rule label="Draft type" value="Open auction"/><Rule label="Roster limit" value="22 players"/><Rule label="Nomination" value="Rotating order"/></div></div></>}

          {tab === "Players" && <PlayerDirectory />}
          {tab === "Draft Rankings" && <DraftRankings key="rankings" userId={userId} watchOnly={false} />}
          {tab === "My Watchlist" && <DraftRankings key="watchlist" userId={userId} watchOnly={true} />}

          {tab === "My Team" && <Placeholder title="Your roster" eyebrow="TEAM MANAGEMENT" description="Your 22-player roster, position eligibility, active lineup, bench, and remaining auction budget will live here." />}
          {tab === "League" && <><div className="page-title"><div className="eyebrow accent">LEAGUE OFFICE</div><h1>{currentName}</h1><p className="subhead">{guest?"Public preview · Illustrative teams":"12 owner private league · Commissioner-managed"}</p></div><div className="panel"><div className="panel-top"><h3>League members</h3><span className="status-chip">12 OWNER SLOTS</span></div><div className="member-grid">{owners.map((o,i)=><div className="member" key={o}><div className={`owner-avatar tone-${i%6}`}>{o.split(" ").map(x=>x[0]).join("").slice(0,2)}</div><div><strong>{o}</strong><small>{members[i]?.role === "commissioner" ? "Commissioner" : "Owner"}</small></div></div>)}</div></div><div className="callout"><span className="callout-icon">i</span><div><strong>Invitation and account setup are the next backend milestone.</strong><p>These are registered league members. Invitations will be added next.</p></div></div></>}
          {tab === "Matchups" && <><div className="page-title"><div className="eyebrow accent">WEEKLY COMPETITION</div><h1>Matchups</h1><p className="subhead">Head-to-head category scoring.</p></div><div className="panel"><div className="panel-top"><h3>Schedule preview</h3><span className="status-chip">AWAITING SEASON DATA</span></div><p className="muted">Weekly pairings and category results will be generated after league setup and season dates are configured.</p></div></>}
          {tab === "Standings" && <><div className="page-title"><div className="eyebrow accent">LEAGUE TABLE</div><h1>Standings</h1><p className="subhead">Switch between weekly head-to-head results and season-long rotisserie totals.</p></div><div className="toggle-row"><button className={format==="Head-to-Head"?"toggle active-toggle":"toggle"} onClick={()=>setFormat("Head-to-Head")}>Head-to-Head</button><button className={format==="Rotisserie"?"toggle active-toggle":"toggle"} onClick={()=>setFormat("Rotisserie")}>Rotisserie</button></div><div className="panel"><div className="panel-top"><h3>{format} standings</h3><span className="status-chip">NOT STARTED</span></div><p className="muted">Standings will populate automatically from official NPB statistics once scoring is active.</p></div></>}
          {tab === "Past Champions" && <PastChampions />}
          {tab === "Settings" && <><div className="page-title"><div className="eyebrow accent">COMMISSIONER DESK</div><h1>League settings</h1><p className="subhead">Configure the rules that shape your season.</p></div><div className="settings-grid"><Setting label="League size" value="12 owners"/><Setting label="Draft format" value="Auction draft"/><Setting label="Auction budget" value="$260 per owner"/><Setting label="Scoring" value="Modified 5×5: OBP, HR, R, RBI, SB / IP, K, ERA, WHIP, SVH"/><Setting label="Competition formats" value="Head-to-Head + Rotisserie"/><Setting label="Roster size" value="22 players"/></div><div className="panel"><h3>Default roster construction</h3><div className="roster-grid">{["C · 1","1B · 1","2B · 1","3B · 1","SS · 1","OF · 3","UTIL · 1","SP · 5","RP · 3","BENCH · 5"].map(x=><span key={x}>{x}</span>)}</div><p className="muted small-note">Roster and auction rules are initial defaults and will become commissioner-editable.</p></div></>}
        </div>
      </section>
    </main>
  );
}

function Stat({label,value,note}:{label:string;value:string;note:string}) { return <div className="stat-card"><span className="eyebrow">{label}</span><strong>{value}</strong><small>{note}</small></div>; }
function Rule({label,value}:{label:string;value:string}) { return <div className="rule"><span>{label}</span><strong>{value}</strong></div>; }
function Setting({label,value}:{label:string;value:string}) { return <div className="setting"><span>{label}</span><strong>{value}</strong></div>; }
function Placeholder({title,eyebrow,description}:{title:string;eyebrow:string;description:string}) { return <><div className="page-title"><div className="eyebrow accent">{eyebrow}</div><h1>{title}</h1><p className="subhead">{description}</p></div><div className="panel empty-state"><div className="empty-icon">✳</div><strong>Roster tools are being built</strong><p>This section is part of the application foundation. League accounts, persistent rosters, and live statistics will be connected in the next development phase.</p></div></>; }


type StatRow = {player_id:string; team:string; npb_players:{name:string}|{name:string}[]|null; [key:string]:unknown};
const centralTeams = new Set(["Chunichi Dragons","Hanshin Tigers","Hiroshima Toyo Carp","Tokyo Yakult Swallows","Yokohama DeNA Baystars","Yomiuri Giants"]);
const battingCols = [["position","POS"],["obp","OBP"],["hr","HR"],["runs","R"],["rbi","RBI"],["sb","SB"],["avg","AVG"],["ops","OPS"],["pa","PA"]];
const pitchingCols = [["outs_pitched","IP"],["strikeouts","K"],["era","ERA"],["whip","WHIP"],["svh","SVH"],["saves","SV"],["holds","HLD"],["wins","W"]];
function playerName(r:StatRow){return (Array.isArray(r.npb_players)?r.npb_players[0]?.name:r.npb_players?.name)||r.player_id;}
function PlayerDirectory(){
 const [eligible,setEligible]=useState<Record<string,string[]>>({});
 const [position,setPosition]=useState("");
 const [eligibilityStatus,setEligibilityStatus]=useState("Loading eligibility…");
 useEffect(()=>{let cancelled=false;async function loadEligibility(){if(!db)throw new Error("Supabase configuration missing");const map:Record<string,string[]>={};for(let offset=0;;offset+=500){const result=await db.from("npb_fantasy_position_eligibility").select("player_id,position").eq("fantasy_season",2027).order("player_id").order("position").range(offset,offset+499);if(result.error)throw result.error;const batch=result.data||[];for(const row of batch){const p=String(row.position);const id=String(row.player_id);if(!(map[id]||=[]).includes(p))map[id].push(p);}if(batch.length<500)break;}if(!cancelled){setEligible(map);setEligibilityStatus("");}}loadEligibility().catch(e=>{if(!cancelled)setEligibilityStatus(e?.message||"Eligibility unavailable");});return()=>{cancelled=true;};},[]);
 const [selected,setSelected]=useState<StatRow|null>(null);
 const [season,setSeason]=useState(2026);
 const [kind,setKind]=useState<"batting"|"pitching">("batting");
 const [rows,setRows]=useState<StatRow[]>([]);
 const [query,setQuery]=useState("");
 const [team,setTeam]=useState("");
 const [division,setDivision]=useState("");
 const [sort,setSort]=useState("obp");
 const [asc,setAsc]=useState(false);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [page,setPage]=useState(0);
 const [retry,setRetry]=useState(0);
 const cols=kind==="batting"?battingCols:pitchingCols;
 useEffect(()=>{let cancelled=false;setLoading(true);setError("");setRows([]);async function load(){if(!db)throw new Error("Supabase configuration missing");const all:StatRow[]=[];for(let offset=0;;offset+=500){const result=await db.from(kind==="batting"?"npb_batting_stats":"npb_pitching_stats").select("*,npb_players(name)").eq("season",season).order("player_id").order("team").range(offset,offset+499);if(result.error)throw result.error;const batch=(result.data||[]) as unknown as StatRow[];all.push(...batch);if(batch.length<500)break;}if(!cancelled)setRows(all);}load().catch(e=>{if(!cancelled)setError(e?.message||"Unable to load statistics");}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;};},[season,kind,retry]);
 const teams=Array.from(new Set(rows.map(r=>r.team))).sort();
 const filtered=useMemo(()=>rows.filter(r=>(!position||(eligible[r.player_id]||[]).includes(position))&&(!team||r.team===team)&&(!division||(centralTeams.has(r.team)?"Central":"Pacific")===division)&&`${playerName(r)} ${r.team} ${r.position||""}`.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>{const x=sort==="name"?playerName(a):a[sort];const y=sort==="name"?playerName(b):b[sort];if(x==null)return y==null?0:1;if(y==null)return -1;const c=typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y),undefined,{numeric:true});return asc?c:-c;}),[rows,team,division,query,sort,asc,position,eligible]);
 const pages=Math.max(1,Math.ceil(filtered.length/50));const current=Math.min(page,pages-1);
 function changeSort(k:string){setPage(0);if(sort===k)setAsc(!asc);else{setSort(k);setAsc(["name","team","position","era","whip"].includes(k));}}
 function display(r:StatRow,k:string){const v=r[k];if(v==null)return "—";if(k==="outs_pitched"){const n=Number(v);return `${Math.floor(n/3)}.${n%3}`;}if(["obp","avg","ops"].includes(k))return Number(v).toFixed(3);if(["era","whip"].includes(k))return Number(v).toFixed(2);return String(v);}
 if(selected)return <PlayerProfile key={selected.player_id} player={selected} positions={eligible[selected.player_id]||[]} eligibilityStatus={eligibilityStatus} onBack={()=>setSelected(null)}/>;
 return <><div className="page-title"><div className="eyebrow accent">PLAYER POOL</div><h1>NPB player statistics</h1><p className="subhead">Historical regular-season statistics · 2024–2026</p></div><div className="panel"><div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"center",marginBottom:16}}><label>Season <select value={season} onChange={e=>{setSeason(Number(e.target.value));setTeam("");setPage(0);}}>{[2026,2025,2024].map(y=><option key={y}>{y}</option>)}</select></label><label>Statistics <select value={kind} onChange={e=>{const k=e.target.value as "batting"|"pitching";setKind(k);setSort(k==="batting"?"obp":"outs_pitched");setAsc(false);setTeam("");setPage(0);}}><option value="batting">Batting</option><option value="pitching">Pitching</option></select></label><label>League <select value={division} onChange={e=>{setDivision(e.target.value);setTeam("");setPage(0);}}><option value="">All leagues</option><option>Central</option><option>Pacific</option></select></label><label>2027 eligibility <select disabled={!!eligibilityStatus} value={position} onChange={e=>{setPosition(e.target.value);setPage(0);}}><option value="">All positions</option>{["C","1B","2B","3B","SS","OF","UTIL","P"].map(p=><option key={p}>{p}</option>)}</select></label><label>Team <select value={team} onChange={e=>{setTeam(e.target.value);setPage(0);}}><option value="">All teams</option>{teams.filter(t=>!division||(centralTeams.has(t)?"Central":"Pacific")===division).map(t=><option key={t}>{t}</option>)}</select></label></div>{eligibilityStatus&&<p role="status">{eligibilityStatus}</p>}<div className="search-row"><input aria-label="Search players" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}} placeholder="Search players, teams, positions…"/><span className="muted">{filtered.length} records</span></div>{loading?<p role="status">Loading statistics…</p>:error?<p role="alert">{error} <button onClick={()=>setRetry(x=>x+1)}>Retry</button></p>:<><div className="table-wrap"><table><thead><tr>{[["name","PLAYER"],["team","TEAM"],...cols].map(([k,label])=><th key={k}><button style={{background:"transparent",border:0,color:"inherit",cursor:"pointer",whiteSpace:"nowrap"}} onClick={()=>changeSort(k)}>{label}{sort===k?(asc?" ↑":" ↓"):""}</button></th>)}</tr></thead><tbody>{filtered.slice(current*50,current*50+50).map(r=><tr key={`${r.player_id}-${r.team}`}><td><button style={{background:"none",border:0,color:"#962b32",textDecoration:"underline",cursor:"pointer",font:"inherit",textAlign:"left"}} onClick={()=>setSelected(r)}>{playerName(r)}</button><div className="muted" style={{fontSize:12}}>{eligibilityStatus?"Eligibility unavailable":(eligible[r.player_id]||[]).join(" / ")||"Pending eligibility"}</div></td><td>{r.team}</td>{cols.map(([k])=><td key={k}>{display(r,k)}</td>)}</tr>)}</tbody></table></div>{!filtered.length&&<p>No matching records.</p>}<div style={{display:"flex",gap:12,alignItems:"center",marginTop:16}}><button className="subtle-button" disabled={current===0} onClick={()=>setPage(current-1)}>Previous</button><span>Page {current+1} of {pages}</span><button className="subtle-button" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></div></>}<p className="muted small-note">Source: <a href="https://proeyekyuu.com/" target="_blank" rel="noreferrer">ProEyeKyuu</a>. Team-season records are shown separately for traded players. No qualification minimum is applied. 2027 position labels are provisional and do not confirm active roster status. SVH = SV + 0.5 × HLD; IP uses baseball outs notation.</p></div></>;
}

function PlayerProfile({player,onBack,positions,eligibilityStatus}:{player:StatRow;onBack:()=>void;positions:string[];eligibilityStatus:string}){
 const [bat,setBat]=useState<StatRow[]>([]);const [pitch,setPitch]=useState<StatRow[]>([]);
 const [loading,setLoading]=useState(true);const [error,setError]=useState("");const [retry,setRetry]=useState(0);
 useEffect(()=>{let cancelled=false;setLoading(true);setError("");async function load(){if(!db)throw new Error("Supabase configuration missing");const [b,p]=await Promise.all([db.from("npb_batting_stats").select("*").eq("player_id",player.player_id).order("season",{ascending:false}).order("team"),db.from("npb_pitching_stats").select("*").eq("player_id",player.player_id).order("season",{ascending:false}).order("team")]);if(b.error)throw b.error;if(p.error)throw p.error;if(!cancelled){setBat((b.data||[]) as unknown as StatRow[]);setPitch((p.data||[]) as unknown as StatRow[]);}}load().catch(e=>{if(!cancelled)setError(e?.message||"Unable to load profile");}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;};},[player.player_id,retry]);
 function fmt(v:unknown,k:string){if(v==null)return "—";const n=Number(v);if(k==="outs_pitched")return `${Math.floor(n/3)}.${n%3}`;if(["obp","avg","ops"].includes(k))return n.toFixed(3);if(["era","whip"].includes(k))return n.toFixed(2);return String(v);}
 function history(rows:StatRow[],cols:string[][],title:string){return <div className="panel" style={{marginBottom:20}}><h2>{title}</h2>{rows.length?<div className="table-wrap"><table><thead><tr><th>Season</th><th>Team</th>{cols.map(([k,l])=><th key={k}>{l}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={`${r.season}-${r.team}`}><td>{String(r.season)}</td><td>{r.team}</td>{cols.map(([k])=><td key={k}>{fmt(r[k],k)}</td>)}</tr>)}</tbody></table></div>:<p>No records in the imported seasons.</p>}</div>;}
 function trend(rows:StatRow[],key:string,label:string){const values=[2024,2025,2026].map(year=>{const matches=rows.filter(r=>Number(r.season)===year);return {year,value:matches.length&&matches.every(r=>r[key]!=null)?matches.reduce((sum,r)=>sum+Number(r[key]),0):null};});const max=Math.max(1,...values.map(v=>v.value??0));return <div style={{minWidth:180,flex:1}}><strong>{label}</strong>{values.map(v=><div key={v.year} style={{marginTop:10}}><div style={{display:"flex",justifyContent:"space-between"}}><span>{v.year}</span><span>{fmt(v.value,key)}</span></div><div style={{height:8,background:"#e4e9e5",borderRadius:4}}><div style={{height:8,background:"#962b32",borderRadius:4,width:`${(v.value??0)/max*100}%`}}/></div></div>)}</div>;}
 return <><button className="subtle-button" onClick={onBack}>← Back to players</button><div className="page-title"><div className="eyebrow accent">PLAYER PROFILE</div><h1>{playerName(player)}</h1><p className="subhead">{player.team} · Selected historical record · 2024–2026</p><p><strong>2027 fantasy positions:</strong> {eligibilityStatus||positions.join(" / ")||"Pending eligibility"}</p></div>{loading?<p role="status">Loading player history…</p>:error?<p role="alert">{error} <button onClick={()=>setRetry(x=>x+1)}>Retry</button></p>:<>{history(bat,battingCols,"Batting history")}{history(pitch,pitchingCols,"Pitching history")}<div className="panel"><h2>Season performance trends</h2><div style={{display:"flex",gap:24,flexWrap:"wrap"}}>{bat.length>0&&trend(bat,"hr","Home runs")}{bat.length>0&&trend(bat,"sb","Stolen bases")}{pitch.length>0&&trend(pitch,"outs_pitched","Innings pitched")}{pitch.length>0&&trend(pitch,"strikeouts","Strikeouts")}{pitch.length>0&&trend(pitch,"svh","Saves + half holds")}</div><p className="muted">Counting-stat trends sum team records by season. Missing seasons are not zero. Historical teams and positions do not establish 2027 eligibility.</p></div></>}<p className="muted">Source: <a href="https://proeyekyuu.com/" target="_blank" rel="noreferrer">ProEyeKyuu</a>. Regular-season records only.</p></>;
}


type DraftRow = {player_id:string; side:string; positions:string[]; auction_value:number; overall_rank:number; side_rank:number; assigned_position:string|null; score:number};
type ProjectionRow = {player_id:string; [key:string]:unknown};
type WatchEntry = {player_id:string;target_price:number|null;notes:string};
function DraftRankings({userId,watchOnly}:{userId:string;watchOnly:boolean}){
 const [watch,setWatch]=useState<Record<string,WatchEntry>>({});
 const [watchReady,setWatchReady]=useState(false); const [watchError,setWatchError]=useState(""); const [busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;setWatchReady(false);setWatch({});setWatchError("");async function load(){if(!db||!userId)return;const entries:WatchEntry[]=[];for(let offset=0;;offset+=500){const {data,error}=await db.from("npb_watchlist").select("player_id,target_price,notes").eq("user_id",userId).eq("fantasy_season",2027).order("player_id").range(offset,offset+499);if(error)throw error;entries.push(...(data||[]));if(!data||data.length<500)break;}if(active){setWatch(Object.fromEntries(entries.map(x=>[x.player_id,x])));setWatchReady(true);}}load().catch(e=>{if(active)setWatchError(e?.message||"Watchlist unavailable");});return()=>{active=false;};},[userId]);
 async function toggleWatch(id:string){if(!db||!userId||!watchReady||busy)return;setBusy(true);setWatchError("");try{if(watch[id]){const {error}=await db.from("npb_watchlist").delete().eq("user_id",userId).eq("fantasy_season",2027).eq("player_id",id);if(error)throw error;setWatch(old=>{const next={...old};delete next[id];return next;});}else{const {error}=await db.from("npb_watchlist").insert({user_id:userId,player_id:id,fantasy_season:2027});if(error)throw error;setWatch(old=>({...old,[id]:{player_id:id,target_price:null,notes:""}}));}}catch(e){setWatchError((e as {message?:string})?.message||"Unable to update watchlist");}finally{setBusy(false);}}
 async function saveWatch(id:string,price:string,notes:string){if(!db||!userId||busy||!watchReady)return;const target=price.trim()===""?null:Number(price);if(target!==null&&(!Number.isInteger(target)||target<1||target>260)){setWatchError("Target price must be a whole dollar amount from $1 to $260.");return;}setBusy(true);setWatchError("");try{const {data,error}=await db.from("npb_watchlist").update({target_price:target,notes}).eq("user_id",userId).eq("fantasy_season",2027).eq("player_id",id).select("player_id,target_price,notes").single();if(error)throw error;setWatch(old=>({...old,[id]:data}));}catch(e){setWatchError((e as {message?:string})?.message||"Unable to save notes");}finally{setBusy(false);}}

 const [rows,setRows]=useState<DraftRow[]>([]); const [names,setNames]=useState<Record<string,string>>({}); const [bat,setBat]=useState<Record<string,ProjectionRow>>({}); const [pitch,setPitch]=useState<Record<string,ProjectionRow>>({}); const [ranks,setRanks]=useState<Record<string,number>>({});
 const [loading,setLoading]=useState(true); const [error,setError]=useState(""); const [retry,setRetry]=useState(0); const [side,setSide]=useState("All"); const [pos,setPos]=useState("All"); const [search,setSearch]=useState(""); const [pool,setPool]=useState("All"); const [sort,setSort]=useState("overall_rank"); const [desc,setDesc]=useState(false); const [page,setPage]=useState(0); const [selected,setSelected]=useState<DraftRow|null>(null);
 useEffect(()=>{let cancelled=false;setLoading(true);setError("");async function load(){const client=db;if(!client)throw new Error("Supabase configuration missing");async function fetchRows(table:string,order:string[]){const out:Record<string,unknown>[]=[];for(let offset=0;;offset+=500){let q=client!.from(table).select("*");for(const key of order)q=q.order(key);const {data,error}=await q.range(offset,offset+499);if(error)throw error;out.push(...(data||[]));if(!data||data.length<500)break;}return out;}
 const [v,n,b,p,r]=await Promise.all([fetchRows("npb_auction_values_2027",["overall_rank"]),fetchRows("npb_players",["player_id"]),fetchRows("npb_batting_projections_2027",["player_id"]),fetchRows("npb_pitching_projections_2027",["player_id"]),fetchRows("npb_auction_position_rankings_2027",["side","position","position_rank"])]);if(cancelled)return;setRows(v as unknown as DraftRow[]);setNames(Object.fromEntries(n.map(x=>[String(x.player_id),String(x.name)])));setBat(Object.fromEntries(b.map(x=>[String(x.player_id),x as ProjectionRow])));setPitch(Object.fromEntries(p.map(x=>[String(x.player_id),x as ProjectionRow])));setRanks(Object.fromEntries(r.map(x=>[`${x.player_id}:${x.side}:${x.position}`,Number(x.position_rank)])));}load().catch(e=>{if(!cancelled)setError(e?.message||"Unable to load rankings");}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;};},[retry]);
 const cols=side==="H"?[["pa","PA"],["obp","OBP"],["hr","HR"],["runs","R"],["rbi","RBI"],["sb","SB"]]:side==="P"?[["outs_pitched","IP"],["k","K"],["era","ERA"],["whip","WHIP"],["svh","SVH"]]:[];
 function value(r:DraftRow,k:string):unknown {if(k==="name")return names[r.player_id]||r.player_id;if(k==="position_rank")return ranks[`${r.player_id}:${r.side}:${pos}`];if(k in r)return r[k as keyof DraftRow];return (r.side==="H"?bat:pitch)[r.player_id]?.[k];}
 function fmt(v:unknown,k:string){if(v==null)return "—";const n=Number(v);if(k==="auction_value")return `$${n}`;if(k==="outs_pitched")return `${Math.floor(n/3)}.${n%3}`;if(k==="obp")return n.toFixed(3);if(k==="era"||k==="whip")return n.toFixed(2);return String(v);}
 const filtered=rows.filter(r=>(!watchOnly||!!watch[r.player_id])&&(side==="All"||r.side===side)&&(pos==="All"||(pos==="UTIL"?r.side==="H":r.positions.includes(pos)))&&(pool==="All"||(pool==="Drafted"?r.auction_value>0:r.auction_value===0))&&(names[r.player_id]||r.player_id).toLowerCase().includes(search.toLowerCase())).sort((a,b)=>{const x=value(a,sort),y=value(b,sort);if(x==null)return y==null?0:1;if(y==null)return -1;return (typeof x==="string"&&sort==="name"?x.localeCompare(String(y)):Number(x)-Number(y))*(desc?-1:1)||a.overall_rank-b.overall_rank;});
 const pages=Math.max(1,Math.ceil(filtered.length/40));const current=Math.min(page,pages-1);
 function heading(k:string,label:string){return <th key={k}><button className="subtle-button" onClick={()=>{setDesc(sort===k?!desc:k!=="overall_rank"&&k!=="side_rank"&&k!=="position_rank"&&k!=="name"&&k!=="era"&&k!=="whip");setSort(k);setPage(0);}}>{label}{sort===k?(desc?" ↓":" ↑"):""}</button></th>;}
 if(selected)return <PlayerProfile player={{player_id:selected.player_id,team:"2027 draft candidate",npb_players:{name:names[selected.player_id]||selected.player_id}}} onBack={()=>setSelected(null)} positions={selected.positions} eligibilityStatus=""/>;
 return <><div className="page-title"><div className="eyebrow accent">DRAFT CENTER</div><h1>{watchOnly?"My Watchlist":"2027 Draft Rankings"}</h1><p className="subhead">Preliminary projections and auction values · $260 per team · 65/35 budget split</p></div><div className="panel">{watchError&&<p role="alert">{watchError}</p>}{userId&&!watchReady&&!watchError&&<p>Loading watchlist…</p>}{!userId&&<p>Sign in to save private draft targets.</p>}{watchOnly&&<p>{Object.keys(watch).length} saved players · Your private draft targets</p>}<div style={{display:"flex",gap:12,flexWrap:"wrap",marginBottom:16}}><label>Search <input value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} placeholder="Player name"/></label><label>Player type <select value={side} onChange={e=>{setSide(e.target.value);setSort("overall_rank");setDesc(false);setPage(0);}}><option value="All">All</option><option value="H">Hitters</option><option value="P">Pitchers</option></select></label><label>Position <select value={pos} onChange={e=>{setPos(e.target.value);setSort("overall_rank");setDesc(false);setPage(0);}}>{["All","C","1B","2B","3B","SS","OF","UTIL","P"].map(p=><option key={p}>{p}</option>)}</select></label><label>Draft pool <select value={pool} onChange={e=>{setPool(e.target.value);setPage(0);}}>{["All","Drafted","Undrafted"].map(p=><option key={p}>{p}</option>)}</select></label></div>{loading?<p role="status">Loading rankings…</p>:error?<p role="alert">{error} <button onClick={()=>setRetry(x=>x+1)}>Retry</button></p>:<><p>{filtered.length} candidates · {rows.filter(r=>r.auction_value>0).length} projected drafted · ${rows.reduce((sum,r)=>sum+Number(r.auction_value),0).toLocaleString()} total value</p><div className="table-wrap"><table><thead><tr><th>Watch</th>{heading("overall_rank","Rank")}{heading("name","Player")}<th>POS</th><th>Assigned slot</th>{heading("side_rank","Type rank")}{pos!=="All"&&heading("position_rank","Position rank")}{heading("auction_value","Value")}{cols.map(([k,l])=>heading(k,l))}{watchOnly&&<th>Target price / notes</th>}</tr></thead><tbody>{filtered.slice(current*40,current*40+40).map(r=><tr key={r.player_id}><td><button type="button" disabled={!userId||!watchReady||busy} aria-pressed={!!watch[r.player_id]} aria-label={watch[r.player_id]?"Remove from watchlist":"Add to watchlist"} onClick={()=>toggleWatch(r.player_id)} style={{color:"#936300",fontSize:22}}>{watch[r.player_id]?"★":"☆"}</button></td><td>{r.overall_rank}</td><td><button className="text-link" onClick={()=>setSelected(r)}>{names[r.player_id]||r.player_id}</button></td><td>{r.positions.join(" / ")}</td><td>{r.assigned_position||"—"}</td><td>{r.side_rank}</td>{pos!=="All"&&<td>{fmt(value(r,"position_rank"),"position_rank")}</td>}<td>{fmt(r.auction_value,"auction_value")}</td>{cols.map(([k])=><td key={k}>{fmt(value(r,k),k)}</td>)}{watchOnly&&watch[r.player_id]&&<td><WatchEditor entry={watch[r.player_id]} busy={busy} onSave={(price,notes)=>saveWatch(r.player_id,price,notes)}/></td>}</tr>)}</tbody></table></div>{!filtered.length&&<p>No matching candidates.</p>}<div style={{display:"flex",gap:12,marginTop:16}}><button disabled={current===0} onClick={()=>setPage(current-1)}>Previous</button><span>Page {current+1} of {pages}</span><button disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></div></>}<p className="muted">Select Hitters or Pitchers to show projected statistics. Values are preliminary; $0 means outside the modeled draft pool, not a minimum bid. Two-way players appear once on their modeled side. Position ranks reflect the candidate view and may be unavailable for UTIL. 2027 roster status is not confirmed.</p></div></>;
}

function WatchEditor({entry,busy,onSave}:{entry:WatchEntry;busy:boolean;onSave:(price:string,notes:string)=>Promise<void>}){const [price,setPrice]=useState(entry.target_price?.toString()||"");const [notes,setNotes]=useState(entry.notes);return <div style={{minWidth:200,display:"grid",gap:6}}><label>Target ($)<input type="number" min={1} max={260} step={1} value={price} onChange={e=>setPrice(e.target.value)}/></label><label>Private notes<textarea maxLength={4000} rows={3} value={notes} onChange={e=>setNotes(e.target.value)}/></label><button disabled={busy||(price===(entry.target_price?.toString()||"")&&notes===entry.notes)} onClick={()=>onSave(price,notes)}>Save</button></div>;}


const leagueBanners = [
  ["dynasty.webp", "Dynasty Annuities"], ["ppe.webp", "PPE"],
  ["mystery.webp", "The Murder of David Eidel — fictional mystery"],
  ["jaws.webp", "Jaws"], ["pai-gow.webp", "Learn Pai Gow the Petesch Way"],
  ["berts-chili.webp", "Bert’s Chili"], ["als-potions.webp", "Al’s Potions & Elixirs"],
  ["tq.webp", "Martin and Quinn School of Close Talking"], ["kasdin.webp", "Kasdin Legal Services"], ["noodle-arms.webp", "Noodle Arms"], ["team-offensive.webp", "Team Offensive"]
];
function LeagueBanners() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => { setIndex(Math.floor(Math.random() * leagueBanners.length));
    setPaused(window.matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => setIndex(i => (i + 1) % leagueBanners.length), 8000);
    return () => window.clearInterval(timer);
  }, [paused]);
  return <section className="league-banners" aria-label="Fictional league advertisements">
    <div className="league-banner-art">{leagueBanners.map(([file, label], i) =>
      <img key={file} src={`/banners/${file}`} alt={label} aria-hidden={i !== index} className={i === index ? "banner-current" : ""} />
    )}</div>
    <div className="league-banner-controls"><span>CSL entertainment · Fictional parody advertisements · Not actual offers</span><div>
      <button type="button" onClick={() => setIndex(i => (i + leagueBanners.length - 1) % leagueBanners.length)} aria-label="Previous banner">‹</button>
      <button type="button" onClick={() => setPaused(p => !p)}>{paused ? "Play" : "Pause"}</button>
      <button type="button" onClick={() => setIndex(i => (i + 1) % leagueBanners.length)} aria-label="Next banner">›</button>
    </div></div>
  </section>;
}

const pageThemes: Partial<Record<Tab,string>> = {"My Team": "/themes/my-team.webp", "League": "/themes/league.webp", "Players": "/themes/players.webp", "Draft Rankings": "/themes/draft-rankings.webp", "My Watchlist": "/themes/my-watchlist.webp", "Matchups": "/themes/matchups.webp", "Standings": "/themes/standings.webp", "Settings": "/themes/settings.webp"};
const championHistory: [number,string][] = [[2026, "Paging Dr. Andrews"], [2025, "Paging Dr. Andrews"], [2024, "Paging Dr. Andrews"], [2023, "Paging Dr. Andrews"], [2022, "Samurais"], [2021, "PLA"], [2020, "PLA"], [2019, "Isotopes"], [2018, "Isotopes"], [2017, "PLA"], [2016, "PLA"], [2015, "Paging Dr. Andrews"], [2014, "Real Quiet"], [2013, "Festivus Miracles"], [2012, "Real Quiet"], [2011, "Paging Dr. Andrews"], [2010, "Ultimate Yanni!!"], [2009, "Ultimate Yanni!!"], [2008, "Paging Dr. Andrews"], [2007, "Real Quiet"], [2006, "Real Quiet"], [2005, "Drunken Idiots"], [2004, "Paging Dr. Andrews"]];
function ChampionsBanner(){return <section className="league-banners"><img className="champion-ad" src="/banners/oligarchs.webp" alt="Oligarchs — Championship Capital"/><div className="league-banner-controls">CSL entertainment · Fictional sponsor</div></section>}
function PastChampions(){const totals:Record<string,number>={};championHistory.forEach(([,team])=>{totals[team]=(totals[team]||0)+1});const leaders=Object.entries(totals).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));return <section className="champions-page"><div className="champions-hero"><div className="eyebrow">CLARK STREET LEAGUE · 2004–2026</div><h1>Hall of Champions</h1><p>🏆 Reigning champion: Paging Dr. Andrews · Four consecutive titles</p></div><div className="champion-summary"><Stat label="Seasons" value="23" note="2004–2026"/><Stat label="Recorded titles" value={String(championHistory.length)} note="2004–2026"/><Stat label="Winning teams" value={String(leaders.length)} note="Original CSL"/></div><div className="panel"><h3>All-time championship leaderboard</h3>{leaders.map(([team,count])=><div className="champion-rank" key={team}><div><strong>{team}</strong><span>{count} 🏆</span></div><div className="champion-track"><i style={{width:`${count/leaders[0][1]*100}%`}}/></div></div>)}</div><div className="panel"><h3>Original Clark Street League history</h3><p className="muted">One champion per season, 2004–2026.</p><div className="champion-history">{championHistory.map(([year,team])=><div key={`${year}-${team}`}><a href={`https://cslb.baseball.cbssports.com/history/year-by-year/${year}`} target="_blank" rel="noreferrer">{year}</a><strong>{team}</strong><span>🏆</span></div>)}</div></div><div className="panel"><h3>Clark Street League Japan</h3><p>Championship history begins with the 2027 season. No champions recorded yet.</p></div></section>}
