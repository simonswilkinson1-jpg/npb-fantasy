export type RosterPosition = {
  position: string;
  slot_count: number;
  position_type: "batting" | "pitching" | "bench";
  display_order: number;
};

export type TeamBudget = {
  id: string;
  team_name: string;
  auction_budget_total: number;
  auction_budget_remaining: number;
};

export type Ownership = {
  player_id: string;
  acquisition_type: string;
  acquisition_price: number | null;
};

export type LineupEntry = {
  player_id: string;
  position: string;
  is_active: boolean;
};

export type PlayerInfo = {
  player_id: string;
  name: string;
  positions: string[];
};

export type LineupState = {
  lock_status: "unverified" | "rest_day" | "locked" | "open";
  lock_at: string | null;
  editable: boolean;
  source_lineup_date: string | null;
  materialized: boolean;
};

export type LineupPreview = LineupState & { lineup: LineupEntry[]; lineup_date: string };

export function eligibleForSlot(player: PlayerInfo | undefined, position: string): boolean {
  if (position === "BN") return true;
  if (!player) return false;
  if (position === "UTIL") return player.positions.some(p => ["C","1B","2B","3B","SS","OF","UTIL"].includes(p));
  return player.positions.includes(position);
}

export type MyTeamData = {
  season: number;
  lineupDate: string;
  team: TeamBudget;
  positions: RosterPosition[];
  ownership: Ownership[];
  lineup: LineupEntry[];
  players: PlayerInfo[];
  lineupState?: LineupState;
};

export function validLineupDate(date: string, season: number): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number(date.slice(0, 4)) !== season) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function clampSeasonDate(today: string, season: number): string {
  const start = `${season}-01-01`;
  const end = `${season}-12-31`;
  return today < start ? start : today > end ? end : today;
}

export function rosterCapacity(positions: RosterPosition[]) {
  return positions.reduce((totals, position) => {
    totals.total += position.slot_count;
    totals[position.position_type] += position.slot_count;
    return totals;
  }, { total: 0, batting: 0, pitching: 0, bench: 0 });
}

export type Slot = {
  key: string;
  position: string;
  label: string;
  type: RosterPosition["position_type"];
  entry: LineupEntry | null;
};

export function lineupSlots(positions: RosterPosition[], lineup: LineupEntry[]) {
  const slots: Slot[] = [];
  const extra: LineupEntry[] = [];
  const groups = new Map<string, LineupEntry[]>();
  for (const entry of lineup) {
    const entries = groups.get(entry.position) ?? [];
    entries.push(entry);
    groups.set(entry.position, entries);
  }
  for (const position of [...positions].sort((a, b) => a.display_order - b.display_order)) {
    const entries = groups.get(position.position) ?? [];
    for (let i = 0; i < position.slot_count; i++) {
      slots.push({
        key: `${position.position}-${i + 1}`,
        position: position.position,
        label: position.slot_count === 1 ? position.position : `${position.position} ${i + 1}`,
        type: position.position_type,
        entry: entries[i] ?? null,
      });
    }
    extra.push(...entries.slice(position.slot_count));
    groups.delete(position.position);
  }
  for (const entries of groups.values()) extra.push(...entries);
  return { slots, extra };
}

export function playerLabel(players: Map<string, PlayerInfo>, playerId: string) {
  return players.get(playerId)?.name ?? playerId;
}
