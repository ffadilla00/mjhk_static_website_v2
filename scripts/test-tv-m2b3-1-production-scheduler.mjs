import assert from "node:assert/strict";
import fs from "node:fs";
import { calculatePrayerDay, calculatePrayerRows, prayerDateParts, resolveRamadanMode, formatHijriDate } from "../tv-player/assets/js/prayer-calculation.js";
import { buildPrayerWindows, createProductionPrayerScheduler, isPilotScheduleEnabled } from "../tv-player/assets/js/production-prayer-scheduler.mjs";
import { createRuntimeBeepController } from "../tv-player/assets/js/runtime-beep.mjs";

const min=60000, sec=1000;
const day = {year:2026,month:12,day:20};
const time = new Date("2026-12-20T00:00:00+07:00");
const fixture = () => ({
  revision_id:"rev14", pilot_schedule_eligible:true,
  system_settings:{timezone:"Asia/Jakarta", latitude:-6.21959,longitude:106.6013784,
    prayer_calculation_config:{}, ramadan_mode:"auto", hijri_adjustment_days:0,
    imsak_offset_minutes:10,syuruq_adjustment_minutes:0,syuruq_wait_minutes:10,isyraq_duration_minutes:3,
    forbidden_before_maghrib_minutes:3,jumat_prayer_end_mode:"duration",jumat_prayer_duration_minutes:10,beep_adhan_count:10,beep_iqamah_count:20,beep_imsak_count:10,beep_isyraq_count:10,beep_forbidden_count:10},
  prayer_rules:["subuh","dzuhur","ashar","maghrib","isya","jumat"].map(prayer_code=>({prayer_code,enabled:true,
    time_adjustment_minutes:0,adhan_countdown_minutes:5,adhan_pause_minutes:3,
    iqamah_countdown_minutes:7,iqamah_pause_seconds:15,prayer_duration_minutes:10})),
});
let count=0;
function test(label,fn){fn();console.log("[PASS] "+label);count++;}
function scheduler(cfg){const s=createProductionPrayerScheduler();s.setConfig(cfg);return s;}
const cfg=fixture(), times=calculatePrayerDay(cfg,day).times;
function assertFrame(frame,state,remaining,cue=null){assert.equal(frame.state,state);assert.equal(frame.remainingSeconds,remaining);assert.equal(frame.cue,cue);}
test("same minute-aligned UTC source drives display and scheduler",()=>{
  const rows=calculatePrayerRows(cfg,time);
  assert.equal(rows.length,6);
  const clock=t=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Jakarta",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(t);
  for(const [i,code] of ["subuh","syuruq","dzuhur","ashar","maghrib","isya"].entries()){
    assert.equal(times[code]%min,0);assert.equal(rows[i][1],clock(times[code]));
  }
  assert.deepEqual(prayerDateParts(new Date("2026-12-20T17:00:00Z"),"Asia/Jakarta"),{year:2026,month:12,day:21});
});
test("all five daily cycles, exact CMS duration, cues, no duplicate tick",()=>{
  for(const prayer of ["subuh","dzuhur","ashar","maghrib","isya"]){
    const c=fixture();c.system_settings.forbidden_before_maghrib_minutes=0;
    const at=calculatePrayerDay(c,day).times[prayer],s=scheduler(c);
    assertFrame(s.tick(at-5*min-1), "NORMAL",0);
    assertFrame(s.tick(at-5*min), "PRE_ADHAN",300);
    assertFrame(s.tick(at-sec),"PRE_ADHAN",1);
    assertFrame(s.tick(at),"ADHAN",180,"adhan");
    assertFrame(s.tick(at),"ADHAN",180);
    assertFrame(s.tick(at+3*min),"IQAMAH_COUNTDOWN",420);
    assertFrame(s.tick(at+10*min-sec),"IQAMAH_COUNTDOWN",1);
    assertFrame(s.tick(at+10*min),"IQAMAH",15,"iqamah");
    assertFrame(s.tick(at+10*min+15*sec),"SALAT",600);
    assertFrame(s.tick(at+20*min+15*sec),"NORMAL",0);
  }
});
test("cold start/reload during prayer restores actual window silently",()=>{
  const s=scheduler(cfg);
  assertFrame(s.tick(times.ashar+min),"ADHAN",120);
  assertFrame(s.tick(times.ashar+5*min),"IQAMAH_COUNTDOWN",300);
  assertFrame(s.tick(times.ashar+10*min+3*sec),"IQAMAH",12);
  assertFrame(s.tick(times.ashar+11*min),"SALAT",555);
  assertFrame(s.tick(times.ashar+22*min),"NORMAL",0);
});
test("backward clock jump and duplicate tick do not replay cue",()=>{
  const s=scheduler(cfg),at=times.ashar;
  s.tick(at-sec);assert.equal(s.tick(at).cue,"adhan");
  s.tick(at-sec);assert.equal(s.tick(at).cue,null);assert.equal(s.tick(at+sec).cue,null);
  assert.equal(s.tick(at+10*min).cue,null); // no late cue across sleep
});
test("revision received mid-cycle keeps existing prayer timing until idle",()=>{
  const s=scheduler(cfg),at=times.ashar;
  s.tick(at-sec);s.tick(at);
  const next=fixture();next.revision_id="rev15";next.prayer_rules.find(r=>r.prayer_code==="ashar").adhan_pause_minutes=1;
  s.setConfig(next);
  const during=s.tick(at+2*min);
  assert.equal(during.state,"ADHAN");assert.equal(during.revisionId,"rev14");
  assert.equal(s.tick(at+21*min).revisionId,"rev15");
});
test("disabled rule has no daily window; missing revision/invalid duration fails closed",()=>{
  const c=fixture();c.prayer_rules.find(r=>r.prayer_code==="ashar").enabled=false;
  assertFrame(scheduler(c).tick(times.ashar),"NORMAL",0);
  const bad=fixture();bad.prayer_rules[0].adhan_pause_minutes=-1;
  assert.equal(scheduler(bad).tick(times.subuh).status,"invalid_config");
  assert.equal(scheduler({...cfg,revision_id:null}).tick(times.subuh).status,"invalid_config");
  assert.equal(createProductionPrayerScheduler().tick(times.subuh).status,"waiting_revision");
});
test("fallback preview rows cannot trigger production; invalid coordinates/timezone rejected",()=>{
  for(const mutation of [c=>c.system_settings.latitude=null,c=>c.system_settings.timezone="fake/zone",c=>c.system_settings.longitude=200]){
    const c=fixture();mutation(c);
    assert.equal(calculatePrayerRows(c,time,null,{strict:true}).length,0);
    assert.equal(scheduler(c).tick(times.subuh).status,"invalid_config");
  }
});
test("zero countdown/pause stages skip visual frame but preserve single boundary cue",()=>{
  const c=fixture();const rule=c.prayer_rules.find(r=>r.prayer_code==="ashar");
  rule.adhan_countdown_minutes=0;rule.adhan_pause_minutes=0;rule.iqamah_pause_seconds=0;
  const at=calculatePrayerDay(c,day).times.ashar,s=scheduler(c);
  s.tick(at-sec);assertFrame(s.tick(at),"IQAMAH_COUNTDOWN",420,"adhan");
  s.tick(at+7*min-sec);assertFrame(s.tick(at+7*min),"SALAT",600,"iqamah");
});
test("Syuruq to Isyraq uses CMS durations and single cue",()=>{
  const s=scheduler(cfg),at=times.syuruq;
  s.tick(at-sec);assertFrame(s.tick(at),"SYURUQ",600);
  s.tick(at+10*min-sec);assertFrame(s.tick(at+10*min),"ISYRAQ",180,"isyraq");
  assertFrame(s.tick(at+13*min),"NORMAL",0);
});
test("Maghrib countdown remains primary with prohibition warning and single cue",()=>{
  const s=scheduler(cfg),at=times.maghrib;
  assertFrame(s.tick(at-4*min),"PRE_ADHAN",240);
  s.tick(at-3*min-sec);
  const overlap=s.tick(at-3*min);
  assertFrame(overlap,"PRE_ADHAN",180,"forbidden");
  assert.equal(overlap.forbiddenWarning,true);
  assert.equal(s.tick(at-3*min+sec).cue,null);
  s.tick(at-sec);assertFrame(s.tick(at),"ADHAN",180,"adhan");
  assert.equal(s.tick(at+sec).forbiddenWarning,false);
  const c=fixture();c.prayer_rules.find(r=>r.prayer_code==="maghrib").adhan_countdown_minutes=1;
  const x=scheduler(c);
  assertFrame(x.tick(at-2*min),"PRAYER_PROHIBITION",120);
  const later=x.tick(at-min);
  assertFrame(later,"PRE_ADHAN",60);assert.equal(later.forbiddenWarning,true);
});
test("Ramadan force_on/force_off, 7 rows, automatic Hijri month and correction",()=>{
  const c=fixture();c.system_settings.ramadan_mode="force_on";
  assert.equal(resolveRamadanMode(c.system_settings,time),true);
  assert.equal(calculatePrayerRows(c,time).length,7);
  const at=calculatePrayerDay(c,day).times.imsak,s=scheduler(c);
  s.tick(at-sec);assertFrame(s.tick(at),"IMSAK",600,"imsak");
  assertFrame(s.tick(times.subuh),"ADHAN",180);
  c.system_settings.ramadan_mode="force_off";assert.equal(resolveRamadanMode(c.system_settings,time),false);
  assert.equal(resolveRamadanMode({ramadan_mode:"auto",timezone:"Asia/Jakarta"}, new Date("2027-02-20T00:00:00Z")),true);
  assert.equal(resolveRamadanMode({ramadan_mode:"auto",timezone:"Asia/Jakarta"}, time),false);
  assert.notEqual(formatHijriDate(time,{timezone:"Asia/Jakarta",hijri_adjustment_days:1}),formatHijriDate(time,{timezone:"Asia/Jakarta",hijri_adjustment_days:0}));
});
test("Friday automatic follows CMS adjustment and the separate khutbah and Salat durations",()=>{
  const c=fixture(),fri={year:2026,month:12,day:25};
  const j=c.prayer_rules.find(r=>r.prayer_code==="jumat");
  j.time_adjustment_minutes=2;j.adhan_pause_minutes=23;
  c.system_settings.jumat_prayer_duration_minutes=11;
  const d=calculatePrayerDay(c,fri),at=d.times.jumat,s=scheduler(c);
  assert.equal(at-d.times.dzuhur,2*min);
  assert.ok(!buildPrayerWindows(c,fri).windows.some(w=>w.prayer==="dzuhur"));
  const rows=calculatePrayerRows(c,new Date(at));
  assert.equal(rows[2][0],"Jumat");
  assert.equal(rows[2][1],new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Jakarta",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(at));
  s.tick(at-5*min-sec);assertFrame(s.tick(at-5*min),"FRIDAY_PRE_ADHAN",300);
  s.tick(at-sec);assertFrame(s.tick(at),"FRIDAY_KHUTBAH",23*60,"adhan");
  assertFrame(s.tick(at+23*min),"FRIDAY_SALAT",11*60);
  assertFrame(s.tick(at+34*min),"NORMAL",0);
  // A cold start within Friday sermon or prayer restores the right phase silently.
  assertFrame(scheduler(c).tick(at+15*min),"FRIDAY_KHUTBAH",8*60);
  assertFrame(scheduler(c).tick(at+24*min),"FRIDAY_SALAT",10*60);
});
test("Manual/missing Friday durations do not invent an end time or trigger normal Dzuhur",()=>{
  const fri={year:2026,month:12,day:25};
  for(const mutate of [c=>c.system_settings.jumat_prayer_end_mode="manual",c=>c.system_settings.jumat_prayer_duration_minutes=null,c=>c.prayer_rules.find(r=>r.prayer_code==="jumat").adhan_pause_minutes=0]){
    const c=fixture();mutate(c);
    const at=calculatePrayerDay(c,fri).times.jumat,s=scheduler(c);
    assert.equal(s.tick(at).status,"friday_config_required");
    assert.equal(s.tick(at).state,"NORMAL");
    assert.ok(!buildPrayerWindows(c,fri).windows.some(w=>w.prayer==="dzuhur"||w.prayer==="jumat"));
  }
  const c=fixture();c.prayer_rules.find(r=>r.prayer_code==="jumat").enabled=false;
  assert.ok(buildPrayerWindows(c,fri).windows.some(w=>w.prayer==="dzuhur"));
});
test("cross-midnight Isya finishes on next local day with old timeline",()=>{
  const c=fixture();const r=c.prayer_rules.find(r=>r.prayer_code==="isya");
  // Synthetic fixture only: longitude 38 puts Isya at 23:56 Jakarta clock.
  c.system_settings.longitude=38;
  const d=calculatePrayerDay(c,day);
  const s=scheduler(c);const at=d.times.isya;
  assert.equal(prayerDateParts(new Date(at),"Asia/Jakarta").day,20);
  assert.equal(prayerDateParts(new Date(at+11*min),"Asia/Jakarta").day,21);
  assertFrame(s.tick(at),"ADHAN",180);
  assertFrame(s.tick(at+11*min),"SALAT",555);
  assertFrame(s.tick(at+21*min),"NORMAL",0);
  // Check timeline construction on adjacent dates no matter local offset.
  assert.ok(buildPrayerWindows(c,day).windows.some(w=>w.prayer==="isya"));
});
test("strict pilot mode gate",()=>{
  const query={production:true,optIn:true,deviceCode:"MJHK-6A1CCCFD7F842D6F",config:cfg};
  assert.equal(isPilotScheduleEnabled(query),true);
  for(const patch of [{production:false},{optIn:false},{deviceCode:"MJHK-634C6740AFF203D0"},{config:null},{config:{pilot_schedule_eligible:false}}])
    assert.equal(isPilotScheduleEnabled({...query,...patch}),false);
});
const played=[];
const beep=createRuntimeBeepController({sink:{unlock:async()=>true,play:n=>{played.push(n);return true;},stop(){}}});
await beep.unlock();
beep.playScheduledCue("adhan",cfg);beep.playScheduledCue("iqamah",cfg);beep.playScheduledCue("unknown",cfg);
test("scheduler cue uses pinned revision count, not new CMS settings",()=>assert.deepEqual(played,[10,20]));
test("production state badge hidden independently of motion preference, pilot guard wired",()=>{
  const css=fs.readFileSync("tv-player/assets/css/player.css","utf8");
  assert.match(css,/html\[data-player-mode="production"\] \.state-badge,[\s\S]*display: none !important/);
  const entry=fs.readFileSync("tv-player/assets/js/player.js","utf8");
  assert.match(entry,/query.get\("schedule"\) === "pilot"/);
  assert.match(entry,/if \(scheduleRequested\) \{/);
  assert.match(entry,/mjhk:tv-schedule-committed/);
  assert.match(entry,/runtimeBeep.playScheduledCue\(frame.cue, frame.cueConfig\)/);
});
test("LKG commit is the scheduler event source, not candidate application",()=>{
  const bridge=fs.readFileSync("tv-player/assets/js/presentation-player-bridge.js","utf8");
  const deps=fs.readFileSync("tv-player/assets/js/revision-sync-startup-dependencies.js","utf8");
  assert.match(bridge,/applyPresentationConfig\(typed\);\s*commitScheduleConfig\(typed.revision_id\)/);
  assert.match(deps,/await revisionStore.promoteCandidate\(expectedRevisionId\);[\s\S]*commitScheduleConfig\?\.\(expectedRevisionId\)/);
});
console.log("SUMMARY M2-B3.1 PASS="+count+" FAIL=0");
