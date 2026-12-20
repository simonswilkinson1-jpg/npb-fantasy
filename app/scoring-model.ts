// Read-only view model shared by the scoring API and client.
export type Format = "Head-to-Head" | "Rotisserie";
export type Team = { id: string; team_name: string };
export type ScoringSettings = {
  batting_rate: "OBP" | "AVG";
  saves_category: "SVH" | "SV";
  league_timezone: string;
};
export type Period = {
  period_number: number;
  period_name: string;
  start_date: string;
  end_date: string;
  minimum_pitching_outs: number;
};
export type CategoryResult = "A" | "B" | "tie" | "pending";
export type Matchup = {
  week_start: string;
  home_team_id: string;
  away_team_id: string;
  home_wins: number;
  away_wins: number;
  ties: number;
  is_final: boolean;
  category_results: Record<string, CategoryResult> | null;
};
export type LivePeriod = {
  week_start:string;through_date:string;is_final:boolean;updated_at:string;
  team_statistics:Record<string,Record<string,number|null>>;
  matchups:Omit<Matchup,"week_start">[];
};
export type DailyPlayer = {player_id:string;position:string;role:"BAT"|"PITCH";games:number;statistics:Record<string,number|null>|null};
export type DailyTeam = {players:DailyPlayer[];totals:Record<string,number|null>|null};
export type LiveMatchupDetail = LivePeriod & {daily_players:Record<string,Record<string,DailyTeam>>;player_names:Record<string,string>};
export type LiveData = {
  season:number;settings:ScoringSettings|null;teams:Team[];periods:Period[];
  matchups:Matchup[];live:LivePeriod[];liveAvailable:boolean;viewer_team_id:string;
};
export function livePeriodMatchups(data:LiveData,weekStart:string):Matchup[]{
  const live=data.live.find(row=>row.week_start===weekStart);
  const pairs=live?live.matchups.map(m=>({...m,week_start:weekStart})):data.matchups.filter(m=>m.week_start===weekStart);
  return [...pairs].sort((a,b)=>Number(b.home_team_id===data.viewer_team_id||b.away_team_id===data.viewer_team_id)-Number(a.home_team_id===data.viewer_team_id||a.away_team_id===data.viewer_team_id));
}
export type RotoRow = {
  team_id: string;
  overall_rank: number | null;
  total_points: number | null;
  category_points: Record<string, number | null> | null;
  category_statistics: Record<string, number | null> | null;
  updated_at: string;
};
export type KasdinRow = {
  week_start: string;
  through_date: string;
  team_id: string;
  category_statistics: Record<string, number | null>;
  category_ranks: Record<string, number | null>;
  total_rank: number | null;
  overall_rank: number | null;
};
export type KasdinPenalty = {week_start:string;team_id:string;points:number};
export type KasdinDisplayRow = Pick<KasdinRow, "team_id" | "category_statistics" | "category_ranks"> & {index:number|null;rank:number|null};
export type KasdinSnapshot = {week_start:string;through_date:string;complete:boolean;teams:KasdinDisplayRow[]};
export type ScoringData = {
  season: number;
  settings: ScoringSettings | null;
  teams: Team[];
  periods: Period[];
  matchups: Matchup[];
  roto: RotoRow[];
  kasdin?: KasdinSnapshot[];
  kasdinAvailable?: boolean;
};

export function categories(settings: ScoringSettings): string[] {
  return [settings.batting_rate, "HR", "R", "RBI", "SB", "IP", "K", "ERA", "WHIP", settings.saves_category];
}

export function innings(outs: number): string {
  return Number.isSafeInteger(outs) && outs >= 0
    ? `${Math.floor(outs / 3)}.${outs % 3}`
    : "—";
}

export function formatStatistic(category: string, value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (category === "IP") return innings(Math.round(value * 3));
  if (category === "OBP" || category === "AVG") return value.toFixed(3);
  if (category === "ERA" || category === "WHIP") return value.toFixed(2);
  return String(value);
}

