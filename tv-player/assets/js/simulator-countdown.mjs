import { TV_STATES as S } from "./states.js";

const DAILY_PRAYERS = new Set(["subuh", "dzuhur", "ashar", "maghrib", "isya"]);
const TIMED_STATES = new Set([S.PRE_ADHAN, S.IQAMAH_COUNTDOWN, S.SYURUQ, S.ISYRAQ, S.FRIDAY_PRE_ADHAN]);

export function isTimedSimulatorState(state) {
  return TIMED_STATES.has(state);
}

function minutes(value, max, name, min = 0) {
  // Preserve a configured zero; never invent a prayer duration if CMS data is missing.
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Durasi CMS tidak tersedia/valid: ${name}`);
  }
  return value * 60;
}

function prayerRule(config, code) {
  const rows = Array.isArray(config?.prayer_rules) ? config.prayer_rules : [];
  const matches = rows.filter(r => r?.prayer_code === code && r.enabled === true);
  if (matches.length !== 1) throw new Error(`Prayer Settings tidak tersedia untuk ${code}`);
  return matches[0];
}

function timed(state, duration) { return {state, duration}; }
function hold(state) { return {state, duration: 0, hold: true}; }

// Manual simulator only. Real-clock activation and recovery
// from a device restart are not part of this preview contract.
export function buildForcedCountdownScenario(config, state, prayerCode) {
  if (!isTimedSimulatorState(state)) return null;
  if (!config?.revision_id) throw new Error("Revision CMS belum diterapkan");
  let duration;
  let steps;
  const settings = config.system_settings || {};
  const isyraqSteps = () => [timed(S.ISYRAQ,
    minutes(settings.isyraq_duration_minutes, 30, "isyraq_duration_minutes", 1)), hold(S.NORMAL)];
  if (state === S.SYURUQ) {
    duration = minutes(settings.syuruq_wait_minutes, 60, "syuruq_wait_minutes");
    steps = [...(duration > 0 ? [timed(state, duration)] : []), ...isyraqSteps()];
  } else if (state === S.ISYRAQ) {
    steps = isyraqSteps();
    duration = steps[0].duration;
  } else if (state === S.FRIDAY_PRE_ADHAN) {
    duration = minutes(prayerRule(config, "jumat").adhan_countdown_minutes, 30, "jumat.adhan_countdown_minutes");
    steps = [...(duration > 0 ? [timed(state, duration)] : []), hold(S.FRIDAY_KHUTBAH)];
  } else {
    if (!DAILY_PRAYERS.has(prayerCode)) throw new Error("Pilih salah satu salat harian");
    const rule = prayerRule(config, prayerCode);
    const field = state === S.IQAMAH_COUNTDOWN ? "iqamah_countdown_minutes" : "adhan_countdown_minutes";
    duration = minutes(rule[field], state === S.IQAMAH_COUNTDOWN ? 60 : 30, `${prayerCode}.${field}`);
    const next = state === S.IQAMAH_COUNTDOWN ? S.IQAMAH : S.ADHAN;
    steps = [...(duration > 0 ? [timed(state, duration)] : []), hold(next)];
  }
  return {
    label: `Force State | Revision ${config.revision_number ?? config.revision_id}`,
    duration,
    // A configured zero skips the visual countdown, but retains its transition cue.
    initialTransitionFrom: duration === 0 ? state : undefined,
    steps,
  };
}
