import { createProductionPrayerScheduler, isPilotScheduleEnabled, validatePilotPrayerConfig } from "./production-prayer-scheduler.mjs";
import { DeviceSessionStore } from "./device-session.js";
import { resolveRamadanMode } from "./prayer-calculation.js";
import { TVStateEngine } from "./engine.js";
import { TV_STATES } from "./states.js";
import { SCENARIOS } from "./scenarios.js";
import { createRuntimeBeepController } from "./runtime-beep.mjs";
import { buildForcedCountdownScenario } from "./simulator-countdown.mjs";
import { VISUAL_CONFIG } from "./visual-config.js";
import {
  applyVisualConfig,
  renderState,
  renderPrayerRows,
  scaleStage,
  setPrayerPanelPosition,
  updateClock,
  applyRuntimePresentationConfig,
} from "./ui.js";

import { createPresentationPlayerBridge } from "./presentation-player-bridge.js";
import { startRevisionStartupSync } from "./revision-sync-startup.js";
import { createRuntimeHeartbeat } from "./runtime-heartbeat.js";
import { createRuntimeCommandPoller } from "./runtime-command-poller.js";
import { createRuntimeCommandDispatcher } from "./runtime-command-dispatcher.js";
import { attachRuntimeCommandCoordinator } from "./runtime-command-coordinator.js";
import { createRuntimeOperationsSupervisor } from "./runtime-operations-supervisor.js";

const refs = {
  tvStage: document.querySelector("#tvStage"),
  tvBody: document.querySelector("#tvBody"),
  prayerPanel: document.querySelector("#prayerPanel"),
  prayerRows: document.querySelector("#prayerRows"),
  stateOverlay: document.querySelector("#stateOverlay"),
  stateBadge: document.querySelector("#stateBadge"),
  stateTitle: document.querySelector("#stateTitle"),
  stateMessage: document.querySelector("#stateMessage"),
  countdownBox: document.querySelector("#countdownBox"),
  countdownLabel: document.querySelector("#countdownLabel"),
  countdownValue: document.querySelector("#countdownValue"),
  currentStateCode: document.querySelector("#currentStateCode"),
  remainingSeconds: document.querySelector("#remainingSeconds"),
  scenarioSelect: document.querySelector("#scenarioSelect"),
  runScenario: document.querySelector("#runScenario"),
  stateSelect: document.querySelector("#stateSelect"),
  applyState: document.querySelector("#applyState"),
  forcePrayerSelect: document.querySelector("#forcePrayerSelect"),
  forceTimingStatus: document.querySelector("#forceTimingStatus"),
  heartbeatStatus: document.querySelector("#heartbeatStatus"),
  beepStatus: document.querySelector("#beepStatus"),
  testBeep: document.querySelector("#testBeep"),
  prayerPositionSelect: document.querySelector("#prayerPositionSelect"),
  ramadanToggle: document.querySelector("#ramadanToggle"),
  pauseClock: document.querySelector("#pauseClock"),
  resetPlayer: document.querySelector("#resetPlayer"),
  devPanel: document.querySelector("#devPanel"),
  toggleDevPanel: document.querySelector("#toggleDevPanel"),
  clockTime: document.querySelector("#clockTime"),
  clockDate: document.querySelector("#clockDate"),
  hijriDate: document.querySelector("#hijriDate"),
  mosqueLogo: document.querySelector("#mosqueLogo"),
  mosqueLogoFallback: document.querySelector("#mosqueLogoFallback"),
  mosqueName: document.querySelector("#mosqueName"),
  mosqueAddress: document.querySelector("#mosqueAddress"),
};

