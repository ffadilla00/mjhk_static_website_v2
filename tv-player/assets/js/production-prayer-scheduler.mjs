import { countdownPresentation, validatePrayerSettingsContract } from "./prayer-settings-contract.mjs";
import { calculatePrayerDay, prayerDateParts, shiftPrayerDate, prayerDateKey, resolveRamadanMode } from "./prayer-calculation.js";
import { TV_STATES as S, getStateDefinition } from "./states.js";

const MIN = 60000;
const SEC = 1000;
const DAILY = ["subuh", "dzuhur", "ashar", "maghrib", "isya"];
const NORMAL = Object.freeze({ state: S.NORMAL, remainingSeconds: 0, cue: null, prayer: null });
// Allow brief event-loop stalls, but never replay a stale alarm after sleep.
const MAX_TICK_GAP = 10000;
const MAX_CUE_LATENESS = 5000;
const MAX_CLOCK_DRIFT = 1500;

// Pilot-only automatic operation. The normal simulator remains independent.
export function isPilotScheduleEnabled({ production, optIn, deviceCode, config }) {
  return production === true && optIn === true &&
    deviceCode === "MJHK-6A1CCCFD7F842D6F" && config?.pilot_schedule_eligible === true;
}

function integer(value, min, max, field) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error("Konfigurasi tidak valid: " + field);
  return value;
}

function ruleMinutes(rule, name, max, min = 0) {
  return integer(rule[name], min, max, rule.prayer_code + "." + name) * MIN;
}

export function buildPrayerWindows(config, parts) {
  if (!config?.revision_id) throw new Error("Revision CMS belum diterapkan");
  const day = calculatePrayerDay(config, parts);
  const settings = config.system_settings;
  if (!["auto","force_on","force_off","on","off"].includes(settings.ramadan_mode))
    throw new Error("Mode Ramadan CMS belum valid");
  integer(settings.hijri_adjustment_days, -3, 3, "hijri_adjustment_days");
  if (!Array.isArray(config.prayer_rules)) throw new Error("Prayer rules CMS belum tersedia");
  const rules = new Map();
  for (const rule of config.prayer_rules || []) {
    if (!rule || typeof rule.prayer_code !== "string" || rules.has(rule.prayer_code)) throw new Error("Prayer rule ambigu");
    rules.set(rule.prayer_code, rule);
  }
  // Missing rules are intentionally disabled, since the publisher filters enabled rows.
  const windows = [];
  const cues = [];
  let fridayWarning = null;
  function window(state, start, end, prayer, group, cue = null) {
    if (end > start) windows.push(Object.freeze({
      state, start, end, prayer, group, cue,
      id: day.key + ":" + prayer + ":" + state,
      priority: state === S.PRE_ADHAN && prayer === "maghrib" ? 71 : getStateDefinition(state).priority,
    }));
  }
  for (const prayer of DAILY) {
    const rule = rules.get(prayer);
    if (rule?.enabled !== true) continue;
    // Friday rule replaces the ordinary Dzuhur cycle when enabled.
    if (prayer === "dzuhur" && day.weekday === 5 && rules.get("jumat")?.enabled === true) continue;
    const at = day.times[prayer];
    const pre = ruleMinutes(rule, "adhan_countdown_minutes", 30);
    const adhan = ruleMinutes(rule, "adhan_pause_minutes", 60);
    const countdown = ruleMinutes(rule, "iqamah_countdown_minutes", 60);
    const iqamah = integer(rule.iqamah_pause_seconds, 0, 300, prayer + ".iqamah_pause_seconds") * SEC;
    const salat = ruleMinutes(rule, "prayer_duration_minutes", 60, 1);
    const group = Object.freeze({ start: at - pre, end: at + adhan + countdown + iqamah + salat, id: day.key + ":" + prayer });
    window(S.PRE_ADHAN, at-pre, at, prayer, group);
    window(S.ADHAN, at, at+adhan, prayer, group, "adhan");
    window(S.IQAMAH_COUNTDOWN, at+adhan, at+adhan+countdown, prayer, group);
    window(S.IQAMAH, at+adhan+countdown, at+adhan+countdown+iqamah, prayer, group, "iqamah");
    window(S.SALAT, at+adhan+countdown+iqamah, group.end, prayer, group);
    // Preserve cues even if the configured visual pause is zero.
    if (adhan === 0) cues.push({start:at, group, cue:"adhan", id:group.id+":adhan"});
    if (iqamah === 0) cues.push({start:at+adhan+countdown, group, cue:"iqamah", id:group.id+":iqamah"});
  }
  if (day.weekday === 5 && rules.get("jumat")?.enabled === true) {
    const rule = rules.get("jumat");
    // Reuse the existing Friday Adhan pause as the interval from Adhan to
    // commencement of Friday prayer (Adhan + sermon). The global duration
    // controls Friday prayer itself. No database schema change.
    try {
      if (settings.jumat_prayer_end_mode !== "duration") throw new Error("Pilih mode selesai Jumat Berdasarkan Durasi");
      const pre = ruleMinutes(rule, "adhan_countdown_minutes", 30);
      const khutbah = ruleMinutes(rule, "adhan_pause_minutes", 60, 1);
      const salat = integer(settings.jumat_prayer_duration_minutes, 1, 60, "jumat_prayer_duration_minutes") * MIN;
      const at = day.times.jumat;
      const group = Object.freeze({start:at-pre,end:at+khutbah+salat,id:day.key+":jumat"});
      window(S.FRIDAY_PRE_ADHAN, group.start, at, "jumat", group);
      window(S.FRIDAY_KHUTBAH, at, at+khutbah, "jumat", group, "adhan");
      window(S.FRIDAY_SALAT, at+khutbah, group.end, "jumat", group);
    } catch (error) {
      fridayWarning = error.message;
    }
  }
  const wait = integer(settings.syuruq_wait_minutes, 0, 60, "syuruq_wait_minutes") * MIN;
  const isyraq = integer(settings.isyraq_duration_minutes, 1, 30, "isyraq_duration_minutes") * MIN;
  const sunrise = day.times.syuruq;
  const sunGroup = Object.freeze({ start: sunrise, end: sunrise+wait+isyraq, id: day.key+":sunrise" });
  window(S.SYURUQ, sunrise, sunrise+wait, "syuruq", sunGroup);
  window(S.ISYRAQ, sunrise+wait, sunGroup.end, "syuruq", sunGroup, "isyraq");
  // Imsak holds until Subuh; higher-priority prayer states supersede it.
  if (resolveRamadanMode(settings, new Date(day.times.subuh))) {
    const group = Object.freeze({ start:day.times.imsak, end:day.times.subuh, id:day.key+":imsak" });
    window(S.IMSAK, group.start, group.end, "imsak", group, "imsak");
  }
  // Countdown Maghrib remains visible during overlap. Prohibition becomes an additional warning.
  const forbidden = integer(settings.forbidden_before_maghrib_minutes,0,30,"forbidden_before_maghrib_minutes") * MIN;
  const end = day.times.maghrib;
  const group = Object.freeze({start:end-forbidden,end,id:day.key+":forbidden"});
  window(S.PRAYER_PROHIBITION, group.start, end, "maghrib", group, "forbidden");
  return {windows, cues, fridayWarning, dayKey:day.key};
}

