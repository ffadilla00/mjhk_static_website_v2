import assert from "node:assert/strict";
import { TVStateEngine } from "../tv-player/assets/js/engine.js";
import { TV_STATES as S } from "../tv-player/assets/js/states.js";
import { SCENARIOS } from "../tv-player/assets/js/scenarios.js";
import { buildForcedCountdownScenario } from "../tv-player/assets/js/simulator-countdown.mjs";
import { configuredBeepCount, transitionBeepCue, createRuntimeBeepController, createBuiltInBeepSink } from "../tv-player/assets/js/runtime-beep.mjs";
const config = { revision_id:"pilot-rev", revision_number:12,
  system_settings: { beep_adhan_count:5, beep_iqamah_count:15, beep_isyraq_count:10,
    beep_imsak_count:3, beep_forbidden_count:2, syuruq_wait_minutes:10, isyraq_duration_minutes:3,
    beep_audio_config:{adhan:{enabled:true}} },
  prayer_rules:[{prayer_code:"dzuhur",enabled:true,adhan_countdown_minutes:5,iqamah_countdown_minutes:7},
    {prayer_code:"jumat",enabled:true,adhan_countdown_minutes:5}] };
let time = 0;
const engine = new TVStateEngine({now:()=>time});
const plays=[], messages=[];
let ready = false, stops = 0;
const sink = { async unlock(){ ready=true; return true; }, play(n){ if(!ready)return false; plays.push(n);return true; },
  stop(){stops++;}, close(){ready=false;} };
const sound = createRuntimeBeepController({sink,onStatus:v=>messages.push(v)});
sound.setConfig(config);
engine.addEventListener("change",e=>sound.observe(e.detail));
engine.emit();
assert.deepEqual(plays,[]);
await sound.unlock();
const advance = seconds => { time+=seconds*1000; engine.tick(); };
engine.runScenario(SCENARIOS.DAILY_PRAYER_CYCLE);
advance(4);advance(8);
assert.equal(engine.state,S.ADHAN);
assert.deepEqual(plays,[5]);assert.match(messages.at(-1),/fallback bawaan/);
advance(1);advance(1);engine.emit();
assert.deepEqual(plays,[5]);
advance(3);assert.equal(engine.state,S.IQAMAH_COUNTDOWN);
engine.togglePause();advance(30);assert.deepEqual(plays,[5]);
engine.togglePause();advance(10);
assert.equal(engine.state,S.IQAMAH);
assert.deepEqual(plays,[5,15]);
advance(4);assert.equal(engine.state,S.SALAT);assert.deepEqual(plays,[5,15]);assert.ok(stops>=5);
console.log("[PASS] daily transitions honor counts, no per-tick repeat, pause and Salat silent");

engine.reset();engine.runScenario(SCENARIOS.SYURUQ_ISYRAQ_CYCLE);
advance(4);advance(10);assert.equal(engine.state,S.ISYRAQ);
assert.deepEqual(plays,[5,15,10]);
advance(6);assert.equal(engine.state,S.NORMAL);
engine.runScenario(SCENARIOS.FRIDAY_CYCLE);
advance(4);advance(8);assert.equal(engine.state,S.FRIDAY_KHUTBAH);
assert.deepEqual(plays,[5,15,10,5]);
advance(12);assert.equal(engine.state,S.FRIDAY_SALAT);
assert.deepEqual(plays,[5,15,10,5]);
console.log("[PASS] Syuruq to Isyraq and Friday countdown complete, no beep in Friday Salat");

engine.reset();engine.forceState(S.IMSAK);
assert.deepEqual(plays,[5,15,10,5]);
engine.setRamadanMode(true);engine.emit();assert.deepEqual(plays,[5,15,10,5]);
engine.reset();engine.runScenario(SCENARIOS.RAMADAN_IMSAK);advance(4);
assert.equal(engine.ramadanMode,true);assert.deepEqual(plays,[5,15,10,5,3]);
engine.setRamadanMode(false);engine.setRamadanMode(true);assert.deepEqual(plays,[5,15,10,5,3]);
engine.forceState(S.PRAYER_PROHIBITION);
assert.deepEqual(plays,[5,15,10,5,3,2]);
engine.forceState(S.PRAYER_PROHIBITION);assert.deepEqual(plays,[5,15,10,5,3,2]);
console.log("[PASS] Imsak only on Ramadan entry, no replay on mode toggle; configured prohibition cue");