const engine = new TVStateEngine();
let activeTypedConfig = null;
let ramadanOverride = null;
const query = new URLSearchParams(window.location.search);
const productionMode = query.get("mode") === "production";
const scheduleRequested = productionMode && query.get("schedule") === "pilot";
const schedulePilot = createProductionPrayerScheduler();
let scheduleActive = false;
let committedScheduleConfig = null;
let scheduleRuntimeConfig = null;
let scheduleFrame = null;
const scheduleStatus = document.querySelector("#scheduleStatus");
const scheduleWarning = document.querySelector("#scheduleWarning");
const unlockAudioButton = document.querySelector("#unlockScheduleAudio");
function canSchedule(config) {
  return isPilotScheduleEnabled({ production: productionMode, optIn: scheduleRequested,
    deviceCode: new DeviceSessionStore().load()?.deviceCode, config });
}
function syncRamadan() {
  let effective = false;
  const config = scheduleActive ? (scheduleRuntimeConfig || committedScheduleConfig) : activeTypedConfig;
  try { effective = resolveRamadanMode(config?.system_settings,new Date(),productionMode ? null : ramadanOverride); }
  catch { /* Invalid calendar configuration never enables Ramadan. */ }
  if (engine.ramadanMode !== effective) engine.setRamadanMode(effective);
}
// Local, bounded, read-only alarm diagnostics. No device or database writes.
const alarmEvents = [];
function recordAlarmEvent(source, entry) {
  if (!scheduleActive) return;
  alarmEvents.push({source, ...entry});
  if (alarmEvents.length > 32) alarmEvents.shift();
}
const runtimeBeep = createRuntimeBeepController({
  onPlayback: entry => recordAlarmEvent("audio", entry),
  onStatus: message => {
    if (refs.beepStatus) refs.beepStatus.textContent = message;
  },
});

let audioReady = false;
if (scheduleRequested) window.mjhkTvAlarmDiagnostics = () => ({
  audioReady: runtimeBeep.isReady(),
  schedulerActive: scheduleActive,
  events: alarmEvents.map(entry => ({...entry})),
});
function syncScheduleAudioReady() {
  const ready = runtimeBeep.isReady();
  if (audioReady !== ready && refs.beepStatus)
    refs.beepStatus.textContent = ready ? "Audio siap" : "Audio belum aktif. Klik Aktifkan audio TV (pilot).";
  audioReady = ready;
  if (unlockAudioButton) unlockAudioButton.hidden = !scheduleActive || audioReady;
}
unlockAudioButton?.addEventListener("click", async () => {
  if (!scheduleActive) return;
  await runtimeBeep.unlock();
  syncScheduleAudioReady();
});
const presentationBridge = createPresentationPlayerBridge({ validateCandidate: config => {
  if (canSchedule(config)) validatePilotPrayerConfig(config);
} });

window.addEventListener("mjhk:tv-config-applied", (event) => {
  activeTypedConfig = event.detail?.config || null;
  runtimeBeep.setConfig(activeTypedConfig);
  applyRuntimePresentationConfig(refs, activeTypedConfig);
  syncRamadan();
  renderCurrentState(engine.snapshot());
});
window.addEventListener("mjhk:tv-schedule-committed", (event) => {
  committedScheduleConfig = event.detail?.config ?? null;
  const enabled = canSchedule(committedScheduleConfig);
  if (!enabled && scheduleActive) {
    schedulePilot.reset();
    scheduleRuntimeConfig = null;
    scheduleFrame = null;
    if (scheduleWarning) scheduleWarning.hidden = true;
    runtimeBeep.cancel();
    engine.reset();
  }
  scheduleActive = enabled;
  schedulePilot.setConfig(enabled ? committedScheduleConfig : null);
  if (unlockAudioButton) unlockAudioButton.hidden = !enabled || audioReady;
  if (enabled) refreshSchedule();
  else if (scheduleRequested && scheduleStatus) {
    scheduleStatus.hidden = false;
    scheduleStatus.textContent = "Jadwal pilot menunggu revision E2E TV A";
  }
});
window.addEventListener("storage", (event) => {
  if (scheduleActive && (!canSchedule(committedScheduleConfig) || (event.key === "mjhk.tv.revision.lkg.v1" && event.newValue === null))) {
    scheduleActive = false;
    schedulePilot.reset();
    scheduleRuntimeConfig = null;
    scheduleFrame = null;
    if (scheduleWarning) scheduleWarning.hidden = true;
    runtimeBeep.cancel();
    engine.reset();
    unlockAudioButton.hidden = true;
    scheduleStatus.hidden = false;
    scheduleStatus.textContent = "Sesi jadwal pilot tidak tersedia";
  }
});
window.addEventListener("mjhk:state-assets-ready", () => {
  renderCurrentState(engine.snapshot());
});
const revisionStartupPromise =
  startRevisionStartupSync({ presentationBridge });

