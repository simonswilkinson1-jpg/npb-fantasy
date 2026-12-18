import { randomBytes, createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^[0-9a-f]{64}$/;
const replacementPattern = /^r_[0-9a-f]{64}$/;
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function response(body: unknown, status=200) {
  return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store, max-age=0",Vary:"Authorization","Referrer-Policy":"no-referrer"}});
}
function fail(e:unknown){
  if(e instanceof HttpError)return response({error:e.message},e.status);
  console.error("Invitation service request failed.");
  return response({error:"Invitation service unavailable. Please try again."},503);
}
function hashToken(token:string){return createHash("sha256").update(token,"utf8").digest("hex");}
function requireUUID(v:unknown,label:string){
  if(typeof v!=="string"||!uuid.test(v))throw new HttpError(400,`Invalid ${label}.`);
  return v;
}
async function authorize(request:Request) {
  const token=request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!token)throw new HttpError(401,"Sign in to continue.");
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL, publicKey=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!publicKey||!serviceKey)throw new HttpError(503,"Invitation service is not configured.");
  const userClient=createClient(url,publicKey,{auth:authOptions,global:{headers:{Authorization:`Bearer ${token}`}}});
  const result=await userClient.auth.getUser(token);
  if(result.error||!result.data.user)throw new HttpError(401,"Session expired. Sign in again.");
  const user=result.data.user;
  if(!user.email||!user.email_confirmed_at||user.is_anonymous)throw new HttpError(403,"Confirm your account email before continuing.");
  const admin=createClient(url,serviceKey,{auth:authOptions});
  async function commissioner(leagueId:string){
    const [league,member]=await Promise.all([
      userClient.from("leagues").select("id,owner_limit,commissioner_id").eq("id",leagueId).maybeSingle(),
      userClient.from("league_members").select("role").eq("league_id",leagueId).eq("user_id",user.id).maybeSingle()
    ]);
    if(league.error||member.error)throw new HttpError(503,"Unable to verify commissioner access.");
    if(!league.data||league.data.commissioner_id!==user.id||member.data?.role!=="commissioner")
      throw new HttpError(403,"Only the league commissioner can manage invitations.");
    return league.data;
  }
  return {userId:user.id,admin,commissioner};
}
const safeError=/^(only the league commissioner|only the commissioner|confirm your account email|invalid replacement|replacement invitation|this replacement|this invitation is outdated|owner replacement is unavailable|replacement team|invalid invitation|invitation (has already been|has expired|not found|label is too long)|invitations are unavailable|no additional owner slots|cannot join during|you already belong|league is full|team name (is already taken|must contain))/i;
function rpcError(error:{code?:string;message?:string}|null){
  if(!error)return;
  const message=String(error.message??"");
  if(error.code==="P0001"&&safeError.test(message))throw new HttpError(/^only the commissioner/i.test(message)?403:409,message);
  if(error.code==="P0002")throw new HttpError(409,"Invitation or league is no longer available.");
  if(error.code==="23505")throw new HttpError(409,"The team name or invitation is already in use.");
  throw new HttpError(503,"The invitation action could not be confirmed. Refresh before retrying.");
}
export async function GET(request:Request){
  try{
    const leagueId=requireUUID(new URL(request.url).searchParams.get("league_id"),"league");
    const ctx=await authorize(request);
    const league=await ctx.commissioner(leagueId);
    const [invitations,members]=await Promise.all([
      ctx.admin.from("csl_league_invitations").select("id,invite_label,created_at,expires_at,redeemed_at,revoked_at").eq("league_id",leagueId).order("created_at",{ascending:false}).limit(1000),
      ctx.admin.from("league_members").select("id",{count:"exact",head:true}).eq("league_id",leagueId)
    ]);
    if(invitations.error||members.error||members.count===null)throw new HttpError(503,"Unable to load league invitations.");
    await ctx.commissioner(leagueId);
    const now=Date.now();
    const rows=invitations.data.map(row=>({...row,status:row.redeemed_at?"used":row.revoked_at?"revoked":Date.parse(row.expires_at)<=now?"expired":"pending"}));
    // Count active invitations separately, including any omitted older history.
    const pending=await ctx.admin.from("csl_league_invitations").select("id",{count:"exact",head:true}).eq("league_id",leagueId).is("redeemed_at",null).is("revoked_at",null).gt("expires_at",new Date(now).toISOString());
    if(pending.error||pending.count===null)throw new HttpError(503,"Unable to verify remaining owner slots.");
    await ctx.commissioner(leagueId);
    return response({invitations:rows,registered:members.count,ownerLimit:league.owner_limit,pending:pending.count,available:Math.max(0,league.owner_limit-members.count-pending.count)});
  }catch(e){return fail(e);}
}
export async function POST(request:Request){
  try{
    const raw=await request.text();
    if(raw.length>8192)throw new HttpError(413,"Invitation request too large.");
    let input:Record<string,unknown>;
    try{input=JSON.parse(raw);}catch{throw new HttpError(400,"Invalid invitation request.");}
    if(!input||typeof input!=="object"||Array.isArray(input))throw new HttpError(400,"Invalid invitation request.");
    const ctx=await authorize(request);
    if(input.action==="redeem"){
      const {token,team_name}=input;
      if(typeof token!=="string"||(!tokenPattern.test(token)&&!replacementPattern.test(token)))throw new HttpError(400,"Invalid invitation link.");
      if(replacementPattern.test(token)){
        const result=await ctx.admin.rpc("csl_redeem_owner_replacement",{p_token_hash:hashToken(token),p_user_id:ctx.userId});
        rpcError(result.error);
        if(result.data?.success!==true||result.data?.replacement!==true)throw new HttpError(503,"Unable to confirm replacement. Retry the same invitation.");
        return response(result.data);
      }
      if(typeof team_name!=="string"||team_name.trim().length<1||team_name.trim().length>40)throw new HttpError(400,"Team name must contain 1 to 40 characters.");
      const result=await ctx.admin.rpc("csl_redeem_league_invitation",{p_token_hash:hashToken(token),p_user_id:ctx.userId,p_team_name:team_name.trim()});
      rpcError(result.error);
      if(result.data?.success!==true)throw new HttpError(503,"Unable to confirm the registration. Retry the same invitation.");
      return response(result.data);
    }
    const leagueId=requireUUID(input.league_id,"league");
    await ctx.commissioner(leagueId);
    if(input.action==="create"){
      const label=input.label;
      if(label!=null&&(typeof label!=="string"||label.length>80))throw new HttpError(400,"Invitation label must be 80 characters or fewer.");
      const token=randomBytes(32).toString("hex");
      const result=await ctx.admin.rpc("csl_commissioner_create_invitation",{p_league_id:leagueId,p_user_id:ctx.userId,p_token_hash:hashToken(token),p_label:typeof label==="string"?label.trim():null});
      rpcError(result.error);
      if(result.data?.success!==true)throw new HttpError(503,"Unable to confirm invitation creation.");
      // The original token is returned once to the commissioner, never persisted.
      return response({success:true,invitation_id:result.data.invitation_id,label:result.data.label,expires_at:result.data.expires_at,token});
    }
    if(input.action==="revoke"){
      const invitationId=requireUUID(input.invitation_id,"invitation");
      const result=await ctx.admin.rpc("csl_commissioner_revoke_invitation",{p_league_id:leagueId,p_user_id:ctx.userId,p_invitation_id:invitationId});
      rpcError(result.error);
      if(result.data?.success!==true)throw new HttpError(503,"Unable to confirm the revocation.");
      return response({success:true,status:"revoked"});
    }
    throw new HttpError(400,"Unsupported invitation action.");
  }catch(e){return fail(e);}
}
