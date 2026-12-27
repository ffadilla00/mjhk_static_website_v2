import assert from "node:assert/strict";
import fs from "node:fs";
import { calculatePrayerDay } from "../tv-player/assets/js/prayer-calculation.js";
import { createProductionPrayerScheduler } from "../tv-player/assets/js/production-prayer-scheduler.mjs";
import { createBuiltInBeepSink, createRuntimeBeepController } from "../tv-player/assets/js/runtime-beep.mjs";

const cfg = {
  revision_id:"pilot-rev42", pilot_schedule_eligible:true,
  system_settings:{timezone:"Asia/Jakarta",latitude:-6.21959,longitude:106.6013784,
    prayer_calculation_config:{},ramadan_mode:"force_on",hijri_adjustment_days:0,
    imsak_offset_minutes:10,syuruq_adjustment_minutes:0,syuruq_wait_minutes:10,
    isyraq_duration_minutes:3,forbidden_before_maghrib_minutes:3,
    jumat_prayer_end_mode:"duration",jumat_prayer_duration_minutes:10,
    beep_adhan_count:25,beep_iqamah_count:35,beep_isyraq_count:30,
    beep_imsak_count:35,beep_forbidden_count:10,beep_audio_config:{adhan:{enabled:true}}},
  prayer_rules:["subuh","dzuhur","ashar","maghrib","isya","jumat"].map(prayer_code=>({
    prayer_code,enabled:true,time_adjustment_minutes:0,adhan_countdown_minutes:5,
    adhan_pause_minutes:3,iqamah_countdown_minutes:7,iqamah_pause_seconds:15,prayer_duration_minutes:10})),
};
const times = calculatePrayerDay(cfg,{year:2026,month:12,day:27}).times;
const fri = calculatePrayerDay(cfg,{year:2026,month:12,day:25}).times;
const at = times.ashar;
function scheduler(c=cfg) {const s=createProductionPrayerScheduler();s.setConfig(c);return s;}
let pass=0;
async function test(label,run){await run();console.log("[PASS] "+label);pass++;}