window.addEventListener("mjhk:runtime-heartbeat", ({detail}) => {
  if (!refs.heartbeatStatus) return;
  const parts = [detail?.status, detail?.reason];
  if (detail?.http_status) parts.push(`HTTP ${detail.http_status}`);
  if (detail?.request_id) parts.push(detail.request_id);
  refs.heartbeatStatus.textContent = `Heartbeat: ${parts.filter(Boolean).join(" · ")}`;
});
const runtimeHeartbeat =
  createRuntimeHeartbeat({ presentationBridge });
const runtimeCommandPoller =
  createRuntimeCommandPoller();
const runtimeCommandDispatcher =
  createRuntimeCommandDispatcher({
    presentationBridge,
  });

const runtimeCommandCoordinator =
  attachRuntimeCommandCoordinator({
    poller: runtimeCommandPoller,
    dispatcher: runtimeCommandDispatcher,
  });
const runtimeOperationsSupervisor =
  createRuntimeOperationsSupervisor({
    heartbeat: runtimeHeartbeat,
    commandPoller: runtimeCommandPoller,
    commandCoordinator: runtimeCommandCoordinator,
  });

void revisionStartupPromise.finally(() => {
  runtimeOperationsSupervisor.start();
});

window.addEventListener("pagehide", () => {
  runtimeBeep.close();
  runtimeOperationsSupervisor.stop();
  runtimeCommandCoordinator.stop();
});

for (const [key, scenario] of Object.entries(SCENARIOS)) {
  const option = document.createElement("option");
  option.value = key;
  option.textContent = scenario.label;
  refs.scenarioSelect.append(option);
}

for (const code of Object.values(TV_STATES)) {
  const option = document.createElement("option");
  option.value = code;
  option.textContent = code;
  refs.stateSelect.append(option);
}

engine.addEventListener("change", (event) => {
  runtimeBeep.observe(event.detail);
  refs.ramadanToggle.checked = event.detail.ramadanMode;
  renderCurrentState(event.detail);
  presentationBridge.setPresentationState(event.detail.state,{countdownTicker:scheduleActive && ["countdown","urgent"].includes(scheduleFrame?.presentation)});
  refs.pauseClock.textContent = event.detail.paused ? "Resume Scenario" : "Pause Scenario";
});

refs.runScenario.addEventListener("click", () => {
  if (productionMode) return;
  const scenario = SCENARIOS[refs.scenarioSelect.value];
  if (scenario) {
    runtimeBeep.cancel();
    void runtimeBeep.unlock();
    refs.forceTimingStatus.textContent = "Scenario: durasi uji singkat, bukan waktu operasional.";
    if (typeof scenario.ramadan === "boolean" && !productionMode) ramadanOverride = scenario.ramadan;
    engine.runScenario(scenario);
  }
});

refs.applyState.addEventListener("click", () => {
  if (productionMode) return;
  try {
    const state = refs.stateSelect.value;
    const scenario = buildForcedCountdownScenario(activeTypedConfig, state, refs.forcePrayerSelect.value);
    runtimeBeep.cancel();
    void runtimeBeep.unlock();
    if (scenario) {
      refs.forceTimingStatus.textContent = `${scenario.label} · durasi CMS: ${scenario.duration} detik`;
      if (typeof scenario.ramadan === "boolean" && !productionMode) ramadanOverride = scenario.ramadan;
    engine.runScenario(scenario);
    } else {
      refs.forceTimingStatus.textContent = "Force State: tampilan statis.";
      engine.forceState(state);
    }
  } catch (error) {
    refs.forceTimingStatus.textContent = `Force State diblokir: ${error.message}`;
  }
});

refs.prayerPositionSelect.addEventListener("change", () => {
  if (productionMode) return;
  setPrayerPanelPosition(refs, refs.prayerPositionSelect.value);
});

