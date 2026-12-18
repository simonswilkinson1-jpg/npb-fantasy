import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const validPositions = new Set(["C","1B","2B","3B","SS","OF","UTIL","P"]);
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Authorization" } });
}
function fail(error: unknown) {
  if (error instanceof HttpError) return response({ error: error.message }, error.status);
  console.error("Trade service request failed.");
  return response({ error: "Trade service unavailable. Please refresh." }, 503);
}
function scope(league: unknown, season: unknown) {
  if (typeof league !== "string" || !uuid.test(league) || typeof season !== "number" ||
      !Number.isInteger(season) || season < 1900 || season > 9999) throw new HttpError(400, "Invalid league or season.");
  return { leagueId: league, season };
}
function validId(id: unknown): id is number {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0;
}
function ids(input: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 22 || !input.every(validId) ||
      new Set(input).size !== input.length) throw new HttpError(400, "Select distinct owned players from both teams.");
  return input as number[];
}
async function authorize(request: Request, leagueId: string) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Sign in to use trades.");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publicKey || !serviceKey) throw new HttpError(503, "Trade service is not configured.");
  const client = createClient(url, publicKey, { auth: authOptions, global: { headers: { Authorization: `Bearer ${token}` } } });
  const auth = await client.auth.getUser(token);
  if (auth.error || !auth.data.user) throw new HttpError(401, "Session expired. Sign in again.");
  const userId = auth.data.user.id;
  const member = await client.from("league_members").select("id").eq("league_id", leagueId).eq("user_id", userId).maybeSingle();
  if (member.error) throw new HttpError(503, "Unable to verify league membership.");
  if (!member.data || !uuid.test(member.data.id)) throw new HttpError(403, "You are not a member of this league.");
  const teamId = member.data.id as string;
  const admin = createClient(url, serviceKey, { auth: authOptions });
  const recheck = async () => {
    const now = await client.from("league_members").select("id").eq("league_id", leagueId).eq("user_id", userId).eq("id", teamId).maybeSingle();
    if (now.error) throw new HttpError(503, "Unable to verify league membership.");
    if (!now.data) throw new HttpError(403, "You are not a member of this league.");
  };
  return { admin, userId, teamId, recheck };
}
type TradeRow = { id: number; proposer_team_id: string; recipient_team_id: string; status: string; created_at: string; resolved_at: string | null };
type TradeItem = { trade_id: number; ownership_id: number; player_id: string; side: "offered" | "requested" };
type Owned = { id: number; player_id: string; team_id: string };
const tradeColumns = "id,proposer_team_id,recipient_team_id,status,created_at,resolved_at";
function chunks<T>(values: T[], size: number) {
  const result: T[][] = [];
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
  return result;
}
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const { leagueId, season } = scope(q.get("league_id"), Number(q.get("season")));
    const { admin, teamId, recheck } = await authorize(request, leagueId);
    // Pending offers are private to their parties; accepted trades are league-visible.
    const participants = `proposer_team_id.eq.${teamId},recipient_team_id.eq.${teamId}`;
    const [room, positions, members, ownership, history] = await Promise.all([
      admin.from("csl_test_auction_rooms").select("status").eq("league_id", leagueId).eq("season", season).maybeSingle(),
      admin.from("csl_test_roster_positions").select("slot_count").eq("league_id", leagueId).eq("season", season),
      admin.from("league_members").select("id,team_name").eq("league_id", leagueId).order("team_name"),
      admin.from("csl_test_player_ownership").select("id,player_id,team_id").eq("league_id", leagueId).eq("season", season).is("released_at", null),
      admin.from("csl_test_trades").select(tradeColumns).eq("league_id", leagueId).eq("season", season)
        .neq("status", "pending").or(participants + ",status.eq.accepted").order("resolved_at", { ascending: false }).order("id", { ascending: false }).limit(50)
    ]);
    if ([room, positions, members, ownership, history].some(r => r.error)) throw new HttpError(503, "Unable to load trades.");
    const capacity = positions.data!.reduce((sum, row) => sum + Number(row.slot_count), 0);
    const owned = (ownership.data ?? []) as Owned[];
    const activeIds = new Set(owned.map(row => row.id));
    const pending: TradeRow[] = [];
    for (let offset = 0; ; offset += 100) {
      const result = await admin.from("csl_test_trades").select(tradeColumns).eq("league_id", leagueId).eq("season", season)
        .eq("status", "pending").or(participants).order("id", { ascending: false }).range(offset, offset + 99);
      if (result.error) throw new HttpError(503, "Unable to load pending offers.");
      pending.push(...result.data as TradeRow[]);
      if (result.data.length < 100) break;
    }
    // Defence in depth: only return records the authenticated member may see,
    // even if a query or database read produces an unexpected row.
    const visible = new Map<number, TradeRow>();
    for (const row of [...pending, ...(history.data ?? []) as TradeRow[]]) {
      if (row.proposer_team_id === teamId || row.recipient_team_id === teamId || row.status === "accepted") visible.set(row.id, row);
    }
    const trades = [...visible.values()];
    const items: TradeItem[] = [];
    for (const batch of chunks(trades.map(t => t.id), 20)) {
      const result = await admin.from("csl_test_trade_items").select("trade_id,ownership_id,player_id,side")
        .in("trade_id", batch).order("ownership_id");
      if (result.error) throw new HttpError(503, "Unable to load trade players.");
      items.push(...(result.data as TradeItem[]).filter(i => visible.has(i.trade_id)));
    }
    const playerIds = [...new Set([...owned.map(o => o.player_id), ...items.map(i => i.player_id)])];
    const names = new Map<string, string>(), eligibility = new Map<string, Set<string>>();
    for (const batch of chunks(playerIds, 100)) {
      const [n, p] = await Promise.all([
        admin.from("npb_players").select("player_id,name").in("player_id", batch),
        admin.from("npb_fantasy_position_eligibility").select("player_id,position")
          .eq("fantasy_season", season).in("player_id", batch)
      ]);
      if (n.error || p.error) throw new HttpError(503, "Unable to load player details.");
      for (const row of n.data) names.set(row.player_id, row.name);
      for (const row of p.data) {
        if (!validPositions.has(row.position)) continue;
        const list = eligibility.get(row.player_id) ?? new Set<string>();
        list.add(row.position); eligibility.set(row.player_id, list);
      }
    }
    const teams = (members.data ?? []).map(row => ({ id: row.id as string, name: row.team_name as string }));
    const name = (id: string) => names.get(id) ?? id;
    const player = (id: string) => ({ player_id: id, name: name(id), positions: [...(eligibility.get(id) ?? [])].sort() });
    const rosters = owned.map(o => ({ ownership_id: o.id, team_id: o.team_id, ...player(o.player_id) }))
      .sort((a,b) => a.name.localeCompare(b.name) || a.ownership_id - b.ownership_id);
    const offers = trades.map(t => {
      const selection = items.filter(i => i.trade_id === t.id);
      const stale = t.status === "pending" && selection.some(i => !activeIds.has(i.ownership_id));
      return { ...t, status: stale ? "stale" : t.status,
        offered: selection.filter(i => i.side === "offered").map(i => player(i.player_id)),
        requested: selection.filter(i => i.side === "requested").map(i => player(i.player_id)) };
    }).sort((a,b) => (b.created_at.localeCompare(a.created_at)) || b.id - a.id);
    await recheck();
    return response({ auctionStatus: room.data?.status ?? "unconfigured",
      tradesOpen: room.data?.status === "completed" && capacity > 0,
      teamId, rosterCapacity: capacity, teams, rosters, offers });
  } catch (error) { return fail(error); }
}
const safeErrors = /^(select at least one|invalid trade player|trade selections contain|trades open after|league membership required|select another team|both teams must belong|roster positions are not configured|too many players|a selected player|trade would exceed|invalid trade action|trade not found|you are not authorized|trade is no longer pending|trade must contain|trade ownership changed|a traded player|trade cannot fit|lineup changes|daily lineup deadline|no npb games)/i;
export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 8192) throw new HttpError(413, "Trade request too large.");
    let data: Record<string, unknown>;
    try { data = JSON.parse(raw); } catch { throw new HttpError(400, "Invalid trade request."); }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new HttpError(400, "Invalid trade request.");
    const { leagueId, season } = scope(data.league_id, data.season);
    const action = data.action;
    if (action !== "propose" && action !== "accept" && action !== "decline" && action !== "withdraw") throw new HttpError(400, "Invalid trade action.");
    const ctx = await authorize(request, leagueId);
    let result;
    if (action === "propose") {
      const target = data.recipient_team_id;
      if (typeof target !== "string" || !uuid.test(target) || target === ctx.teamId) throw new HttpError(400, "Select another league team.");
      const offered = ids(data.offered_ownership_ids), requested = ids(data.requested_ownership_ids);
      if (offered.some(id => requested.includes(id))) throw new HttpError(400, "Trade selections cannot overlap.");
      result = await ctx.admin.rpc("csl_trade_propose", { p_league_id: leagueId, p_season: season,
        p_user_id: ctx.userId, p_recipient_team_id: target, p_offered_ownership_ids: offered, p_requested_ownership_ids: requested });
    } else {
      if (!validId(data.trade_id)) throw new HttpError(400, "Invalid trade ID.");
      result = await ctx.admin.rpc("csl_trade_respond", { p_league_id: leagueId, p_season: season,
        p_user_id: ctx.userId, p_trade_id: data.trade_id, p_action: action });
    }
    if (result.error) {
      const message = String(result.error.message ?? "");
      if (result.error.code === "P0001" && safeErrors.test(message)) {
        const code = /^league membership|^you are not authorized|^both teams must belong/i.test(message) ? 403 :
          /^trade not found/i.test(message) ? 404 : 409;
        throw new HttpError(code, message);
      }
      if (result.error.code === "23505") throw new HttpError(409, "Player ownership changed. Refresh and try again.");
      throw new HttpError(503, "The trade could not be confirmed. Refresh before retrying.");
    }
    if (result.data?.status === "stale" && result.data?.success === false) {
      return response({ error: "This trade is outdated because a selected player's ownership changed.", status: "stale" }, 409);
    }
    const expected = { propose: "pending", accept: "accepted", decline: "declined", withdraw: "withdrawn" }[action];
    if (result.data?.success !== true || result.data.status !== expected || !validId(result.data.trade_id)) {
      throw new HttpError(503, "The trade could not be confirmed. Refresh before retrying.");
    }
    return response(result.data);
  } catch (error) { return fail(error); }
}
