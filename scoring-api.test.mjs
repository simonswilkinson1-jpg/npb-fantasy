// Local API integration test. Uses a fake Supabase HTTP server, no real credentials.
// Run after: NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-build-placeholder npm run build
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const allowed = "5546fbbe-a94c-4ad2-b53c-6c1fcc5c643c";
const forbidden = "c5100000-0000-4000-8000-000000000001";
const uid = "d5100000-0000-4000-8000-000000000001";
const team = "e5100000-0000-4000-8000-000000000001";
const serviceKey = "local-service-placeholder";
let privilegedReads = 0;
let membershipChecks = 0;
let populated = false;
let revokeOnSecondCheck = false;
const mistakes = [];
const settings = { batting_rate:"OBP",saves_category:"SVH",league_timezone:"Asia/Tokyo" };

function reply(res, value, status=200) {
  res.writeHead(status, { "content-type":"application/json" });
  res.end(JSON.stringify(value));
}
const mock = createServer((req,res)=>{
  const url = new URL(req.url,"http://localhost");
  const bearer = req.headers.authorization;
  try {
    if (url.pathname === "/auth/v1/user") {
      return bearer === "Bearer valid-token"
        ? reply(res,{ id:uid, aud:"authenticated", role:"authenticated", email:"test@example.invalid" })
        : reply(res,{ message:"Invalid JWT" },401);
    }
    if (!url.pathname.startsWith("/rest/v1/")) return reply(res,{},404);
    const table = url.pathname.split("/").at(-1);
    const requestedLeague = url.searchParams.get("league_id");
    if (table === "league_members" && bearer === "Bearer valid-token") {
      assert.equal(url.searchParams.get("user_id"),"eq."+uid);
      membershipChecks++;
      if (requestedLeague !== "eq."+allowed || revokeOnSecondCheck && membershipChecks === 2) return reply(res,[]);
      return reply(res,[{id:team}]);
    }
    assert.equal(bearer,"Bearer "+serviceKey);
    assert.equal(req.method,"GET");
    privilegedReads++;
    assert.equal(requestedLeague,"eq."+allowed);
    if (table === "league_members") return reply(res,[{id:team,team_name:"Commissioner Team"}]);
    assert.equal(url.searchParams.get("season"),"eq.2027");
    if (table === "csl_test_settings") return reply(res,[settings]);
    if (table === "csl_test_scoring_periods") return reply(res,populated?[{period_number:1,period_name:"Opening Week",start_date:"2027-03-26",end_date:"2027-04-04",minimum_pitching_outs:105}]:[]);
    if (table === "csl_test_matchups") return reply(res,populated?[{week_start:"2027-03-26",home_team_id:team,away_team_id:"e5100000-0000-4000-8000-000000000002",home_wins:5,away_wins:2,ties:3,is_final:true,category_results:{HR:"A"}}]:[]);
    if (table === "csl_test_roto") return reply(res,populated?[{team_id:team,overall_rank:1,total_points:16.5,category_points:{HR:2},category_statistics:{HR:2},updated_at:"2027-04-05T00:00:00Z"}]:[]);
    throw new Error("Unexpected table "+table);
  } catch (error) {
    mistakes.push(error.message);
    return reply(res,{message:"Unexpected mock request"},500);
  }
});
mock.listen(54321,"127.0.0.1");
await once(mock,"listening");
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","3141"], {
  env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:54321",NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"local-build-placeholder",SUPABASE_SERVICE_ROLE_KEY:serviceKey},
  stdio:["ignore","ignore","inherit"],
});
const base = "http://127.0.0.1:3141/api/scoring";
const get=(league=allowed,token="valid-token")=>fetch(base+"?league_id="+league+"&season=2027",{headers:token?{Authorization:"Bearer "+token}:{}});
try{
  let ready=false;
  for(let i=0;i<60;i++){
    try{await fetch(base);ready=true;break;}catch{await delay(250);}
  }
  assert.ok(ready,"Next server started");
  assert.equal((await get(allowed,"")).status,401);
  assert.equal((await get("invalid")).status,400);
  assert.equal((await get(allowed,"bad-token")).status,401);
  assert.equal((await get(forbidden)).status,403);
  assert.equal(privilegedReads,0,"Unauthorized requests cannot read protected tables");
  console.log("PASS: unauthenticated, invalid-token, malformed and nonmember requests are blocked");

  const empty=await get();
  assert.equal(empty.status,200);
  assert.match(empty.headers.get("cache-control"),/no-store/);
  assert.match(empty.headers.get("vary"),/Authorization/i);
  const data=await empty.json();
  assert.deepEqual(data.settings,settings);
  assert.deepEqual(data.teams,[{id:team,team_name:"Commissioner Team"}]);
  assert.deepEqual(data.periods,[]);
  assert.deepEqual(data.matchups,[]);
  assert.deepEqual(data.roto,[]);
  assert.ok(!JSON.stringify(data).includes(serviceKey));
  console.log("PASS: member receives an empty season without fabricated data or service credentials");

  populated=true;
  const results=await get();
  assert.equal(results.status,200);
  const stored=await results.json();
  assert.equal(stored.periods[0].minimum_pitching_outs,105);
  assert.equal(stored.matchups[0].is_final,true);
  assert.equal(stored.roto[0].total_points,16.5);
  console.log("PASS: member receives stored calendar, matchups and roto results");

  membershipChecks=0;
  revokeOnSecondCheck=true;
  assert.equal((await get()).status,403);
  console.log("PASS: membership revoked during read blocks response");
  assert.deepEqual(mistakes,[]);
  console.log("4 API test groups passed; all requests used the local mock.");
}finally{
  next.kill();
  mock.close();
}