await test("all five cue types and Friday tolerate a 4-second tick gap",()=>{
  for(const [t,cue] of [[at,"adhan"],[at+600000,"iqamah"],[times.syuruq+600000,"isyraq"],
      [times.imsak,"imsak"],[times.maghrib-180000,"forbidden"],[fri.jumat,"adhan"]]){
    const s=scheduler();s.tick(t-1000,1000);const f=s.tick(t+3000,5000);
    assert.equal(f.cue,cue);assert.equal(f.cueDiagnostic.outcome,"triggered");
    assert.equal(f.cueDiagnostic.delayMs,3000);assert.equal(f.cueDiagnostic.tickGapMs,4000);
    assert.equal(s.tick(t+4000,6000).cue,null);
  }
});
await test("bounded catch-up includes 10-second gap and 5-second lateness",()=>{
  const s=scheduler();s.tick(at-5000,1000);const f=s.tick(at+5000,11000);
  assert.equal(f.cue,"adhan");
});
await test("too-late cue and long sleep stay silent while visual window is restored",()=>{
  for(const [before,after,result] of [[-1000,5001,"skipped_late"],[-10001,0,"skipped_tick_gap"],[-1000,60000,"skipped_tick_gap"]]){
    const s=scheduler();s.tick(at+before,1000);
    const f=s.tick(at+after,1000+after-before);
    assert.equal(f.state,"ADHAN");assert.equal(f.cue,null);assert.equal(f.cueDiagnostic.outcome,result);
    assert.equal(s.tick(at+after+1000,2000+after-before).cue,null);
  }
});
await test("wall-clock jump does not play cue even inside catch-up window",()=>{
  const s=scheduler();s.tick(at-1000,1000);const f=s.tick(at+3000,1100);
  assert.equal(f.cue,null);assert.equal(f.cueDiagnostic.outcome,"skipped_clock_discontinuity");
});
await test("cold start and revision switch at boundary remain silent",()=>{
  const s=scheduler();const first=s.tick(at,1000);
  assert.equal(first.cue,null);assert.equal(first.cueDiagnostic.outcome,"skipped_startup");
  const c=structuredClone(cfg);c.prayer_rules.find(r=>r.prayer_code==="ashar").adhan_countdown_minutes=0;
  const old=structuredClone(c);old.prayer_rules.find(r=>r.prayer_code==="ashar").time_adjustment_minutes=1;
  const x=scheduler(old);x.tick(at-1000,1000);
  x.setConfig({...c,revision_id:"new"});const f=x.tick(at,2000);
  assert.equal(f.cue,null);assert.equal(f.cueDiagnostic.outcome,"skipped_revision_switch");
});
await test("backward clock and repeated crossing do not replay",()=>{
  const s=scheduler();s.tick(at-1000,1000);assert.equal(s.tick(at,2000).cue,"adhan");
  s.tick(at-1000,3000);const f=s.tick(at,4000);
  assert.equal(f.cue,null);assert.equal(f.cueDiagnostic.outcome,"skipped_duplicate");
});
await test("scheduler still plays later Iqamah after an Adhan skip",()=>{
  const s=scheduler();s.tick(at-1000,1000);
  assert.equal(s.tick(at+60000,62000).cue,null);
  s.tick(at+599000,601000);
  assert.equal(s.tick(at+600000,602000).cue,"iqamah");
});
await test("zero visual pause retains boundary cue; simultaneous cues play Adhan only",()=>{
  const c=structuredClone(cfg);const r=c.prayer_rules.find(r=>r.prayer_code==="ashar");
  r.adhan_pause_minutes=0;r.iqamah_countdown_minutes=0;r.iqamah_pause_seconds=0;
  const s=scheduler(c);s.tick(at-1000,1000);const f=s.tick(at+3000,5000);
  assert.equal(f.state,"SALAT");assert.equal(f.cue,"adhan");
  assert.equal(s.tick(at+4000,6000).cue,null);
});
await test("actual sink readiness and blocked/started diagnostics; configured default counts retained",async()=>{
  const events=[],plays=[];let ready=false;
  const controller=createRuntimeBeepController({sink:{unlock:async()=>{ready=true;return true;},
    isReady:()=>ready,play:n=>{plays.push(n);return true;},stop(){}},onPlayback:e=>events.push(e)});
  controller.playScheduledCue("adhan",cfg);assert.equal(events.at(-1).outcome,"blocked");
  assert.deepEqual(plays,[]);assert.equal(await controller.unlock(),true);
  controller.playScheduledCue("adhan",cfg);assert.equal(events.at(-1).outcome,"started");
  assert.deepEqual(plays,[25]);
  ready=false;assert.equal(controller.isReady(),false);
  controller.playScheduledCue("iqamah",cfg);assert.equal(events.at(-1).outcome,"blocked");
  await controller.unlock();assert.deepEqual(plays,[25]); // no delayed replay
  controller.playScheduledCue("iqamah",cfg);assert.deepEqual(plays,[25,35]);
});
await test("pending unlock never queues scheduled cue for later",async()=>{
  let resolve;const events=[],plays=[];
  const c=createRuntimeBeepController({sink:{unlock:()=>new Promise(r=>{resolve=r;}),
    play:n=>{plays.push(n);return true;},stop(){}},onPlayback:e=>events.push(e)});
  const p=c.unlock();c.playScheduledCue("adhan",cfg);resolve(true);await p;
  assert.equal(events.at(-1).outcome,"blocked");assert.deepEqual(plays,[]);
});
await test("zero/invalid count and thrown playback remain distinct",async()=>{
  const events=[];const c=createRuntimeBeepController({sink:{unlock:async()=>true,
    play(){throw Error("unavailable");},stop(){}},onPlayback:e=>events.push(e)});
  await c.unlock();
  c.playScheduledCue("adhan",cfg);assert.equal(events.at(-1).outcome,"failed");
  c.playScheduledCue("unknown",cfg);assert.equal(events.at(-1).outcome,"invalid_count");
  c.playScheduledCue("adhan",{system_settings:{beep_adhan_count:0}});assert.equal(events.at(-1).outcome,"disabled");
});
await test("suspension cancels active oscillator; resuming never replays old audio",async()=>{
  let listener,stops=0,created=0,starts=0;
  const ctx={state:"suspended",currentTime:0,destination:{},
    addEventListener(type,fn){assert.equal(type,"statechange");listener=fn;},
    async resume(){this.state="running";listener();},
    createOscillator(){return {frequency:{},connect(){},disconnect(){},start(){starts++;},stop(){stops++;}};},
    createGain(){return {gain:{setValueAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){}};}};
  const sink=createBuiltInBeepSink({createContext:()=>{created++;return ctx;}});
  assert.equal(sink.isReady(),false);assert.equal(created,0);
  assert.equal(await sink.unlock(),true);assert.equal(sink.play(25),true);
  const before=stops;ctx.state="suspended";listener();
  assert.ok(stops>before);assert.equal(sink.isReady(),false);
  assert.equal(await sink.unlock(),true);assert.equal(starts,1);
});
await test("production wiring is pilot gated, monotonic and bounded, no DB calls (static)",()=>{
  const code=fs.readFileSync("tv-player/assets/js/player.js","utf8");
  assert.match(code,/schedulePilot\.tick\(Date\.now\(\), performance\.now\(\)\)/);
  assert.match(code,/if \(!scheduleActive\) return;\s*syncScheduleAudioReady/);
  assert.match(code,/alarmEvents\.length > 32/);
  assert.match(code,/if \(scheduleRequested\) window\.mjhkTvAlarmDiagnostics/);
  assert.match(code,/runtimeBeep\.playScheduledCue\(frame\.cue, frame\.cueConfig\)/);
});
console.log("SUMMARY HF02B2A PASS="+pass+" FAIL=0 (simulated clock and mocked Web Audio; physical audio UAT pending)");
