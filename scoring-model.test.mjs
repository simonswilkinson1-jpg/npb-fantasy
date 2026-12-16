import test from "node:test";
import assert from "node:assert/strict";
import { categories, innings, formatStatistic, dateInTimezone, defaultPeriod, matchupStatus, headToHeadStandings } from "../app/scoring-model.ts";

const teams = ["Alpha","Bravo","Charlie","Delta"].map((team_name,i)=>({id:String(i+1),team_name}));
const matchup = (home_team_id,away_team_id,home_wins,away_wins,ties,is_final=true,category_results={})=>({
  week_start:"2027-03-26",home_team_id,away_team_id,home_wins,away_wins,ties,is_final,category_results
});
const periods = [
  {period_number:1,period_name:"Opening Week",start_date:"2027-03-26",end_date:"2027-04-04",minimum_pitching_outs:105},
  {period_number:2,period_name:"Regular Week",start_date:"2027-04-05",end_date:"2027-04-11",minimum_pitching_outs:75},
  {period_number:3,period_name:"Short Week",start_date:"2027-04-12",end_date:"2027-04-15",minimum_pitching_outs:45},
];
test("default category order and alternatives",()=>{
  assert.deepEqual(categories({batting_rate:"OBP",saves_category:"SVH"}),["OBP","HR","R","RBI","SB","IP","K","ERA","WHIP","SVH"]);
  assert.equal(categories({batting_rate:"AVG",saves_category:"SV"}).at(-1),"SV");
  assert.equal(categories({batting_rate:"AVG",saves_category:"SV"})[0],"AVG");
});
test("calendar supports opening, regular and short scoring periods",()=>{
  assert.equal(defaultPeriod(periods,"2027-03-10"),"2027-03-26");
  assert.equal(defaultPeriod(periods,"2027-04-04"),"2027-03-26");
  assert.equal(defaultPeriod(periods,"2027-04-05"),"2027-04-05");
  assert.equal(defaultPeriod(periods,"2027-04-13"),"2027-04-12");
  assert.equal(defaultPeriod(periods,"2027-05-01"),"2027-04-12");
  assert.equal(defaultPeriod([],"2027-05-01"),"");
});
test("Japan date boundary",()=>{
  assert.equal(dateInTimezone("Asia/Tokyo",new Date("2027-04-04T15:00:00Z")),"2027-04-05");
});
test("baseball IP formatting and unavailable statistics",()=>{
  assert.equal(innings(75),"25.0");
  assert.equal(innings(76),"25.1");
  assert.equal(formatStatistic("IP",25+2/3),"25.2");
  assert.equal(formatStatistic("ERA",0),"0.00");
  assert.equal(formatStatistic("OBP",.4),"0.400");
  assert.equal(formatStatistic("SVH",1.5),"1.5");
  assert.equal(formatStatistic("WHIP",null),"—");
});
test("scheduled, provisional and finalized matchups",()=>{
  assert.equal(matchupStatus(matchup("1","2",0,0,0,false)),"Scheduled");
  assert.equal(matchupStatus(matchup("1","2",0,0,1,false,{SB:"tie"})),"Provisional");
  assert.equal(matchupStatus(matchup("1","2",5,2,3,true)),"Final");
});
test("empty season has no fabricated ranks or percentages",()=>{
  const rows=headToHeadStandings(teams,[]);
  assert.equal(rows.length,4);
  assert.ok(rows.every(row=>row.rank===null && row.percentage===null && row.periods===0));
});
test("H2H ignores provisional and correctly reverses home and away",()=>{
  const rows=headToHeadStandings(teams,[
    matchup("1","2",5,2,3),
    matchup("3","4",9,0,1,false),
    matchup("2","1",10,0,0,false),
  ]);
  assert.deepEqual(rows.map(r=>[r.team_name,r.wins,r.losses,r.ties,r.percentage,r.rank]),[
    ["Alpha",5,2,3,.65,1],["Bravo",2,5,3,.35,2],["Charlie",0,0,0,null,null],["Delta",0,0,0,null,null]
  ]);
});
test("equal exact percentages share rank",()=>{
  const rows=headToHeadStandings(teams,[matchup("1","2",6,2,2),matchup("3","4",7,3,0)]);
  assert.deepEqual(rows.map(r=>r.rank),[1,1,3,3]);
});
test("full 12-team standings conserve category wins, losses and ties",()=>{
  const twelve=Array.from({length:12},(_,i)=>({id:String(i),team_name:`Team ${i}`}));
  const pairs=Array.from({length:6},(_,i)=>matchup(String(i),String(i+6),5,2,3));
  const rows=headToHeadStandings(twelve,pairs);
  assert.equal(rows.length,12);
  assert.equal(rows.reduce((s,r)=>s+r.wins,0),42);
  assert.equal(rows.reduce((s,r)=>s+r.losses,0),42);
  assert.equal(rows.reduce((s,r)=>s+r.ties,0),36);
  assert.ok(rows.every(r=>r.periods===1));
});
