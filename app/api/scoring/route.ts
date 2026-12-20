import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { kasdinHistory, dateInTimezone } from "../../scoring-model";
import type { LivePeriod, DailyTeam, KasdinPenalty, KasdinRow, Matchup, Period, RotoRow, ScoringSettings, Team } from "../../scoring-model";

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
  if (!token) return response({ error: "Sign in to view scoring." }, 401);
  const query = new URL(request.url).searchParams;
  const leagueId = query.get("league_id") ?? "";
  const seasonText = query.get("season") ?? "";
  const season = Number(seasonText);
  const liveView = query.get("view")==="live";
  const liveDetailView = query.get("view")==="live-detail";
  // Explicit read-only rehearsal scope. Real league members may inspect only
  // the isolated synthetic league/season; ordinary requests stay unchanged.
  const preseason = query.get("preseason")==="1";
  const previewDate = query.get("preview_date");
  const testLeague = "c5100000-0000-4000-8000-000000002026";
  const realLeague = "5546fbbe-a94c-4ad2-b53c-6c1fcc5c643c";
  if ((preseason && (leagueId!==testLeague || seasonText!=="2026")) ||
      (previewDate!==null && (!preseason || !liveDetailView ||
        !["2026-12-06","2026-12-13"].includes(previewDate))) ||
      (preseason && liveDetailView && previewDate===null)) {
    return response({error:"Invalid preseason preview scope."},400);
  }
  const membershipLeagueId = preseason ? realLeague : leagueId;
  if (!uuid.test(leagueId) || !/^\d{4}$/.test(seasonText) || season < 1900) {
    return response({ error: "Invalid league or season." }, 400);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publicKey || !serviceKey) {
    return response({ error: "Scoring service is not configured." }, 503);
  }

  try {
    // Authenticate with Supabase, not with a user ID supplied by the browser.
    const userClient = createClient(url, publicKey, {
      auth: authOptions,
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const identity = await userClient.auth.getUser(token);
    if (identity.error || !identity.data.user) {
      return response({ error: "Your session has expired. Sign in again." }, 401);
    }
    // Existing membership RLS also applies here. No service-role queries occur
    // until the authenticated user has a membership in this exact league.
    const membership = await userClient.from("league_members").select("id")
      .eq("league_id", membershipLeagueId).eq("user_id", identity.data.user.id).maybeSingle();
    if (membership.error) return response({ error: "Unable to verify league membership." }, 503);
    if (!membership.data) return response({ error: "You are not a member of this league." }, 403);

    // This client lives only in this server route; the key is never returned.
    const admin = createClient(url, serviceKey, { auth: authOptions });
    if(liveDetailView){
      const week=query.get("week_start")??"",home=query.get("home_team_id")??"";
      if(!/^\d{4}-\d{2}-\d{2}$/.test(week)||!uuid.test(home)||!week.startsWith(seasonText+"-"))
        return response({error:"Invalid matchup or scoring period."},400);
      const result=await admin.from("csl_live_scoring_periods")
        .select("week_start,through_date,is_final,team_statistics,matchups,updated_at,daily_players")
        .eq("league_id",leagueId).eq("season",season).eq("week_start",week).maybeSingle();
      if(result.error)return response({error:"Unable to load daily scoring. Please retry."},503);
      if(!result.data)return response({error:"No daily scoring has been published for this period."},404);
      const row=result.data as LivePeriod&{daily_players:Record<string,Record<string,DailyTeam>>};
      const matchup=row.matchups.find(m=>m.home_team_id===home);
      if(!matchup)return response({error:"Matchup not found."},404);
      const ids=[matchup.home_team_id,matchup.away_team_id];
      const today=previewDate??dateInTimezone("Asia/Tokyo");
      if(preseason && (today<row.week_start || today!==row.through_date))
        return response({error:"Preview date does not match the stored period."},400);
      const current=row.daily_players[today];
      const daily=current?{[today]:Object.fromEntries(ids.filter(id=>current[id]).map(id=>[id,current[id]]))}:{};
      const players=[...new Set(Object.values(daily).flatMap(t=>Object.values(t).flatMap(day=>day.players.map(p=>p.player_id))))];
      const playerNames:Record<string,string>={};
      for(let offset=0;offset<players.length;offset+=100){
        const names=await admin.from("npb_players").select("player_id,name").in("player_id",players.slice(offset,offset+100));
        if(names.error)return response({error:"Unable to load player names. Please retry."},503);
        for(const player of names.data??[])playerNames[player.player_id]=player.name;
      }
      const stillMember=await userClient.from("league_members").select("id")
        .eq("league_id",membershipLeagueId).eq("user_id",identity.data.user.id).maybeSingle();
      if(stillMember.error)return response({error:"Unable to verify league membership."},503);
      if(!stillMember.data)return response({error:"You are not a member of this league."},403);
      return response({week_start:row.week_start,through_date:row.through_date,is_final:row.is_final,updated_at:row.updated_at,
        matchups:[matchup],team_statistics:Object.fromEntries(ids.map(id=>[id,row.team_statistics[id]])),
        daily_players:daily,player_names:playerNames});
    }
    const [settings, teams, periods, roto] = await Promise.all([
      admin.from("csl_test_settings").select("batting_rate,saves_category,league_timezone")
        .eq("league_id", leagueId).eq("season", season).maybeSingle(),
      admin.from("league_members").select("id,team_name").eq("league_id", leagueId).order("team_name"),
      admin.from("csl_test_scoring_periods")
        .select("period_number,period_name,start_date,end_date,minimum_pitching_outs")
        .eq("league_id", leagueId).eq("season", season).order("start_date"),
      liveView ? Promise.resolve({data:[],error:null}) : admin.from("csl_test_roto")
        .select("team_id,overall_rank,total_points,category_points,category_statistics,updated_at")
        .eq("league_id", leagueId).eq("season", season).order("overall_rank").order("team_id"),
    ]);
    if (settings.error || teams.error || periods.error || roto.error) {
      console.error("Scoring lookup failed.");
      return response({ error: "Unable to load scoring data. Please retry." }, 503);
    }

    // Avoid Supabase's default row cap; order by the complete season-scoped key.
    const matchups: Matchup[] = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const result = await admin.from("csl_test_matchups")
        .select("week_start,home_team_id,away_team_id,home_wins,away_wins,ties,is_final,category_results")
        .eq("league_id", leagueId).eq("season", season)
        .order("week_start").order("home_team_id").range(offset, offset + pageSize - 1);
      if (result.error) return response({ error: "Unable to load matchups. Please retry." }, 503);
      const page = result.data as Matchup[];
      matchups.push(...page);
      if (page.length < pageSize) break;
    }

    if (liveView) {
      const live = await admin.from("csl_live_scoring_periods")
        .select("week_start,through_date,is_final,team_statistics,matchups,updated_at")
        .eq("league_id",leagueId).eq("season",season).order("week_start");
      const stillMember = await userClient.from("league_members").select("id")
        .eq("league_id", membershipLeagueId).eq("user_id", identity.data.user.id).maybeSingle();
      if (stillMember.error) return response({error:"Unable to verify league membership."},503);
      if (!stillMember.data) return response({error:"You are not a member of this league."},403);
      return response({season,settings:settings.data as ScoringSettings|null,teams:teams.data as Team[],
        periods:periods.data as Period[],matchups,live:live.error?[]:live.data as LivePeriod[],
        liveAvailable:!live.error,viewer_team_id:preseason?"":stillMember.data.id});
    }

    // The index is an optional read-only historical dataset. An unavailable
    // index must not break the existing H2H and rotisserie views.
    let kasdinAvailable = true;
    const kasdin: KasdinRow[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const result = await admin.from("csl_kasdin_index")
        .select("week_start,through_date,team_id,category_statistics,category_ranks,total_rank,overall_rank")
        .eq("league_id", leagueId).eq("season", season)
        .order("week_start").order("team_id").range(offset, offset + pageSize - 1);
      if (result.error) { kasdinAvailable = false; kasdin.length = 0; break; }
      const page = result.data as KasdinRow[];
      kasdin.push(...page);
      if (page.length < pageSize) break;
    }

    const penaltyResult = await admin.from("csl_kasdin_penalties").select("week_start,team_id,points")
      .eq("league_id",leagueId).eq("season",season).order("week_start");
    if (penaltyResult.error) { kasdinAvailable=false; kasdin.length=0; }
    const kasdinPenalties = kasdinAvailable ? penaltyResult.data as KasdinPenalty[] : [];

    // Recheck membership in case it was removed while reading results.
    const stillMember = await userClient.from("league_members").select("id")
      .eq("league_id", membershipLeagueId).eq("user_id", identity.data.user.id).maybeSingle();
    if (stillMember.error) return response({ error: "Unable to verify league membership." }, 503);
    if (!stillMember.data) return response({ error: "You are not a member of this league." }, 403);
    return response({
      season,
      settings: settings.data as ScoringSettings | null,
      teams: teams.data as Team[],
      periods: periods.data as Period[],
      matchups,
      roto: roto.data as RotoRow[],
      kasdin: kasdinHistory(kasdin, kasdinPenalties), kasdinAvailable,
    });
  } catch {
    console.error("Scoring request failed.");
    return response({ error: "Unable to load scoring data. Please retry." }, 503);
  }
}