refs.ramadanToggle.addEventListener("change", () => {
  if (productionMode) return;
  ramadanOverride = refs.ramadanToggle.checked;
  syncRamadan();
});

refs.pauseClock.addEventListener("click", () => {
  if (productionMode) return;
  engine.togglePause();
});

refs.testBeep.addEventListener("click", () => { if (!productionMode) runtimeBeep.test(); });

refs.resetPlayer.addEventListener("click", () => {
  if (productionMode) return;
  runtimeBeep.cancel();
  refs.forceTimingStatus.textContent = "";
  ramadanOverride = null;
  engine.reset();
  syncRamadan();
});

refs.toggleDevPanel.addEventListener("click", () => {
  refs.devPanel.classList.toggle("is-collapsed");
  refs.toggleDevPanel.textContent = refs.devPanel.classList.contains("is-collapsed")
    ? "Show"
    : "Hide";
});

function renderCurrentState(snapshot) {
  renderState(snapshot, refs, {
    schedule: scheduleActive ? scheduleFrame : null,
    runtime: scheduleActive ? (scheduleRuntimeConfig || committedScheduleConfig) : activeTypedConfig,
  });
}

function refreshSchedule() {
  if (!scheduleActive) return;
  syncScheduleAudioReady();
  const frame = schedulePilot.tick(Date.now(), performance.now());
  if (frame.cueDiagnostic) recordAlarmEvent("scheduler", frame.cueDiagnostic);
  scheduleRuntimeConfig = frame.config || committedScheduleConfig;
  const previousFrame = scheduleFrame;
  scheduleFrame = frame;
  syncRamadan();
  refs.tvStage.dataset.scheduleStatus = frame.status;
  refs.tvStage.dataset.schedulePrayer = frame.prayer || "";
  refs.tvStage.dataset.scheduleRevision = frame.revisionId || "";
  if (scheduleWarning) scheduleWarning.hidden = !frame.forbiddenWarning;
  if (scheduleStatus) {
    scheduleStatus.textContent = frame.status === "scheduled" ? "" : "Jadwal pilot: " + (frame.error || frame.status);
    scheduleStatus.hidden = frame.status === "scheduled";
  }
  // Production uses the wall-clock scheduler as sole state owner. No scenario timer.
  if (engine.state !== frame.state || engine.remainingSeconds !== frame.remainingSeconds) {
    engine.setState(frame.state, frame.remainingSeconds, {reason:"schedule"});
  }
  if (previousFrame?.presentation !== frame.presentation || previousFrame?.forbiddenWarning !== frame.forbiddenWarning) {
    renderCurrentState(engine.snapshot());
    presentationBridge.setPresentationState(frame.state,{countdownTicker:["countdown","urgent"].includes(frame.presentation)});
  }
  if (frame.cue) runtimeBeep.playScheduledCue(frame.cue, frame.cueConfig);
}

function refreshClock() {
  refreshSchedule();
  const config = scheduleActive ? (scheduleRuntimeConfig || committedScheduleConfig) : activeTypedConfig;
  const now = new Date();
  updateClock(refs.clockTime, refs.clockDate, refs.hijriDate, now, config?.system_settings);
  syncRamadan();
  renderPrayerRows(refs.prayerRows,engine.ramadanMode, now, config);
  presentationBridge.refreshTicker();
}

function applyModeFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const productionMode = params.get("mode") === "production";

  document.documentElement.dataset.playerMode = productionMode ? "production" : "simulator";
  refs.devPanel.classList.toggle("is-production-hidden", productionMode);
}

window.addEventListener("resize", () => scaleStage(refs.tvStage));

applyVisualConfig(refs, VISUAL_CONFIG);
applyModeFromQuery();
scaleStage(refs.tvStage);
refreshClock();
window.setInterval(refreshClock, 1000);
if (scheduleRequested) {
  engine.emit();
  if (scheduleStatus) { scheduleStatus.hidden = false; scheduleStatus.textContent = "Jadwal pilot menunggu revision E2E TV A"; }
} else engine.start();
