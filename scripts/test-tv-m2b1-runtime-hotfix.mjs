import assert from 'node:assert/strict';
import { TVStateEngine } from '../tv-player/assets/js/engine.js';
import { TV_STATES as S } from '../tv-player/assets/js/states.js';
import { buildForcedCountdownScenario } from '../tv-player/assets/js/simulator-countdown.mjs';
import { RUNTIME_TO_DATABASE_STATE, toDatabaseStateCode } from '../tv-player/assets/js/runtime-state-codes.mjs';
import { RuntimeHeartbeat, sanitizeTelemetry, createBrowserTelemetryProvider } from '../tv-player/assets/js/runtime-heartbeat-core.js';
import { SCENARIOS } from '../tv-player/assets/js/scenarios.js';

const expected = {
  NORMAL:'NORMAL', PRE_ADHAN:'ADHAN_COUNTDOWN', ADHAN:'ADHAN_PAUSE',
  IQAMAH_COUNTDOWN:'IQAMAH_COUNTDOWN',IQAMAH:'IQAMAH_PAUSE',SALAT:'SALAT',
  PRAYER_PROHIBITION:'FORBIDDEN_PRAYER',SYURUQ:'SYURUQ_WAIT',ISYRAQ:'ISYRAQ',
  IMSAK:'IMSAK',FRIDAY_PRE_ADHAN:'JUMAT_PRE_ADHAN',
  FRIDAY_KHUTBAH:'JUMAT_ADHAN_KHUTBAH',FRIDAY_SALAT:'SALAT_JUMAT',
};
assert.deepEqual(RUNTIME_TO_DATABASE_STATE,expected);
assert.equal(Object.keys(expected).length,Object.keys(S).length);
for(const [runtime,canonical] of Object.entries(expected)){
  assert.equal(sanitizeTelemetry({current_state:runtime}).current_state,canonical);
  assert.equal(toDatabaseStateCode(canonical),canonical);
  const provider=createBrowserTelemetryProvider({documentRef:{querySelector(id){
    if(id==='#currentStateCode')return {textContent:runtime};
    if(id==='#remainingSeconds')return {textContent:'11'};
    return null;
  }},navigatorRef:{},windowRef:{}});
  assert.equal(sanitizeTelemetry(provider()).current_state,canonical);
}
assert.equal(toDatabaseStateCode('INVALID'),null);
assert.equal(toDatabaseStateCode('constructor'),null);
assert.equal('current_state' in sanitizeTelemetry({current_state:'INVALID'}),false);
console.log('[PASS] all 13 runtime states map to canonical heartbeat FK; unknown states omitted');

const config={
  revision_id:'53b55497-f01e-4809-a7be-828a8bf0c9a9',revision_number:12,
  system_settings:{syuruq_wait_minutes:10,isyraq_duration_minutes:3},
  prayer_rules:[
    {prayer_code:'subuh',enabled:true,adhan_countdown_minutes:3,iqamah_countdown_minutes:12},
    {prayer_code:'dzuhur',enabled:true,adhan_countdown_minutes:5,iqamah_countdown_minutes:7},
    {prayer_code:'jumat',enabled:true,adhan_countdown_minutes:5,iqamah_countdown_minutes:null},
  ],
};
const force=(state,prayer='dzuhur')=>buildForcedCountdownScenario(config,state,prayer);
assert.equal(force(S.IQAMAH_COUNTDOWN,'subuh').duration,720);
assert.equal(force(S.IQAMAH_COUNTDOWN).duration,420);
assert.equal(force(S.PRE_ADHAN).duration,300);
assert.equal(force(S.FRIDAY_PRE_ADHAN).duration,300);
assert.equal(force(S.SYURUQ).duration,600);
assert.equal(force(S.ISYRAQ).duration,180);
assert.equal(force(S.SALAT),null);
assert.throws(()=>force(S.IQAMAH_COUNTDOWN,'jumat'));
assert.throws(()=>buildForcedCountdownScenario(null,S.SYURUQ,'subuh'));
assert.throws(()=>buildForcedCountdownScenario({...config,system_settings:{}},S.SYURUQ,'subuh'));
assert.throws(()=>buildForcedCountdownScenario({...config,system_settings:{syuruq_wait_minutes:10,isyraq_duration_minutes:null}},S.SYURUQ,'subuh'));
assert.equal(buildForcedCountdownScenario({...config,system_settings:{syuruq_wait_minutes:0,isyraq_duration_minutes:3}},S.SYURUQ,'subuh').steps[0].state,S.ISYRAQ);
console.log('[PASS] CMS durations per prayer, Syuruq/Isyraq and Friday; missing values blocked, zero honored');