export function dateInTimezone(timezone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (name: string) => parts.find(p => p.type === name)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function defaultPeriod(periods: Period[], today: string): string {
  const sorted = [...periods].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const current = sorted.find(p => p.start_date <= today && today <= p.end_date);
  const upcoming = sorted.find(p => p.start_date > today);
  return current?.start_date ?? upcoming?.start_date ?? sorted[sorted.length - 1]?.start_date ?? "";
}

export function matchupStatus(matchup: Matchup): "Final" | "Provisional" | "Scheduled" {
  if (matchup.is_final) return "Final";
  const hasResolvedCategory = Object.values(matchup.category_results ?? {}).some(
    v => v === "A" || v === "B" || v === "tie"
  );
  return hasResolvedCategory || matchup.home_wins + matchup.away_wins + matchup.ties > 0
    ? "Provisional" : "Scheduled";
}

export type Standing = Team & {
  wins: number;
  losses: number;
  ties: number;
  periods: number;
  percentage: number | null;
  rank: number | null;
};

export function headToHeadStandings(teams: Team[], matchups: Matchup[]): Standing[] {
  const rows = new Map<string, Standing>(teams.map(team => [team.id, {
    ...team, wins: 0, losses: 0, ties: 0, periods: 0, percentage: null, rank: null,
  }]));
  for (const matchup of matchups) {
    if (!matchup.is_final) continue;
    const home = rows.get(matchup.home_team_id);
    const away = rows.get(matchup.away_team_id);
    if (!home || !away || home === away) continue;
    home.wins += matchup.home_wins;
    home.losses += matchup.away_wins;
    home.ties += matchup.ties;
    home.periods++;
    away.wins += matchup.away_wins;
    away.losses += matchup.home_wins;
    away.ties += matchup.ties;
    away.periods++;
  }
  const result = [...rows.values()];
  for (const row of result) {
    const total = row.wins + row.losses + row.ties;
    if (total > 0) row.percentage = (row.wins + row.ties / 2) / total;
  }
  // Compare exact rational percentages so equal records share a rank.
  const numerator = (row: Standing) => 2 * row.wins + row.ties;
  const denominator = (row: Standing) => 2 * (row.wins + row.losses + row.ties);
  const compare = (a: Standing, b: Standing) =>
    numerator(b) * denominator(a) - numerator(a) * denominator(b);
  result.sort((a, b) => {
    if (a.percentage === null && b.percentage !== null) return 1;
    if (b.percentage === null && a.percentage !== null) return -1;
    return compare(a, b) || a.team_name.localeCompare(b.team_name) || a.id.localeCompare(b.id);
  });
  result.forEach((row, i) => {
    if (row.percentage === null) return;
    row.rank = i > 0 && compare(result[i - 1], row) === 0 ? result[i - 1].rank : i + 1;
  });
  return result;
}

// Historical snapshots are ordered by scoring period, not by date accessed.
export function kasdinHistory(rows: KasdinRow[], penalties: KasdinPenalty[] = []): KasdinSnapshot[] {
  const groups = new Map<string, KasdinRow[]>();
  for (const row of rows) {
    const current = groups.get(row.week_start) ?? [];
    current.push(row); groups.set(row.week_start, current);
  }
  return [...groups].sort(([a],[b]) => a.localeCompare(b)).map(([week_start, teams]) => {
    const adjustments=penalties.filter(p=>p.week_start===week_start);
    const validPenalty=adjustments.length<=1&&adjustments.every(p=>p.points===15&&teams.some(t=>t.team_id===p.team_id));
    const adjusted:KasdinDisplayRow[]=teams.map(t=>{
      const penalty=adjustments.find(p=>p.team_id===t.team_id)?.points??0;
      return {team_id:t.team_id,category_statistics:t.category_statistics,category_ranks:t.category_ranks,index:t.total_rank===null?null:t.total_rank+penalty,rank:null};
    });
    for(const t of adjusted)if(t.index!==null)
      t.rank=1+adjusted.filter(other=>other.index!==null&&other.index<t.index!).length;
    return {week_start,through_date:teams[0].through_date,
      complete:validPenalty&&teams.length===12&&new Set(teams.map(t=>t.team_id)).size===12&&teams.every(t=>t.through_date===teams[0].through_date),
      teams:adjusted.sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.team_id.localeCompare(b.team_id))};
  });
}
export function kasdinMovement(current: KasdinDisplayRow, previous?: KasdinDisplayRow): number | null {
  if (current.rank===null || previous?.rank==null) return null;
  return previous.rank-current.rank;
}
