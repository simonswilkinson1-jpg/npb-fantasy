import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const validPositions = new Set(["C","1B","2B","3B","SS","OF","UTIL","P"]);
class HttpError extends Error { constructor(public status:number, message:string) { super(message); } }
function response(body:unknown, status=200) {
  return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store, max-age=0",Vary:"Authorization","Referrer-Policy":"no-referrer"}});
}
function fail(e:unknown) {
  if(e instanceof HttpError)return response({error:e.message},e.status);
  console.error("Commissioner request failed.");
  return response({error:"Commissioner service unavailable. Please refresh."},503);
}
function id(v:unknown,label:string) { if(typeof v!=="string"||!uuid.test(v))throw new HttpError(400,`Invalid ${label}.`);return v; }
function scope(league:unknown,season:unknown) {
  const leagueId=id(league,"league");
  if(typeof season!=="number"||!Number.isInteger(season)||season<1900||season>9999)throw new HttpError(400,"Invalid season.");
  return {leagueId,season};
}
function reason(v:unknown) {
  if(typeof v!=="string"||v.trim().length<3||v.trim().length>250)throw new HttpError(400,"Reason must contain 3 to 250 characters.");
  return v.trim();
}
async function authorize(request:Request,leagueId:string) {
  const token=request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!token)throw new HttpError(401,"Sign in to access commissioner tools.");
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, pub=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!pub||!secret)throw new HttpError(503,"Commissioner service is not configured.");
  const client=createClient(url,pub,{auth:authOptions,global:{headers:{Authorization:`Bearer ${token}`}}});
  const auth=await client.auth.getUser(token);
  if(auth.error||!auth.data.user)throw new HttpError(401,"Session expired. Sign in again.");
  const user=auth.data.user;
  if(!user.email||!user.email_confirmed_at||user.is_anonymous)throw new HttpError(403,"Confirm your account email.");
  async function recheck(){
    const [league,member]=await Promise.all([
      client.from("leagues").select("id,owner_limit,commissioner_id").eq("id",leagueId).maybeSingle(),
      client.from("league_members").select("id,role").eq("league_id",leagueId).eq("user_id",user.id).maybeSingle()
    ]);
    if(league.error||member.error)throw new HttpError(503,"Unable to verify commissioner access.");
    if(!league.data||league.data.commissioner_id!==user.id||member.data?.role!=="commissioner")throw new HttpError(403,"Only the league commissioner can use these tools.");
    return {ownerLimit:league.data.owner_limit as number,teamId:member.data.id as string};
  }
  const membership=await recheck();
  const admin=createClient(url,secret,{auth:authOptions});
  return {admin,userId:user.id,recheck,...membership};
}
type Owned={id:number;team_id:string;player_id:string;acquisition_type:string;acquisition_price:number|null;acquired_at:string;released_at:string|null;release_reason:string|null};
const ownershipColumns="id,team_id,player_id,acquisition_type,acquisition_price,acquired_at,released_at,release_reason";
export async function GET(request:Request){
  try{
    const q=new URL(request.url).searchParams;
    const {leagueId,season}=scope(q.get("league_id"),Number(q.get("season")));
    const ctx=await authorize(request,leagueId), a=ctx.admin;
    const start=`${season}-01-01`,end=`${season}-12-31`;
    const [teams,room,roster,positions,periods,matchups,roto,locks,verified,settings,audit,replacements,acquisitions,releases,kasdinPenalties]=await Promise.all([
      a.from("league_members").select("id,user_id,team_name,role,auction_budget_remaining,auction_budget_total").eq("league_id",leagueId).order("team_name"),
      a.from("csl_test_auction_rooms").select("status").eq("league_id",leagueId).eq("season",season).maybeSingle(),
      a.from("csl_test_player_ownership").select(ownershipColumns).eq("league_id",leagueId).eq("season",season).is("released_at",null),
      a.from("csl_test_roster_positions").select("slot_count").eq("league_id",leagueId).eq("season",season),
      a.from("csl_test_scoring_periods").select("period_number,period_name,start_date,end_date,minimum_pitching_outs,maximum_acquisitions").eq("league_id",leagueId).eq("season",season).order("start_date"),
      a.from("csl_test_matchups").select("home_team_id",{count:"exact",head:true}).eq("league_id",leagueId).eq("season",season),
      a.from("csl_test_roto").select("team_id",{count:"exact",head:true}).eq("league_id",leagueId).eq("season",season),
      a.from("csl_test_lineup_locks").select("game_date",{count:"exact",head:true}).gte("game_date",start).lte("game_date",end),
      a.from("csl_test_lineup_locks").select("game_date,schedule_verified,expected_games").gte("game_date",start).lte("game_date",end).eq("schedule_verified",true),
      a.from("csl_test_settings").select("season,minimum_weekly_outs").eq("league_id",leagueId).eq("season",season).maybeSingle(),
      a.from("csl_commissioner_audit").select("id,season,actor_user_id,target_team_id,action,reason,before_state,after_state,created_at").eq("league_id",leagueId).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(100),
      a.from("csl_owner_replacement_invites").select("id,team_id,recipient_email,created_at,expires_at,redeemed_at,revoked_at").eq("league_id",leagueId).order("created_at",{ascending:false}).limit(100),
      a.from("csl_test_player_ownership").select(ownershipColumns).eq("league_id",leagueId).eq("season",season).order("acquired_at",{ascending:false}).limit(50),
      a.from("csl_test_player_ownership").select(ownershipColumns).eq("league_id",leagueId).eq("season",season).not("released_at","is",null).order("released_at",{ascending:false}).limit(50),
      a.from("csl_kasdin_penalties").select("week_start,team_id,points,reason,updated_at").eq("league_id",leagueId).eq("season",season).order("week_start")
    ]);
    if([teams,room,roster,positions,periods,matchups,roto,locks,verified,settings,audit,replacements,acquisitions,releases].some(r=>r.error))throw new HttpError(503,"Unable to load commissioner dashboard.");
    if(matchups.count===null||roto.count===null||locks.count===null)throw new HttpError(503,"Unable to verify season readiness.");
    const members=teams.data??[], owned=(roster.data??[]) as Owned[];
    const names=new Map<string,string>(), eligibility=new Map<string,Set<string>>();
    for(let offset=0;;offset+=400){
      const result=await a.from("npb_players").select("player_id,name").order("player_id").range(offset,offset+399);
      if(result.error)throw new HttpError(503,"Unable to load player names.");
      for(const r of result.data)names.set(r.player_id,r.name);
      if(result.data.length<400)break;
    }
    for(let offset=0;;offset+=400){
      const result=await a.from("npb_fantasy_position_eligibility").select("player_id,position").eq("fantasy_season",season)
        .order("player_id").order("position").range(offset,offset+399);
      if(result.error)throw new HttpError(503,"Unable to load player eligibility.");
      for(const r of result.data){
        if(typeof r.player_id!=="string"||!validPositions.has(r.position))continue;
        const set=eligibility.get(r.player_id)??new Set<string>();set.add(r.position);eligibility.set(r.player_id,set);
      }
      if(result.data.length<400)break;
    }
    const active=new Map(owned.map(r=>[r.player_id,r.team_id]));
    const free=[...eligibility].filter(([pid])=>names.has(pid)&&!active.has(pid)).map(([pid,pos])=>({player_id:pid,name:names.get(pid)!,positions:[...pos].sort()})).sort((a,b)=>a.name.localeCompare(b.name));
    const rosters=owned.map(r=>({...r,name:names.get(r.player_id)??r.player_id,positions:[...(eligibility.get(r.player_id)??[])].sort()})).sort((a,b)=>a.name.localeCompare(b.name));
    const now=Date.now();
    const history=[...(acquisitions.data??[]).map(r=>({...r,event:"acquired",date:r.acquired_at})),...(releases.data??[]).map(r=>({...r,event:"released",date:r.released_at}))]
      .sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(r=>({id:r.id,team_id:r.team_id,player_id:r.player_id,name:names.get(r.player_id)??r.player_id,event:r.event,date:r.date,
        method:r.event==="acquired"?r.acquisition_type:r.release_reason,price:r.event==="acquired"?r.acquisition_price:null}));
    const periodRows=periods.data??[];
    const verifiedRows=verified.data??[];
    const verifiedDates=new Set(verifiedRows.map(r=>r.game_date));
    const daysInCalendar=periodRows.reduce((n,r)=>n+Math.round((Date.parse(r.end_date)-Date.parse(r.start_date))/86400000)+1,0);
    const calendarVerifiedDays=verifiedRows.filter(r=>periodRows.some(p=>r.game_date>=p.start_date&&r.game_date<=p.end_date)).length;
    await ctx.recheck();
    return response({
      commissionerTeamId:ctx.teamId,ownerLimit:ctx.ownerLimit,auctionStatus:room.data?.status??"unconfigured",
      rosterCapacity:positions.data!.reduce((n,r)=>n+Number(r.slot_count),0),seasonConfigured:!!settings.data,
      minimumWeeklyOuts:settings.data?.minimum_weekly_outs??75,
      teams:members.map(({user_id,...r})=>r),rosters,freePlayers:free,periods:periodRows,
      matchupCount:matchups.count,rotoCount:roto.count,lockDates:locks.count,
      verifiedDates:verifiedDates.size,scheduledGameDates:verifiedRows.filter(r=>r.expected_games>0).length,daysInCalendar,calendarVerifiedDays,
      replacements:(replacements.data??[]).map(r=>({...r,status:r.redeemed_at?"used":r.revoked_at?"revoked":Date.parse(r.expires_at)<=now?"expired":"pending"})),
      audit:(audit.data??[]).map(r=>({...r,actorLabel:members.find(m=>m.user_id===r.actor_user_id)?.team_name??"Former or replacement owner"})),
      history,kasdinPenaltiesAvailable:!kasdinPenalties.error,kasdinPenalties:kasdinPenalties.error?[]:(kasdinPenalties.data??[])
    });
  }catch(e){return fail(e);}
}
const safeError=/^(only the league commissioner|only the commissioner|reason must|team name|team not found|select a player|selected ownership|cannot add and drop|roster corrections|roster positions|player has no|player is already|player cannot fit|invalid scoring|scoring calendar|each period|cannot replace calendar|league settings|invalid scoring period|gap or overlap|full league membership|matchup schedule already|enter a valid replacement|invalid replacement|owner replacement is unavailable|select a noncommissioner|an active replacement|replacement invitation|this replacement|this invitation is outdated|you already belong|no additional owner slots|select a configured scoring period|lineup changes|daily lineup deadline|no npb games)/i;
export async function POST(request:Request){
  try{
    const raw=await request.text();if(raw.length>300000)throw new HttpError(413,"Commissioner request too large.");
    let data:Record<string,unknown>;try{data=JSON.parse(raw);}catch{throw new HttpError(400,"Invalid request.");}
    if(!data||typeof data!=="object"||Array.isArray(data))throw new HttpError(400,"Invalid request.");
    const {leagueId,season}=scope(data.league_id,data.season);
    const ctx=await authorize(request,leagueId);
    const base={p_league_id:leagueId,p_user_id:ctx.userId,p_reason:reason(data.reason)};
    let result, token:string|undefined;
    switch(data.action){
      case "rename_team": {
        const name=data.team_name;
        if(typeof name!=="string"||!name.trim()||name.trim().length>40)throw new HttpError(400,"Team name must contain 1 to 40 characters.");
        result=await ctx.admin.rpc("csl_commissioner_rename_team",{...base,p_team_id:id(data.team_id,"team"),p_team_name:name.trim()});break;
      }
      case "correct_roster": {
        const add=data.add_player_id??null,drop=data.drop_ownership_id??null;
        if(add!==null&&(typeof add!=="string"||!add.trim()||add.length>128))throw new HttpError(400,"Invalid player.");
        if(drop!==null&&(typeof drop!=="number"||!Number.isSafeInteger(drop)||drop<=0))throw new HttpError(400,"Invalid ownership record.");
        if(add===null&&drop===null)throw new HttpError(400,"Select a player to add or drop.");
        result=await ctx.admin.rpc("csl_commissioner_correct_roster",{...base,p_season:season,p_team_id:id(data.team_id,"team"),p_add_player_id:add,p_drop_ownership_id:drop});break;
      }
      case "save_calendar": {
        const list=data.periods;
        if(!Array.isArray(list)||list.length<1||list.length>366||list.some(p=>!p||typeof p!=="object"||
          typeof p.period_name!=="string"||!p.period_name.trim()||p.period_name.length>80||
          typeof p.start_date!=="string"||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(p.start_date)||
          typeof p.end_date!=="string"||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(p.end_date)||
          !Number.isInteger(p.minimum_pitching_outs)||p.minimum_pitching_outs<0||p.minimum_pitching_outs>2147483647||
          (p.maximum_acquisitions!=null)))throw new HttpError(400,"Each period needs valid dates, a name, integer minimum outs and unlimited acquisitions.");
        const periods=list.map(p=>({period_name:p.period_name.trim(),start_date:p.start_date,end_date:p.end_date,minimum_pitching_outs:p.minimum_pitching_outs,maximum_acquisitions:null}));
        result=await ctx.admin.rpc("csl_commissioner_save_calendar",{...base,p_season:season,p_periods:periods});break;
      }
      case "generate_matchups":
        result=await ctx.admin.rpc("csl_commissioner_generate_matchups",{...base,p_season:season});break;
      case "set_kasdin_penalty":
      case "clear_kasdin_penalty": {
        if(typeof data.week_start!=="string"||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(data.week_start)||!data.week_start.startsWith(String(season)+"-"))
          throw new HttpError(400,"Select a configured scoring period.");
        result=await ctx.admin.rpc("csl_commissioner_set_kasdin_penalty",{...base,p_season:season,p_week_start:data.week_start,
          p_team_id:data.action==="clear_kasdin_penalty"?null:id(data.team_id,"team")});break;
      }
      case "create_replacement": {
        const email=data.recipient_email;
        if(typeof email!=="string"||email.trim().length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email.trim()))throw new HttpError(400,"Enter a valid replacement owner email.");
        token="r_"+randomBytes(32).toString("hex");
        result=await ctx.admin.rpc("csl_create_owner_replacement",{...base,p_team_id:id(data.team_id,"team"),p_recipient_email:email.trim().toLowerCase(),p_token_hash:createHash("sha256").update(token).digest("hex")});break;
      }
      case "revoke_replacement":
        result=await ctx.admin.rpc("csl_revoke_owner_replacement",{...base,p_invitation_id:id(data.invitation_id,"invitation")});break;
      default:throw new HttpError(400,"Unsupported commissioner action.");
    }
    if(result!.error){
      const message=String(result!.error.message??"");
      if(result!.error.code==="P0001"&&safeError.test(message))throw new HttpError(/^only the/i.test(message)?403:409,message);
      if(["23505","22007","22008","22P02","23514"].includes(result!.error.code??""))throw new HttpError(409,"The requested change conflicts with current league rules or data. Review and retry.");
      throw new HttpError(503,"Commissioner action could not be confirmed. Refresh before retrying.");
    }
    if(result!.data?.success!==true)throw new HttpError(503,"Commissioner action could not be confirmed. Refresh before retrying.");
    return response(token?{...result!.data,token}:result!.data);
  }catch(e){return fail(e);}
}
