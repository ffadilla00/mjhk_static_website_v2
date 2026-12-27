import assert from "node:assert/strict";
import fs from "node:fs";
import {countdownPresentation,resolvePrayerCalculationConfig,validatePrayerSettingsContract} from "../tv-player/assets/js/prayer-settings-contract.mjs";
import {calculatePrayerDay,calculatePrayerRows} from "../tv-player/assets/js/prayer-calculation.js";
import {createProductionPrayerScheduler,validatePilotPrayerConfig} from "../tv-player/assets/js/production-prayer-scheduler.mjs";
import {createPresentationPlayerBridge} from "../tv-player/assets/js/presentation-player-bridge.js";
import {PresentationBinder} from "../tv-player/assets/js/presentation-binding.js";
const min=60000,day={year:2026,month:12,day:21},now=new Date("2026-12-21T00:00:00+07:00");
const f=()=>({revision_id:"14",system_settings:{timezone:"Asia/Jakarta",latitude:-6.21959,longitude:106.6013784,
  prayer_calculation_config:{},ramadan_mode:"auto",hijri_adjustment_days:0,imsak_offset_minutes:10,syuruq_adjustment_minutes:0,
  syuruq_wait_minutes:10,isyraq_duration_minutes:3,forbidden_before_maghrib_minutes:3,
  jumat_prayer_end_mode:"duration",jumat_prayer_duration_minutes:10,fullscreen_adhan_threshold_minutes:2,fullscreen_iqamah_threshold_minutes:3,
  beep_adhan_count:10,beep_iqamah_count:20,beep_forbidden_count:10,beep_isyraq_count:10,beep_imsak_count:10},
  prayer_rules:["subuh","dzuhur","ashar","maghrib","isya","jumat"].map(prayer_code=>({prayer_code,enabled:true,
    time_adjustment_minutes:0,adhan_countdown_minutes:5,adhan_pause_minutes:3,iqamah_countdown_minutes:7,iqamah_pause_seconds:15,prayer_duration_minutes:10}))});
