import { TV_STATES as S } from "./states.js";

const CUE_FIELDS = Object.freeze({
  adhan: "beep_adhan_count",
  iqamah: "beep_iqamah_count",
  forbidden: "beep_forbidden_count",
  isyraq: "beep_isyraq_count",
  imsak: "beep_imsak_count",
});

// Only real transition events; repeated render/config/clock ticks carry no cue.
export function transitionBeepCue(snapshot) {
  const t = snapshot?.transition;
  if (!t || t.from === t.to || t.to !== snapshot.state) return null;
  if (t.reason !== "scenario" && t.reason !== "force") return null;
  if (t.to === S.IMSAK && snapshot.ramadanMode === true) return "imsak";
  if (t.to === S.PRAYER_PROHIBITION) return "forbidden";
  if (t.reason !== "scenario") return null;
  if ((t.from === S.PRE_ADHAN && t.to === S.ADHAN) ||
      (t.from === S.FRIDAY_PRE_ADHAN && t.to === S.FRIDAY_KHUTBAH)) return "adhan";
  if (t.from === S.IQAMAH_COUNTDOWN && t.to === S.IQAMAH) return "iqamah";
  if (t.from === S.SYURUQ && t.to === S.ISYRAQ) return "isyraq";
  return null;
}

export function configuredBeepCount(config, cue) {
  const count = config?.system_settings?.[CUE_FIELDS[cue]];
  return Number.isInteger(count) && count >= 0 && count <= 60 ? count : null;
}

// Lazy Web Audio sink. Never create/resume a context in background polling.
// One oscillator, bounded gain envelope, no network fetch or private media access.
export function createBuiltInBeepSink({ createContext = () => {
  const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContext) throw new Error("Web Audio tidak tersedia");
  return new AudioContext();
} } = {}) {
  let context = null;
  let active = null;
  function stop() {
    const current = active;
    active = null;
    if (!current) return;
    try { current.osc.stop(); } catch {}
    try { current.osc.disconnect(); } catch {}
    try { current.gain.disconnect(); } catch {}
  }
  return {
    isReady() {
      if (context?.state !== "running") { stop(); return false; }
      return true;
    },
    async unlock() {
      if (!context || context.state === "closed") {
        stop();
        const created = createContext();
        context = created;
        created.addEventListener?.("statechange", () => {
          if (context === created && created.state !== "running") stop();
        });
      }
      if (context.state !== "running") { stop(); await context.resume(); }
      return context.state === "running";
    },
    play(count) {
      if (!context || context.state !== "running") return false;
      if (!Number.isInteger(count) || count < 1 || count > 60) return false;
      stop();
      const osc = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + 0.025;
      const pulse = 0.14;
      const period = 0.23;
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0, context.currentTime);
      for (let i = 0; i < count; i++) {
        const t = start + i * period;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.12, t + 0.012);
        gain.gain.setValueAtTime(0.12, t + pulse - 0.012);
        gain.gain.linearRampToValueAtTime(0, t + pulse);
      }
      osc.connect(gain);
      gain.connect(context.destination);
      const current = { osc, gain };
      active = current;
      osc.onended = () => {
        if (active === current) active = null;
        try { osc.disconnect(); } catch {}
        try { gain.disconnect(); } catch {}
      };
      try {
        osc.start(start);
        osc.stop(start + (count - 1) * period + pulse + 0.01);
      } catch (error) {
        stop();
        throw error;
      }
      return true;
    },
    stop,
    close() {
      stop();
      const current = context;
      context = null;
      try { return current?.close?.(); } catch { return undefined; }
    },
  };
}