engine.reset();engine.forceState(S.PRE_ADHAN);engine.forceState(S.ADHAN);
assert.deepEqual(plays,[5,15,10,5,3,2]); // manual static screens do not fake countdown completion
engine.reset();
const zeroConfig={...config, prayer_rules:[{...config.prayer_rules[0],adhan_countdown_minutes:0}]};
engine.runScenario(buildForcedCountdownScenario(zeroConfig,S.PRE_ADHAN,"dzuhur"));
assert.equal(engine.state,S.ADHAN);assert.deepEqual(plays,[5,15,10,5,3,2,5]);
sound.setConfig({...config,system_settings:{...config.system_settings,beep_adhan_count:0}});
engine.reset();engine.runScenario(buildForcedCountdownScenario(zeroConfig,S.PRE_ADHAN,"dzuhur"));
assert.deepEqual(plays,[5,15,10,5,3,2,5]);assert.match(messages.at(-1),/0 beep/);
for(const bad of [undefined,null,-1,61,1.5,"5"])assert.equal(configuredBeepCount({system_settings:{beep_adhan_count:bad}},"adhan"),null);
assert.equal(configuredBeepCount({system_settings:{beep_adhan_count:60}},"adhan"),60);
sound.setConfig(null);engine.reset();engine.runScenario(buildForcedCountdownScenario(zeroConfig,S.PRE_ADHAN,"dzuhur"));
assert.match(messages.at(-1),/belum valid/);
sound.setConfig(config);engine.emit();assert.deepEqual(plays,[5,15,10,5,3,2,5]);
assert.equal(transitionBeepCue({state:S.ADHAN,transition:null}),null);
console.log("[PASS] zero duration transitions preserve cue; zero/missing/invalid counts silent, hydration does not replay");

engine.reset();sound.test();await sound.unlock();await Promise.resolve();
assert.equal(plays.at(-1),1);
engine.forceState(S.SALAT);const prev=plays.length;sound.test();assert.equal(plays.length,prev);
assert.match(messages.at(-1),/NORMAL/);
sound.close();assert.equal(ready,false);
console.log("[PASS] explicit test beep only in NORMAL; cleanup stops audio");

let resolveUnlock;
const late=[];
const pending=createRuntimeBeepController({sink:{unlock:()=>new Promise(r=>{resolveUnlock=r}),play:n=>{late.push(n);return true;},stop(){}}});
pending.setConfig(config);
const promise=pending.unlock();
pending.observe({state:S.ADHAN,transition:{from:S.PRE_ADHAN,to:S.ADHAN,reason:"scenario"}});
pending.observe({state:S.SALAT});
resolveUnlock(true);await promise;await Promise.resolve();
assert.deepEqual(late,[]);
console.log("[PASS] pending audio unlock cannot play late after state exit");

const envelope=[];let oscillator, disconnected=0;
const ctx={state:"suspended",currentTime:10,destination:{},async resume(){this.state="running";},
  createOscillator(){ oscillator={frequency:{value:0},connect(){},start(t){this.started=t;},stop(t){this.stopped=t;},disconnect(){disconnected++;}};return oscillator; },
  createGain(){return {gain:{setValueAtTime:(v,t)=>envelope.push([v,t]),linearRampToValueAtTime:(v,t)=>envelope.push([v,t])},connect(){},disconnect(){disconnected++;}};},
  async close(){this.state="closed";}};
const webAudio=createBuiltInBeepSink({createContext:()=>ctx});
assert.equal(webAudio.play(1),false);assert.equal(await webAudio.unlock(),true);assert.equal(webAudio.play(60),true);
assert.equal(oscillator.frequency.value,880);assert.equal(envelope.filter(([v])=>v===0.12).length,120);
assert.ok(oscillator.stopped-oscillator.started<14);
assert.equal(webAudio.play(61),false);webAudio.stop();assert.equal(disconnected,2);
await webAudio.close();assert.equal(ctx.state,"closed");
console.log("[PASS] bounded 60-pulse Web Audio envelope, no autoplay context creation, cancellation and close");

console.log("SUMMARY M2-B1 RUNTIME BEEP: PASS");