// Candidate/CMS preflight uses exactly the same timeline builder as live operation.
export function validatePilotPrayerConfig(config, now=new Date(), options={}) {
  validatePrayerSettingsContract(config.system_settings,config.prayer_rules,options);
  const parts=prayerDateParts(now,config.system_settings.timezone);
  const days=[-1,0,1,2,3,4,5,6,7].map(offset=>buildPrayerWindows(config,shiftPrayerDate(parts,offset)));
  const groups=new Map();
  for (const day of days) for (const w of day.windows) {
    if (DAILY.includes(w.prayer) && w.state!==S.PRAYER_PROHIBITION || w.prayer==="jumat")
      groups.set(w.group.id,w.group);
  }
  const sorted=[...groups.values()].sort((a,b)=>a.start-b.start);
  for(let i=1;i<sorted.length;i++) if(sorted[i].start<sorted[i-1].end)
    throw new Error("Durasi salat bertabrakan: "+sorted[i-1].id+" / "+sorted[i].id);
  return true;
}

function winner(windows, now) {
  return windows.filter(w=>w.start<=now && now<w.end)
    .sort((a,b)=>b.priority-a.priority || b.start-a.start || a.id.localeCompare(b.id))[0] || null;
}

// Polls wall time, not a chained timer. Reload/suspend resumes the currently valid
// window without replaying missed alarms. Keep an active prayer group on its old
// timing through a CMS revision change, then adopt the new config when idle.
export function createProductionPrayerScheduler() {
  let current = null, pending = null, windows = [], boundaryCues = [], fridayWarnings = new Map(), cachedKey = "", lastTick = null, lastMonotonic = null, highWater = -Infinity;
  const played = new Map();
  function setConfig(config) { if (!pending || !config || pending.revision_id !== config.revision_id) pending = config; }
  function reset() {
    current = pending = null; windows = []; boundaryCues = []; fridayWarnings.clear(); cachedKey = "";
    lastTick = null; lastMonotonic = null; highWater = -Infinity; played.clear();
  }
  function load(config, now) {
    const parts = prayerDateParts(new Date(now), config.system_settings.timezone);
    const key = config.revision_id + ":" + prayerDateKey(parts);
    if (cachedKey !== key) {
      const days = [-1,0,1].map(offset=>buildPrayerWindows(config, shiftPrayerDate(parts, offset)));
      windows = days.flatMap(day=>day.windows);
      boundaryCues = days.flatMap(day=>day.cues);
      fridayWarnings = new Map(days.map(day=>[day.dayKey,day.fridayWarning]));
      cachedKey = key;
    }
  }
  function tick(now, monotonicNow) {
    if (!Number.isFinite(now)) return {...NORMAL, status:"invalid_clock"};
    const previous = lastTick;
    const previousMonotonic = lastMonotonic;
    lastTick = now;
    lastMonotonic = Number.isFinite(monotonicNow) ? monotonicNow : null;
    const gap = previous === null ? null : now-previous;
    const monotonicGap = previousMonotonic === null || lastMonotonic === null
      ? null : lastMonotonic-previousMonotonic;
    const clockDiscontinuity = previous !== null && (gap <= 0 || now <= highWater ||
      (monotonicGap !== null && (monotonicGap < 0 || Math.abs(gap-monotonicGap) > MAX_CLOCK_DRIFT)));
    highWater = Math.max(highWater, now);
    // Bound the idempotency ledger. A backward clock jump is silent until high-water is passed.
    for (const [id, at] of played) if (at < highWater - 3*86400000) played.delete(id);
    let switched = false;
    if (pending !== current && !windows.some(w => w.group.start <= now && now < w.group.end)) {
      current = pending; cachedKey = ""; switched = true;
    }
    if (!current) return {...NORMAL, status:"waiting_revision"};
    try {
      load(current, now);
      const selected = winner(windows, now);
      const forbiddenWindow = selected?.state === S.PRE_ADHAN && selected.prayer === "maghrib"
        ? windows.find(w => w.state === S.PRAYER_PROHIBITION && w.start <= now && now < w.end) : null;
      const localKey = prayerDateKey(prayerDateParts(new Date(now), current.system_settings.timezone));
      const fridayWarning = fridayWarnings.get(localKey);
      let cue = null, cueDiagnostic = null;
      if (selected) {
        const candidates = [
          ...(selected.cue ? [selected] : []),
          ...(forbiddenWindow ? [forbiddenWindow] : []),
          ...boundaryCues.filter(c => c.group.id === selected.group.id),
        ].filter(c => now >= c.start &&
          (previous === null ? now-c.start <= MAX_CUE_LATENESS : previous < c.start));
        // If several boundaries are crossed, never replay a queue of alarms.
        candidates.sort((a,b) => a.start - b.start || Number(b.cue === "adhan") - Number(a.cue === "adhan"));
        const candidate = candidates[0];
        if (candidate) {
          const late = now-candidate.start;
          const outcome = played.has(candidate.id) ? "skipped_duplicate" :
            previous === null ? "skipped_startup" :
            switched ? "skipped_revision_switch" :
            clockDiscontinuity ? "skipped_clock_discontinuity" :
            gap > MAX_TICK_GAP ? "skipped_tick_gap" :
            late > MAX_CUE_LATENESS ? "skipped_late" : "triggered";
          for (const c of candidates) played.set(c.id, now);
          if (outcome === "triggered") cue = candidate.cue;
          cueDiagnostic = { cue:candidate.cue, eventId:candidate.id,
            intendedAt:candidate.start, observedAt:now, delayMs:late, tickGapMs:gap,
            outcome, revisionId:current.revision_id };
        }
      }
      return selected ? { state:selected.state, remainingSeconds:Math.ceil((selected.end-now)/SEC), prayer:selected.prayer,
        presentation:countdownPresentation(selected.state,Math.ceil((selected.end-now)/SEC),current.system_settings),
        cue, cueDiagnostic, forbiddenWarning:!!forbiddenWindow, cueConfig:cue ? current : null, config:current, eventId:selected.id, status:"scheduled", revisionId:current.revision_id } :
        {...NORMAL, config:current, status:fridayWarning ? "friday_config_required" : "scheduled", error:fridayWarning, revisionId:current.revision_id};
    } catch (error) {
      return {...NORMAL, status:"invalid_config", error:error.message};
    }
  }
  return Object.freeze({setConfig,tick,reset});
}
