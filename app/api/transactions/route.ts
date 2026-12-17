import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const dynamic="force-dynamic";
export const runtime="nodejs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validPositions=new Set(["C","1B","2B","3B","SS","OF","UTIL","P"]);
const authOptions={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
class HttpError extends Error{constructor(public status:number,message:string){super(message);}}
function response(body:unknown,status=200){return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store, max-age=0",Vary:"Authorization"}});}
function fail(e:unknown){
  if(e instanceof HttpError)return response({error:e.message},e.status);
  console.error("Roster transaction request failed.");
  return response({error:"Player transaction service unavailable. Please retry."},503);
}
function parseScope(leagueId:unknown,season:unknown){
  if(typeof leagueId!=="string"||!uuid.test(leagueId)||typeof season!=="number"||!Number.isInteger(season)||season<1900||season>9999)throw new HttpError(400,"Invalid league or season.");
  return {leagueId,season};
}
async function authorize(request:Request,leagueId:string){
  const token=request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!token)throw new HttpError(401,"Sign in to manage your roster.");
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL,publicKey=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!publicKey||!serviceKey)throw new HttpError(503,"Player transaction service is not configured.");
  const userClient=createClient(url,publicKey,{auth:authOptions,global:{headers:{Authorization:`Bearer ${token}`}}});
  const auth=await userClient.auth.getUser(token);
  if(auth.error||!auth.data.user)throw new HttpError(401,"Session expired. Sign in again.");
  const userId=auth.data.user.id;
  const member=await userClient.from("league_members").select("id").eq("league_id",leagueId).eq("user_id",userId).maybeSingle();
  if(member.error)throw new HttpError(503,"Unable to verify league membership.");
  if(!member.data)throw new HttpError(403,"You are not a member of this league.");
  const teamId=member.data.id as string;
  const admin=createClient(url,serviceKey,{auth:authOptions});
  async function recheck(){
    const result=await userClient.from("league_members").select("id").eq("league_id",leagueId).eq("user_id",userId).eq("id",teamId).maybeSingle();
    if(result.error)throw new HttpError(503,"Unable to verify league membership.");
    if(!result.data)throw new HttpError(403,"You are not a member of this league.");
  }
  return {admin,userId,teamId,recheck};
}
export async function GET(request:Request){
  try{
    const q=new URL(request.url).searchParams;
    const {leagueId,season}=parseScope(q.get("league_id"),Number(q.get("season")));
    const ctx=await authorize(request,leagueId);
    const catalog=q.get("view")==="players";
    const admin=ctx.admin;
    const [room,positions,members,ownership]=await Promise.all([
      admin.from("csl_test_auction_rooms").select("status").eq("league_id",leagueId).eq("season",season).maybeSingle(),
      admin.from("csl_test_roster_positions").select("slot_count").eq("league_id",leagueId).eq("season",season),
      admin.from("league_members").select("id,team_name").eq("league_id",leagueId),
      admin.from("csl_test_player_ownership").select("player_id,team_id,acquisition_type,acquisition_price").eq("league_id",leagueId).eq("season",season).is("released_at",null),
    ]);
    if([room,positions,members,ownership].some(r=>r.error))throw new HttpError(503,"Unable to load roster availability.");
    const capacity=positions.data!.reduce((sum,row)=>sum+Number(row.slot_count),0);
    const owned=ownership.data??[];
    const mine=owned.filter(row=>row.team_id===ctx.teamId);
    const names=new Map<string,string>();
    const eligibility=new Map<string,Set<string>>();
    function addPosition(row:{player_id:string;position:string}){
      if(typeof row.player_id!=="string"||!validPositions.has(row.position))return;
      const list=eligibility.get(row.player_id)??new Set<string>();list.add(row.position);eligibility.set(row.player_id,list);
    }
    if(catalog){
      for(let offset=0;;offset+=400){
        const result=await admin.from("npb_players").select("player_id,name").order("player_id").range(offset,offset+399);
        if(result.error)throw new HttpError(503,"Unable to load player names.");
        for(const row of result.data)names.set(row.player_id,row.name);
        if(result.data.length<400)break;
      }
      for(let offset=0;;offset+=400){
        const result=await admin.from("npb_fantasy_position_eligibility").select("player_id,position").eq("fantasy_season",season).order("player_id").order("position").range(offset,offset+399);
        if(result.error)throw new HttpError(503,"Unable to load position eligibility.");
        for(const row of result.data)addPosition(row);
        if(result.data.length<400)break;
      }
    } else if(mine.length){
      const ids=mine.map(row=>row.player_id);
      const [n,e]=await Promise.all([
        admin.from("npb_players").select("player_id,name").in("player_id",ids),
        admin.from("npb_fantasy_position_eligibility").select("player_id,position").eq("fantasy_season",season).in("player_id",ids),
      ]);
      if(n.error||e.error)throw new HttpError(503,"Unable to load roster players.");
      for(const row of n.data)names.set(row.player_id,row.name);
      for(const row of e.data)addPosition(row);
    }
    const teamNames=new Map((members.data??[]).map(row=>[row.id,row.team_name]));
    const ownershipById=new Map(owned.map(row=>[row.player_id,row]));
    const players=catalog?[...eligibility].filter(([id])=>names.has(id)).map(([id,pos])=>{
      const current=ownershipById.get(id);
      return {player_id:id,name:names.get(id),positions:[...pos].sort(),owner_team_id:current?.team_id??null,owner_team_name:current?teamNames.get(current.team_id)??"League team":null};
    }).sort((a,b)=>String(a.name).localeCompare(String(b.name))||a.player_id.localeCompare(b.player_id)):[];
    const roster=mine.map(row=>({player_id:row.player_id,name:names.get(row.player_id)??row.player_id,positions:[...(eligibility.get(row.player_id)??[])].sort(),acquisition_type:row.acquisition_type,acquisition_price:row.acquisition_price}))
      .sort((a,b)=>a.name.localeCompare(b.name));
    await ctx.recheck();
    return response({auctionStatus:room.data?.status??"unconfigured",transactionsOpen:room.data?.status==="completed"&&capacity>0,teamId:ctx.teamId,rosterCapacity:capacity,roster,players});
  }catch(e){return fail(e);}
}
const safeError=/^(select a player|cannot add and drop|free-agent transactions open|league membership required|roster positions are not configured|you do not own|player has no recorded|player is already owned|roster is full|player cannot fit|lineup changes|daily lineup deadline|no npb games)/i;
function playerId(v:unknown){
  if(v===null||v===undefined)return null;
  if(typeof v!=="string"||!v.trim()||v.length>128)throw new HttpError(400,"Invalid player selection.");
  return v;
}
export async function POST(request:Request){
  try{
    const raw=await request.text();
    if(raw.length>8192)throw new HttpError(413,"Transaction request too large.");
    let input:Record<string,unknown>;
    try{input=JSON.parse(raw);}catch{throw new HttpError(400,"Invalid player transaction.");}
    if(!input||typeof input!=="object"||Array.isArray(input))throw new HttpError(400,"Invalid player transaction.");
    const {leagueId,season}=parseScope(input.league_id,input.season);
    const add=playerId(input.add_player_id),drop=playerId(input.drop_player_id);
    if(!add&&!drop)throw new HttpError(400,"Select a player to add or drop.");
    if(add&&add===drop)throw new HttpError(400,"Cannot add and drop the same player.");
    const ctx=await authorize(request,leagueId);
    const result=await ctx.admin.rpc("csl_free_agent_transaction",{p_league_id:leagueId,p_season:season,p_user_id:ctx.userId,p_add_player_id:add,p_drop_player_id:drop});
    if(result.error){
      const message=String(result.error.message??"");
      if(result.error.code==="P0001"&&safeError.test(message))throw new HttpError(/^league membership/i.test(message)?403:409,message);
      if(result.error.code==="23505")throw new HttpError(409,"Player availability has changed. Refresh and try again.");
      throw new HttpError(503,"The transaction could not be confirmed. Refresh your roster before retrying.");
    }
    if(result.data?.success!==true||result.data.team_id!==ctx.teamId)throw new HttpError(503,"The transaction could not be confirmed. Refresh your roster before retrying.");
    return response(result.data);
  }catch(e){return fail(e);}
}
