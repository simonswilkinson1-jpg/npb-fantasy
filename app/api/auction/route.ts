import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { activeLot } from "../../auction-model";
import type { AuctionState, AuctionRoomState, AuctionLot, AuctionPlayer, AuctionBid, AuctionOwnership, AuctionOrder, AuctionTeam } from "../../auction-model";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const roomColumns = "status,nomination_turn,next_lot_number,minimum_bid,bid_increment,bid_seconds,late_bid_seconds,updated_at";
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Authorization" } });
}
function failure(error: unknown) {
  if (error instanceof HttpError) return response({ error: error.message }, error.status);
  console.error("Auction service request failed.");
  return response({ error: "Auction service unavailable. Please retry." }, 503);
}
function scope(leagueId: unknown, season: unknown) {
  if (typeof leagueId !== "string" || !uuid.test(leagueId) || typeof season !== "number" || !Number.isInteger(season) || season < 1900 || season > 9999)
    throw new HttpError(400, "Invalid league or season.");
  return { leagueId, season };
}
async function authorize(request: Request, leagueId: string) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Sign in to enter the auction room.");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publicKey || !serviceKey) throw new HttpError(503, "Auction service is not configured.");
  const userClient = createClient(url, publicKey, { auth: authOptions, global: { headers: { Authorization: `Bearer ${token}` } } });
  const identity = await userClient.auth.getUser(token);
  if (identity.error || !identity.data.user) throw new HttpError(401, "Session expired. Sign in again.");
  const userId = identity.data.user.id;
  const member = await userClient.from("league_members").select("id,role").eq("league_id", leagueId).eq("user_id", userId).maybeSingle();
  if (member.error) throw new HttpError(503, "Unable to verify league membership.");
  if (!member.data) throw new HttpError(403, "You are not a member of this league.");
  const league = await userClient.from("leagues").select("id,owner_limit,commissioner_id").eq("id", leagueId).maybeSingle();
  if (league.error) throw new HttpError(503, "Unable to verify league.");
  if (!league.data) throw new HttpError(403, "You are not a member of this league.");
  const admin = createClient(url, serviceKey, { auth: authOptions });
  async function recheck() {
    const verified = await userClient.from("league_members").select("id").eq("league_id", leagueId).eq("user_id", userId).eq("id", member.data!.id).maybeSingle();
    if (verified.error) throw new HttpError(503, "Unable to verify league membership.");
    if (!verified.data) throw new HttpError(403, "You are not a member of this league.");
  }
  return { admin, userId, teamId: member.data.id as string, commissioner: member.data.role === "commissioner" && league.data.commissioner_id === userId, ownerLimit: league.data.owner_limit as number, recheck };
}
async function candidates(admin: Awaited<ReturnType<typeof authorize>>["admin"], leagueId: string, season: number) {
  const entries = new Map<string, Set<string>>();
  const names = new Map<string, string>();
  const values = new Map<string, number>();
  // All player IDs remain text, retaining leading zeros.
  for (let off=0;;off+=400) {
    const result = await admin.from("npb_fantasy_position_eligibility").select("player_id,position").eq("fantasy_season",season)
      .order("player_id").order("position").range(off, off+399);
    if (result.error) throw new HttpError(503, "Unable to load draft eligibility.");
    for (const row of result.data) {
      if (typeof row.player_id !== "string" || !["C","1B","2B","3B","SS","OF","UTIL","P"].includes(row.position)) continue;
      const positions = entries.get(row.player_id) ?? new Set<string>(); positions.add(row.position); entries.set(row.player_id,positions);
    }
    if (result.data.length < 400) break;
  }
  for (let off=0;;off+=400) {
    const result = await admin.from("npb_players").select("player_id,name").order("player_id").range(off,off+399);
    if (result.error) throw new HttpError(503, "Unable to load player names.");
    for (const row of result.data) names.set(row.player_id,row.name);
    if (result.data.length < 400) break;
  }
  // Valuations are optional reference data, never used to determine a legal bid.
  for (let off=0;;off+=400) {
    const result = await admin.from("csl_test_auction_values").select("player_id,auction_value").eq("league_id",leagueId).eq("season",season).order("player_id").range(off,off+399);
    if (result.error) break;
    for (const row of result.data) if (typeof row.auction_value === "number") values.set(row.player_id,row.auction_value);
    if (result.data.length < 400) break;
  }
  return [...entries].filter(([id])=>names.has(id)).map(([id,pos]):AuctionPlayer=>({player_id:id,name:names.get(id)!,positions:[...pos].sort(),auction_value:values.get(id)??null}))
    .sort((a,b)=>a.name.localeCompare(b.name)||a.player_id.localeCompare(b.player_id));
}
async function state(ctx: Awaited<ReturnType<typeof authorize>>, leagueId: string, season: number): Promise<AuctionState> {
  const admin=ctx.admin;
  for (let attempt=0;attempt<3;attempt++) {
    const roomResult=await admin.from("csl_test_auction_rooms").select(roomColumns).eq("league_id",leagueId).eq("season",season).maybeSingle();
    if (roomResult.error) throw new HttpError(503,"Unable to load the auction room.");
    if (!roomResult.data) throw new HttpError(404,"Auction has not been configured for this league and season.");
    const room=roomResult.data as unknown as AuctionRoomState;
    const [teams,order,lots,ownership,positions]=await Promise.all([
      admin.from("league_members").select("id,team_name,role,auction_budget_total,auction_budget_remaining").eq("league_id",leagueId).order("joined_at"),
      admin.from("csl_test_auction_order").select("team_id,nomination_order").eq("league_id",leagueId).eq("season",season).order("nomination_order"),
      admin.from("csl_test_auction_lots").select("lot_number,player_id,nominator_team_id,leading_team_id,current_bid,status,deadline_at,paused_remaining_ms,closed_at").eq("league_id",leagueId).eq("season",season).order("lot_number",{ascending:false}),
      admin.from("csl_test_player_ownership").select("team_id,player_id,acquisition_price").eq("league_id",leagueId).eq("season",season).is("released_at",null),
      admin.from("csl_test_roster_positions").select("slot_count").eq("league_id",leagueId).eq("season",season)
    ]);
    if ([teams,order,lots,ownership,positions].some(r=>r.error)) throw new HttpError(503,"Unable to load auction state.");
    const allLots=lots.data as AuctionLot[];
    const current=activeLot(allLots)??allLots[0];
    let bids:AuctionBid[]=[];
    if(current){
      const result=await admin.from("csl_test_auction_bids").select("bid_number,team_id,amount,placed_at").eq("league_id",leagueId).eq("season",season).eq("lot_number",current.lot_number).order("bid_number",{ascending:false}).limit(100);
      if(result.error)throw new HttpError(503,"Unable to load bid history.");
      bids=result.data as AuctionBid[];
    }
    const playerNames:Record<string,string>={};
    // The separate catalog supplies names for roster players; this lookup covers
    // the on-block and recent-sale players even while the catalog is loading.
    const ids=[...new Set([...(current?[current.player_id]:[]),...allLots.filter(l=>l.status==="sold").slice(0,10).map(l=>l.player_id)])];
    if(ids.length) {
      const result=await admin.from("npb_players").select("player_id,name").in("player_id",ids);
      if(result.error)throw new HttpError(503,"Unable to load nominated player.");
      for(const row of result.data)playerNames[row.player_id]=row.name;
    }
    const latest=await admin.from("csl_test_auction_rooms").select("updated_at").eq("league_id",leagueId).eq("season",season).maybeSingle();
    if(latest.error||!latest.data)throw new HttpError(503,"Unable to verify auction state.");
    if(latest.data.updated_at!==room.updated_at)continue; // A bid or sale arrived mid-read; retry instead of mixing revisions.
    await ctx.recheck();
    return {room,teams:teams.data as AuctionTeam[],order:order.data as AuctionOrder[],lots:allLots,bids,ownership:ownership.data as AuctionOwnership[],
      rosterCapacity:positions.data!.reduce((sum,row)=>sum+Number(row.slot_count),0),ownerLimit:ctx.ownerLimit,myTeamId:ctx.teamId,commissioner:ctx.commissioner,serverNow:new Date().toISOString(),playerNames};
  }
  throw new HttpError(409,"Auction changed during refresh. Retrying.");
}
export async function GET(request: Request) {
  try {
    const q=new URL(request.url).searchParams;
    const {leagueId,season}=scope(q.get("league_id"),Number(q.get("season")));
    const ctx=await authorize(request,leagueId);
    if(q.get("view")==="candidates") {
      // Only a member can request a league's valuation data.
      const players=await candidates(ctx.admin,leagueId,season);
      await ctx.recheck();
      return response({players});
    }
    return response(await state(ctx,leagueId,season));
  } catch(error) { return failure(error); }
}
const allowedError=/^(auction (is not live|has already started|cannot be paused or resumed|timer state is inconsistent|state has changed)|only the commissioner|all \d+ owners must register|all teams must have|all rosters must be empty|the league must have|existing auction records|invalid nomination order|it is not your nomination turn|another player|this player has already been drafted|this auction lot is no longer open|bidding deadline has passed|you are not an auction participant|you already have the leading bid|bid does not meet|bid is below|bid exceeds maximum|team roster is full|player cannot fit|player does not exist|player has no recorded|player is already owned|team does not belong|roster positions are not configured|winning player cannot fit|winning bid does not match|insufficient remaining auction budget)/i;
const whole=(v:unknown)=>typeof v==="number"&&Number.isInteger(v)&&v>0&&v<=2147483647;
export async function POST(request:Request) {
  try {
    const raw=await request.text();
    if(raw.length>16384)throw new HttpError(413,"Auction request too large.");
    let input:Record<string,unknown>;
    try{input=JSON.parse(raw);}catch{throw new HttpError(400,"Invalid auction request.");}
    if(!input||typeof input!=="object"||Array.isArray(input))throw new HttpError(400,"Invalid auction request.");
    const {leagueId,season}=scope(input.league_id,input.season);
    const ctx=await authorize(request,leagueId);
    const {action,lot_number,amount,player_id,team_order}=input;
    const base={p_league_id:leagueId,p_season:season,p_user_id:ctx.userId};
    let result;
    if(action==="start") {
      if(!ctx.commissioner)throw new HttpError(403,"Only the commissioner can start the auction.");
      if(team_order!==undefined&&(!Array.isArray(team_order)||team_order.length>100||!team_order.every(id=>typeof id==="string"&&uuid.test(id))))throw new HttpError(400,"Invalid nomination order.");
      result=await ctx.admin.rpc("csl_auction_start",{...base,p_team_order:team_order??null});
    } else if(action==="nominate"){
      if(!whole(lot_number)||!whole(amount)||typeof player_id!=="string"||!player_id.trim()||player_id.length>128)throw new HttpError(400,"Invalid nomination.");
      result=await ctx.admin.rpc("csl_auction_nominate",{...base,p_expected_lot_number:lot_number,p_player_id:player_id,p_opening_bid:amount});
    } else if(action==="bid"){
      if(!whole(lot_number)||!whole(amount))throw new HttpError(400,"Invalid bid.");
      result=await ctx.admin.rpc("csl_auction_place_bid",{...base,p_lot_number:lot_number,p_amount:amount});
    } else if(action==="pause"||action==="resume"){
      if(!ctx.commissioner)throw new HttpError(403,"Only the commissioner can pause or resume.");
      result=await ctx.admin.rpc("csl_auction_set_paused",{...base,p_paused:action==="pause"});
    } else if(action==="settle"){
      if(!whole(lot_number))throw new HttpError(400,"Invalid auction lot.");
      await ctx.recheck();
      result=await ctx.admin.rpc("csl_auction_finalize_lot",{p_league_id:leagueId,p_season:season,p_lot_number:lot_number});
    } else throw new HttpError(400,"Unsupported auction action.");
    if(result.error){
      const message=String(result.error.message??"");
      if(result.error.code==="P0001"&&allowedError.test(message))throw new HttpError(409,message);
      if(result.error.code==="P0002")throw new HttpError(404,"Auction room or lot not found.");
      throw new HttpError(503,"Auction action could not be confirmed. Refresh before retrying.");
    }
    if(!result.data||typeof result.data!=="object")throw new HttpError(503,"Auction action could not be confirmed. Refresh before retrying.");
    return response(result.data);
  } catch(error){return failure(error);}
}
