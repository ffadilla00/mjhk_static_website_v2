import assert from 'node:assert/strict';
import { PresentationBinder } from '../tv-player/assets/js/presentation-binding.js';
import { calculatePrayerRows } from '../tv-player/assets/js/prayer-calculation.js';
import { isScheduleActive } from '../tv-player/assets/js/presentation-scheduler.js';

class FakeNode {
  constructor() {
    this.dataset = {};
    this.textContent = '';
    this.hidden = false;
    this.classList = { add() {} };
    this.children = [];
  }
  replaceChildren(...nodes) { this.children = nodes; }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener() {}
  setAttribute() {}
  removeAttribute() {}
  closest() { return null; }
}

globalThis.document = { createElement() { return new FakeNode(); } };
const root = new FakeNode();
const binder = new PresentationBinder({
  root,
  stage: new FakeNode(),
  runningText: new FakeNode(),
  mediaResolver: { clear() {}, async resolve() { throw new Error('not used'); } },
});
const makeSlide = (id, heading) => ({
  id, type: 'text', title: heading, duration_seconds: 8,
  fullscreen: false, always_show: true, starts_at: null, ends_at: null,
  payload: { heading, body: `${heading} body` },
});
const firstId = '4f0aebd1-98a9-453e-8645-1d01a1223344';
const secondId = 'a4371a92-4d49-4c44-991b-a10b22334455';
const config = Object.freeze({
  revision_id: 'ee2052ae-292c-465d-a109-922c491bb7b8',
  display_profile: { home_duration_seconds: 10 },
  playlist_items: [makeSlide(firstId, 'First'), makeSlide(secondId, 'Second')],
  running_text: [],
});
binder.setConfig(config);
assert.equal(binder.meta().home, true);
assert.equal(root.dataset.presentationContentId, undefined);
binder.next();
assert.equal(binder.meta().home, false);
assert.equal(binder.meta().content_id, firstId);
assert.equal(binder.meta().slide_index, 0);
binder.setPresentationState('NORMAL');
assert.equal(binder.meta().content_id, firstId, 'same state must not restart slideshow');
binder.next();
assert.equal(binder.meta().content_id, secondId);
assert.equal(binder.meta().slide_index, 1);
binder.next();
assert.equal(binder.meta().home, true);
assert.equal(root.dataset.presentationContentId, undefined, 'Home must clear slide identity');
assert.equal(binder.meta().content_id, null);
binder.next();
binder.setPresentationState('ADHAN');
assert.equal(root.dataset.presentationContentId, undefined, 'Prayer state must clear slide identity');
assert.equal(binder.meta().content_id, null);
console.log('[PASS] Home -> slide 1 -> slide 2 -> Home and heartbeat identity');

assert.equal(isScheduleActive({always_show:true,starts_at:'2030-01-01T00:00:00Z'},new Date('2026-12-19T00:00:00Z')),true);
console.log('[PASS] Always-show bypasses schedule');

const runtime = { system_settings: {
  latitude: -6.21959, longitude: 106.6013784, timezone: 'Asia/Jakarta',
  prayer_calculation_config: { method: 'kemenag' },
} };
const date = new Date('2026-12-19T05:00:00+07:00');
const rows = calculatePrayerRows(runtime,date);
const minutes = rows.map(([,v]) => Number(v.slice(0,2))*60+Number(v.slice(3,5)));
assert.deepEqual(rows.map(([name])=>name),['Subuh','Syuruq','Dzuhur','Ashar','Maghrib','Isya']);
assert.ok(minutes[0] >= 180 && minutes[0] < 360, `Subuh implausible: ${rows[0][1]}`);
assert.ok(minutes.every((n,i)=>i===0 || n>minutes[i-1]), 'Prayer times must be chronologically ordered');
assert.ok(minutes[2] >= 11*60 && minutes[2] <= 13*60, `Dzuhur implausible: ${rows[2][1]}`);
assert.ok(minutes[3] > minutes[2] && minutes[3] < minutes[4], `Ashar implausible: ${rows[3][1]}`);
assert.ok(minutes[5] >= 18*60 && minutes[5] <= 21*60, `Isya implausible: ${rows[5][1]}`);
const ramadan = calculatePrayerRows({system_settings:{...runtime.system_settings,ramadan_mode:'on'}},date);
assert.deepEqual(ramadan.map(row=>row[0]),['Imsak','Subuh','Syuruq','Dzuhur','Ashar','Maghrib','Isya']);
console.log('[PASS] Prayer calculation has plausible chronological Jakarta times and Ramadan row');
console.log('SUMMARY TEST PASS=3 FAIL=0 RESULT=CLEAN');