export function createRuntimeBeepController({ sink = createBuiltInBeepSink(), onStatus = () => {}, onPlayback = () => {} } = {}) {
  let config = null;
  let state = null;
  let generation = 0;
  let unlockPending = null;
  let lastTransition = null;
  let readyAfterUnlock = false;
  function isReady() {
    try { return typeof sink.isReady === "function" ? sink.isReady() : readyAfterUnlock; }
    catch { return false; }
  }
  function report(cue, outcome, count) {
    try { onPlayback({cue, outcome, count, observedAt:Date.now()}); } catch {}
  }
  function status(message) { try { onStatus(message); } catch {} }
  function cancel() {
    generation++;
    try { sink.stop(); } catch {}
  }
  function unlock() {
    // Called from a trusted click; resume() runs before any await in the sink.
    if (unlockPending) return unlockPending;
    try {
      let timer;
      const attempt = Promise.resolve(sink.unlock());
      const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(false), 2000); });
      unlockPending = Promise.race([attempt, timeout]).then(
        ready => { readyAfterUnlock = ready === true; status(ready ? "Audio siap" : "Audio belum aktif. Klik Uji Beep."); return ready; },
        () => { readyAfterUnlock = false; status("Audio diblokir/tidak tersedia. Klik Uji Beep."); return false; }
      ).finally(() => { clearTimeout(timer); unlockPending = null; });
      return unlockPending;
    } catch {
      readyAfterUnlock = false;
      status("Audio tidak tersedia");
      return Promise.resolve(false);
    }
  }
  function schedule(count, label, customFallback = false, scheduled = false) {
    // An automatic cue must not wait for a future gesture and replay late.
    if (scheduled && (unlockPending || !isReady())) {
      status("Audio belum aktif. Klik Aktifkan audio TV (pilot).");
      report(label, "blocked", count);
      return;
    }
    const token = generation;
    const play = () => {
      if (token !== generation) return;
      try {
        if (!sink.play(count)) {
          status(scheduled ? "Audio belum aktif. Klik Aktifkan audio TV (pilot)." : "Audio belum aktif. Klik Uji Beep.");
          if (scheduled) report(label, "blocked", count);
          return;
        }
        status(`${label}: ${count} beep${customFallback ? " (fallback bawaan)" : ""}`);
        if (scheduled) report(label, "started", count);
      } catch {
        status("Beep gagal diputar");
        if (scheduled) report(label, "failed", count);
      }
    };
    if (unlockPending) void unlockPending.then(ready => { if (ready) play(); });
    else play();
  }
  return {
    setConfig(next) { config = next; },
    unlock,
    isReady,
    cancel,
    observe(snapshot) {
      if (state !== snapshot.state) { cancel(); state = snapshot.state; }
      if (state === S.IMSAK && snapshot.ramadanMode !== true) cancel();
      const transition = snapshot.transition;
      if (!transition || transition === lastTransition) return;
      lastTransition = transition;
      const cue = transitionBeepCue(snapshot);
      if (!cue) return;
      const count = configuredBeepCount(config, cue);
      if (count === null) { status(`${cue}: jumlah beep CMS belum valid`); return; }
      if (count === 0) { status(`${cue}: audio nonaktif (0 beep)`); return; }
      schedule(count, cue, config?.system_settings?.beep_audio_config?.[cue]?.enabled === true);
    },
    playScheduledCue(cue, scheduledConfig) {
      const count = configuredBeepCount(scheduledConfig, cue);
      if (count === null) { status(cue + ": jumlah beep CMS belum valid"); report(cue,"invalid_count",count); return; }
      if (count === 0) { status(cue + ": audio nonaktif (0 beep)"); report(cue,"disabled",count); return; }
      schedule(count, cue, scheduledConfig?.system_settings?.beep_audio_config?.[cue]?.enabled === true, true);
    },
    test() {
      if (state !== null && state !== S.NORMAL) { status("Uji beep hanya pada NORMAL. Klik Reset."); return; }
      cancel();
      void unlock();
      schedule(1, "Uji");
    },
    close() { readyAfterUnlock = false; cancel(); try { void Promise.resolve(sink.close?.()).catch(() => {}); } catch {} },
  };
}