let now=1000;
const engine=new TVStateEngine({now:()=>now});
engine.runScenario(force(S.IQAMAH_COUNTDOWN));
assert.equal(engine.snapshot().remainingSeconds,420);
now+=3100;engine.tick();
assert.equal(engine.snapshot().remainingSeconds,417);
engine.togglePause();
now+=12000;engine.tick();
assert.equal(engine.snapshot().remainingSeconds,417);
engine.togglePause();
now+=416900;engine.tick();
assert.equal(engine.snapshot().state,S.IQAMAH);
assert.equal(engine.snapshot().remainingSeconds,0);
now+=5000;engine.tick();
assert.equal(engine.snapshot().state,S.IQAMAH);
engine.runScenario(force(S.SYURUQ));
now+=600000;engine.tick();
assert.equal(engine.snapshot().state,S.ISYRAQ);
assert.equal(engine.snapshot().remainingSeconds,180);
now+=180000;engine.tick();
assert.equal(engine.snapshot().state,S.NORMAL);
engine.runScenario(force(S.SYURUQ));engine.togglePause();engine.forceState(S.SALAT);
assert.equal(engine.snapshot().paused,false);
assert.equal(engine.snapshot().state,S.SALAT);
engine.runScenario(SCENARIOS.DAILY_PRAYER_CYCLE);
now+=4000;engine.tick();
assert.equal(engine.snapshot().state,S.PRE_ADHAN);
now+=8000;engine.tick();
assert.equal(engine.snapshot().state,S.ADHAN);
engine.reset();assert.equal(engine.snapshot().state,S.NORMAL);
console.log('[PASS] elapsed-time ticking, pause/resume, exact countdown transitions, hold, reset and fast scenario');

const requests=[];
let fail=true;
const requestId='9b6d3a03-7261-4ef1-8133-c37aee8624b1';
const beat=new RuntimeHeartbeat({
  gatewayClient:{async request(path,init){
    requests.push(init.body);
    if(fail)throw {status:502,payload:{error:'upstream_rpc_failed',request_id:requestId,secret:'never expose'}};
    return {data:{server_time:'2026-12-19T00:00:00Z'}};
  }},
  sessionStore:{load:()=>({deviceCode:'TEST',deviceToken:'mock'})},
  telemetryProvider:()=>({current_state:'SYURUQ',remaining_seconds:599}),
});
const result=await beat.beatNow();
assert.equal(result.status,'failed');
assert.equal(result.http_status,502);
assert.equal(result.request_id,requestId);
assert.equal(result.reason,'upstream_rpc_failed');
assert.ok(!JSON.stringify(result).includes('never expose'));
assert.equal(requests[0].current_state,'SYURUQ_WAIT');
assert.equal(beat.meta().consecutive_failures,1);
fail=false;
assert.equal((await beat.beatNow()).status,'sent');
assert.equal(beat.meta().consecutive_failures,0);
console.log('[PASS] heartbeat failure remains visible with safe request ID; later success recovers');

const { renderState } = await import('../tv-player/assets/js/ui.js');
const { setRuntimeStatePolicies } = await import('../tv-player/assets/js/visual-config.js');
class FakeNode {
  constructor(){
    const c=new Set();
    this.classList={
      toggle:(key,active)=>active?c.add(key):c.delete(key),
      add:key=>c.add(key),remove:key=>c.delete(key),contains:key=>c.has(key),
    };
    this.style={setProperty(){},removeProperty(){}};
    this.dataset={};this.textContent='';this.innerHTML='';
  }
}
const refs=Object.fromEntries(['stateOverlay','currentStateCode','remainingSeconds','stateBadge','stateTitle',
 'stateMessage','countdownBox','countdownLabel','countdownValue','tvStage','prayerRows','ramadanToggle'].map(k=>[k,new FakeNode()]));
engine.runScenario(force(S.IQAMAH_COUNTDOWN));
renderState(engine.snapshot(),refs);
assert.equal(refs.countdownBox.classList.contains('is-hidden'),false);
assert.equal(refs.countdownValue.textContent,'07:00');
engine.runScenario(force(S.SYURUQ));
renderState(engine.snapshot(),refs);
setRuntimeStatePolicies(new Map([[S.SYURUQ,{assetUrl:'https://example.invalid/fixture.jpg'}]]));
renderState(engine.snapshot(),refs);
assert.equal(refs.stateOverlay.classList.contains('has-state-asset'),true);
assert.equal(refs.stateOverlay.classList.contains('has-live-countdown'),true);
assert.equal(refs.countdownBox.classList.contains('is-hidden'),false);
assert.equal(refs.countdownValue.textContent,'10:00');
assert.equal(refs.countdownLabel.textContent,'Menuju Isyraq');
engine.forceState(S.NORMAL);
renderState(engine.snapshot(),refs);
assert.equal(refs.stateOverlay.classList.contains('has-live-countdown'),false);
assert.equal(refs.countdownBox.classList.contains('is-hidden'),true);
console.log('[PASS] DOM state rendering shows countdown text with/without dedicated image, clears at Home');
