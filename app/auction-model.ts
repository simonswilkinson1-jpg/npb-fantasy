export type RoomStatus = "setup" | "live" | "paused" | "completed";
export type AuctionRoomState = {
  status: RoomStatus; nomination_turn: number; next_lot_number: number;
  minimum_bid: number; bid_increment: number; bid_seconds: number; late_bid_seconds: number;
  updated_at: string;
};
export type AuctionTeam = { id: string; team_name: string; role: string; auction_budget_total: number; auction_budget_remaining: number };
export type AuctionOrder = { team_id: string; nomination_order: number };
export type AuctionLot = {
  lot_number: number; player_id: string; nominator_team_id: string; leading_team_id: string;
  current_bid: number; status: "open" | "paused" | "sold" | "cancelled";
  deadline_at: string | null; paused_remaining_ms: number | null; closed_at: string | null;
};
export type AuctionBid = { bid_number: number; team_id: string; amount: number; placed_at: string };
export type AuctionOwnership = { team_id: string; player_id: string; acquisition_price: number | null };
export type AuctionPlayer = { player_id: string; name: string; positions: string[]; auction_value: number | null };
export type AuctionState = {
  room: AuctionRoomState; teams: AuctionTeam[]; order: AuctionOrder[]; lots: AuctionLot[];
  bids: AuctionBid[]; ownership: AuctionOwnership[]; rosterCapacity: number; ownerLimit: number;
  myTeamId: string; commissioner: boolean; serverNow: string; playerNames: Record<string,string>;
};

export function activeLot(lots: AuctionLot[]) {
  return lots.find(lot => lot.status === "open" || lot.status === "paused") ?? null;
}

export function teamMaxBid(team: AuctionTeam, owned: number, capacity: number, minimumBid: number) {
  return owned >= capacity || capacity <= 0 ? 0 :
    Math.max(0, team.auction_budget_remaining - Math.max(0, capacity - owned - 1) * minimumBid);
}

export function countdownMs(lot: AuctionLot | null, now: number): number {
  if (!lot) return 0;
  if (lot.status === "paused") return Math.max(0, lot.paused_remaining_ms ?? 0);
  if (lot.status !== "open" || !lot.deadline_at) return 0;
  return Math.max(0, Date.parse(lot.deadline_at) - now);
}

export type AuctionAction =
  | { action: "start"; team_order?: string[] }
  | { action: "nominate"; lot_number: number; player_id: string; amount: number }
  | { action: "bid"; lot_number: number; amount: number }
  | { action: "pause" | "resume" }
  | { action: "settle"; lot_number: number };