let count=0;
function test(label,fn){fn();console.log("[PASS] "+label);count++;}
function sched(c){const s=createProductionPrayerScheduler();s.setConfig(c);return s;}
test("valid full draft and exact threshold boundary, including Friday",()=>{
  const c=f(),s=c.system_settings;
  assert.equal(validatePilotPrayerConfig(c,now),true);
  for(const name of ["PRE_ADHAN","FRIDAY_PRE_ADHAN"]){
    assert.equal(countdownPresentation(name,121,s),"countdown");
    assert.equal(countdownPresentation(name,120,s),"urgent");
  }
  assert.equal(countdownPresentation("IQAMAH_COUNTDOWN",181,s),"countdown");
  assert.equal(countdownPresentation("IQAMAH_COUNTDOWN",180,s),"urgent");
  assert.equal(countdownPresentation("ADHAN",1,s),"dedicated");
});
test("threshold zero retains full countdown without urgency; maximum marks whole countdown",()=>{
  const c=f().system_settings;c.fullscreen_adhan_threshold_minutes=0;
  assert.equal(countdownPresentation("PRE_ADHAN",1,c),"countdown");
  c.fullscreen_adhan_threshold_minutes=30;assert.equal(countdownPresentation("PRE_ADHAN",1800,c),"urgent");
});
test("wall clock stage and beep invariant across threshold, Maghrib warning persists",()=>{
  const c=f(),s=sched(c),at=calculatePrayerDay(c,day).times.maghrib;
  let frame=s.tick(at-181000);assert.equal(frame.state,"PRE_ADHAN");assert.equal(frame.presentation,"countdown");assert.equal(frame.forbiddenWarning,false);
  frame=s.tick(at-180000);assert.equal(frame.state,"PRE_ADHAN");assert.equal(frame.forbiddenWarning,true);assert.equal(frame.cue,"forbidden");
  frame=s.tick(at-121000);assert.equal(frame.presentation,"countdown");
  frame=s.tick(at-120000);assert.equal(frame.state,"PRE_ADHAN");assert.equal(frame.presentation,"urgent");assert.equal(frame.forbiddenWarning,true);assert.equal(frame.cue,null);
  frame=s.tick(at-1000);assert.equal(frame.presentation,"urgent");
  frame=s.tick(at);assert.equal(frame.state,"ADHAN");assert.equal(frame.presentation,"dedicated");assert.equal(frame.cue,"adhan");
  frame=s.tick(at+3*min);assert.equal(frame.state,"IQAMAH_COUNTDOWN");assert.equal(frame.presentation,"countdown");
  frame=s.tick(at+7*min);assert.equal(frame.presentation,"urgent");
});
test("threshold revision pinned until prayer finishes",()=>{
  const c=f(),s=sched(c),at=calculatePrayerDay(c,day).times.ashar;
  assert.equal(s.tick(at-240000).presentation,"countdown");
  const next=f();next.revision_id="15";next.system_settings.fullscreen_adhan_threshold_minutes=30;
  s.setConfig(next);
  assert.equal(s.tick(at-180000).presentation,"countdown");assert.equal(s.tick(at-120000).revisionId,"14");
  assert.equal(s.tick(at+25*min).revisionId,"15");
});
test("valid calculation aliases; explicit offsets take precedence",()=>{
  const v=resolvePrayerCalculationConfig({method:"custom",fajr_angle:19,fajrAngle:19,ishaAngle:17,asr_factor:2,imsak_offset_minutes:2},{imsak_offset_minutes:10});
  assert.deepEqual([v.fajrAngle,v.ishaAngle,v.asrFactor,v.imsakOffsetMinutes],[19,17,2,10]);
});
test("reject unknown method, keys, malformed value, conflicting aliases; no fallback in production",()=>{
  for(const json of [{method:"unknown"},{fajr_angle:"wrong"},{isha_angle:null},{asr_factor:3},{fajr_angle:19,fajrAngle:20},{typo:20},[],null]){
    const c=f();c.system_settings.prayer_calculation_config=json;
    assert.throws(()=>validatePilotPrayerConfig(c,now));
    assert.deepEqual(calculatePrayerRows(c,now,null,{strict:true}),[]);
  }
});
test("reject invalid time, thresholds, global values, duplicate rule and overlaps",()=>{
  for(const mut of [c=>c.system_settings.timezone="invalid/zone",c=>c.system_settings.latitude="",c=>c.system_settings.fullscreen_adhan_threshold_minutes=31,c=>c.system_settings.fullscreen_iqamah_threshold_minutes=-1,c=>c.system_settings.beep_adhan_count=61,c=>c.prayer_rules.push(c.prayer_rules[0]),c=>{const r=c.prayer_rules.find(r=>r.prayer_code==="maghrib");r.adhan_pause_minutes=60;r.iqamah_countdown_minutes=60;r.prayer_duration_minutes=60;}]){
    const c=f();mut(c);assert.throws(()=>validatePilotPrayerConfig(c,now));
  }
});
test("manual Friday allowed as CMS draft but cannot promote automatic pilot",()=>{
  const c=f();c.system_settings.jumat_prayer_end_mode="manual";c.system_settings.jumat_prayer_duration_minutes=null;
  assert.throws(()=>validatePilotPrayerConfig(c,now),/Jumat aktif/);
  assert.equal(validatePilotPrayerConfig(c,now,{requireFridayAutomatic:false}),true);
});
test("adjustment shifts exact minute in both display and timeline",()=>{
  const c=f(),before=calculatePrayerDay(c,day).times.ashar;
  const next=f();next.prayer_rules.find(r=>r.prayer_code==="ashar").time_adjustment_minutes=7;
  const after=calculatePrayerDay(next,day).times.ashar;
  assert.equal(after-before,7*min);
  assert.equal(sched(next).tick(after).state,"ADHAN");
});
class Node{
  constructor(){this.dataset={};this.style={};this.children=[];this.hidden=false;this.textContent="";this.scrollWidth=1000;}
  replaceChildren(...n){this.children=n;}
  append(...n){this.children.push(...n);}
  setAttribute(){}
}
globalThis.document={createElement:()=>new Node()};
test("fullscreen countdown uses operational-state heartbeat, no slide, ticker fallback without leaking NORMAL scope",()=>{
  const root=new Node(),stage=new Node(),runningText=new Node();
  const config=Object.freeze({revision_id:"r",playlist_items:[],running_text:[
    {id:"1",enabled:true,state_scope:["NORMAL"],priority:1,text:"Normal only"},
    {id:"2",enabled:true,state_scope:["PRE_ADHAN"],priority:1,text:"Persiapan CMS"},
  ]});
  const binder=new PresentationBinder({root,stage,runningText,nowProvider:()=>now,mediaResolver:{clear(){}}});
  binder.setConfig(config);
  binder.setPresentationState("PRE_ADHAN",{countdownTicker:true});
  assert.equal(runningText.textContent,"Persiapan CMS");assert.equal(binder.meta().state,"PRE_ADHAN");assert.equal(binder.meta().content_id,null);
  binder.setPresentationState("IQAMAH_COUNTDOWN",{countdownTicker:true});
  assert.equal(runningText.hidden,false);assert.match(runningText.textContent,/shaf/);assert.ok(!runningText.textContent.includes("Normal only"));
  binder.setPresentationState("SALAT");assert.equal(runningText.hidden,true);assert.equal(binder.meta().state,"SALAT");
  binder.setPresentationState("NORMAL");assert.equal(runningText.textContent,"Normal only");binder.stop();
});
test("invalid candidate rejected before any presentation mount or state mutation",()=>{
  const nodes=Object.fromEntries(["#tvStage","#normalContent","#runningText"].map(id=>[id,new Node()]));
  globalThis.document.querySelector=id=>nodes[id];
  const bridge=createPresentationPlayerBridge({validateCandidate:config=>validatePilotPrayerConfig(config,now)});
  const bad=f();bad.system_settings.fullscreen_adhan_threshold_minutes=31;
  assert.throws(()=>bridge.applyPresentationConfig(bad,{candidate:true}),/fullscreen_adhan_threshold_minutes/);
  assert.equal(bridge.getSafeMeta().ready,false);
  assert.deepEqual(nodes["#tvStage"].dataset,{});
});
test("candidate validation occurs before binder update; CMS checks before writes; fullscreen and ticker policy wired",()=>{
  const read=p=>fs.readFileSync(p,"utf8");
  const bridge=read("tv-player/assets/js/presentation-player-bridge.js");
  assert.ok(bridge.indexOf("if (candidate) validateCandidate")<bridge.indexOf("activeBinder.setConfig"));
  assert.match(read("tv-player/assets/js/revision-sync-startup-dependencies.js"),/applyPresentationConfig\(prepared.presentation, \{candidate:true\}\)/);
  const cms=read("admin/tv-prayer-settings.js");
  assert.ok(cms.indexOf("await validateDraft(payload")<cms.indexOf('db.rpc("tv_admin_m2b33b2_prayer_global"'));
  assert.ok(cms.indexOf("await validateDraft(state.systemSettings")<cms.indexOf('db.rpc("tv_admin_m2b33b2_prayer_rules"'));
  assert.match(cms,/validatePilotPrayerConfig\(config,now\)/);
  const css=read("tv-player/assets/css/presentation-player-bridge.css");
  assert.match(css,/data-countdown-presentation="urgent"\] #tvBody \{display:block!important;height:1000px!important;/);
  assert.match(css,/data-countdown-presentation="urgent"\] .countdown-box/);
  assert.match(read("tv-player/assets/js/player.js"),/countdownTicker:scheduleActive/);
});
console.log("SUMMARY M2-B3.2 PASS="+count+" FAIL=0");
