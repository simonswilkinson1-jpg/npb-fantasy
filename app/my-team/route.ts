import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { validLineupDate } from "../../my-team-model";
import type { LineupEntry, MyTeamData, Ownership, PlayerInfo, RosterPosition, TeamBudget } from "../../my-team-model";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

function response(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Authorization" },
  });
}

export async function GET(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return response({ error: "Sign in to view your team." }, 401);
  const query = new URL(request.url).searchParams;
  const leagueId = query.get("league_id") ?? "";
  const seasonText = query.get("season") ?? "";
  const date = query.get("date") ?? "";
  const season = Number(seasonText);
  if (!uuid.test(leagueId) || !/^\d{4}$/.test(seasonText) || season < 1900 || !validLineupDate(date, season)) {
    return response({ error: "Invalid league, season or lineup date." }, 400);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publicKey || !serviceKey) {
    return response({ error: "Team service is not configured." }, 503);
  }

  try {
    const userClient = createClient(url, publicKey, {
      auth: authOptions,
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const identity = await userClient.auth.getUser(token);
    if (identity.error || !identity.data.user) return response({ error: "Your session has expired. Sign in again." }, 401);
    // The only team ID used below comes from the caller's verified membership,
    // not from browser parameters. The commissioner is also limited to their own team here.
    const membership = await userClient.from("league_members").select("id")
      .eq("league_id", leagueId).eq("user_id", identity.data.user.id).maybeSingle();
    if (membership.error) return response({ error: "Unable to verify league membership." }, 503);
    if (!membership.data) return response({ error: "You are not a member of this league." }, 403);
    const teamId = membership.data.id as string;

    const admin = createClient(url, serviceKey, { auth: authOptions });
    const [positionsResult, ownershipResult, lineupResult] = await Promise.all([
      admin.from("csl_test_roster_positions").select("position,slot_count,position_type,display_order")
        .eq("league_id", leagueId).eq("season", season).order("display_order"),
      admin.from("csl_test_player_ownership").select("player_id,acquisition_type,acquisition_price")
        .eq("league_id", leagueId).eq("season", season).eq("team_id", teamId).is("released_at", null).order("player_id"),
      admin.from("csl_test_lineups").select("player_id,position,is_active")
        .eq("league_id", leagueId).eq("season", season).eq("team_id", teamId).eq("lineup_date", date)
        .order("position").order("player_id"),
    ]);
    if (positionsResult.error || ownershipResult.error || lineupResult.error) {
      console.error("My Team lookup failed.");
      return response({ error: "Unable to load your roster or lineup. Please retry." }, 503);
    }
    const positions = positionsResult.data as RosterPosition[];
    const ownership = ownershipResult.data as Ownership[];
    const lineup = lineupResult.data as LineupEntry[];
    const ids = [...new Set([...ownership, ...lineup].map(row => row.player_id))];
    const players: PlayerInfo[] = [];
    // Bounded batches keep the URL small even if stored records exceed the expected roster size.
    for (let i = 0; i < ids.length; i += 50) {
      const batch = ids.slice(i, i + 50);
      const [namesResult, eligibilityResult] = await Promise.all([
        admin.from("npb_players").select("player_id,name").in("player_id", batch),
        admin.from("npb_fantasy_position_eligibility").select("player_id,position")
          .eq("fantasy_season", season).in("player_id", batch).order("player_id").order("position"),
      ]);
      if (namesResult.error || eligibilityResult.error) {
        return response({ error: "Unable to load player information. Please retry." }, 503);
      }
      const names = new Map(namesResult.data.map(row => [row.player_id, row.name]));
      const eligible = new Map<string, Set<string>>();
      for (const row of eligibilityResult.data) {
        if (typeof row.player_id !== "string" || typeof row.position !== "string") continue;
        const list = eligible.get(row.player_id) ?? new Set<string>();
        list.add(row.position);
        eligible.set(row.player_id, list);
      }
      for (const playerId of batch) players.push({
        player_id: playerId,
        name: names.get(playerId) ?? playerId,
        positions: [...(eligible.get(playerId) ?? [])],
      });
    }

    // Re-check membership and fetch the current authoritative budget via the caller's RLS.
    const verified = await userClient.from("league_members")
      .select("id,team_name,auction_budget_total,auction_budget_remaining")
      .eq("league_id", leagueId).eq("user_id", identity.data.user.id).eq("id", teamId).maybeSingle();
    if (verified.error) return response({ error: "Unable to verify league membership." }, 503);
    if (!verified.data) return response({ error: "You are not a member of this league." }, 403);
    const payload: MyTeamData = {
      season, lineupDate: date, team: verified.data as TeamBudget, positions, ownership, lineup, players,
    };
    return response(payload);
  } catch {
    console.error("My Team request failed.");
    return response({ error: "Unable to load your team. Please retry." }, 503);
  }
}
