import {
  VISUAL_CONFIG,
  getStateScreenPolicy,
  shouldShowRunningText,
  setRuntimeStatePolicies,
} from "./visual-config.js";
import { calculatePrayerRows, formatHijriDate } from "./prayer-calculation.js";
import { PrivateMediaResolver } from "./private-media-resolver.mjs";
import { findDedicatedScreenMedia } from "./dedicated-screen-media.mjs";

const DEFAULT_PRAYERS = Object.freeze([
  ["Subuh", "04:33"],
  ["Syuruq", "05:44"],
  ["Dzuhur", "11:52"],
  ["Ashar", "15:05"],
  ["Maghrib", "17:54"],
  ["Isya", "19:02"],
]);

// Ramadan adds Imsak before Subuh without replacing Syuruq.
const RAMADAN_PRAYERS = Object.freeze([
  ["Imsak", "04:23"],
  ["Subuh", "04:33"],
  ["Syuruq", "05:44"],
  ["Dzuhur", "11:52"],
  ["Ashar", "15:05"],
  ["Maghrib", "17:54"],
  ["Isya", "19:02"],
]);

let lastVisualState = null;
let activeRuntime = null;
let stateMediaResolver = null;
let stateAssetRequest = null;

export function scaleStage(stage) {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  stage.style.transform = `scale(${scale})`;
}

export function applyVisualConfig(refs, config = VISUAL_CONFIG) {
  const root = refs.tvStage;

  root.style.setProperty("--cfg-header-bg", config.theme.headerBackground);
  root.style.setProperty("--cfg-header-text", config.theme.headerText);
  root.style.setProperty("--cfg-running-bg", config.theme.runningBackground);
  root.style.setProperty("--cfg-running-text", config.theme.runningText);
  const fontSize = Number(config.theme.runningFontSize);
  root.style.setProperty("--cfg-running-font-size", `${Number.isFinite(fontSize) && fontSize >= 20 && fontSize <= 48 ? fontSize : 30}px`);
  root.style.setProperty("--cfg-running-label-bg", config.theme.runningLabelBackground);
  root.style.setProperty("--cfg-running-label-text", config.theme.runningLabelText);
  root.style.setProperty("--cfg-prayer-panel-bg", config.theme.prayerPanelBackground);
  root.style.setProperty("--cfg-prayer-row-bg", config.theme.prayerRowBackground);
  root.style.setProperty("--cfg-prayer-title", config.theme.prayerTitleText);
  root.style.setProperty("--cfg-prayer-time", config.theme.prayerTimeText);
  root.style.setProperty("--cfg-prayer-highlight-bg", config.theme.prayerHighlightBackground);
  root.style.setProperty("--cfg-prayer-highlight-title", config.theme.prayerHighlightTitle);
  root.style.setProperty("--cfg-prayer-highlight-time", config.theme.prayerHighlightTime);
  root.style.setProperty("--cfg-stage-bg", config.theme.stageBackground);
  root.style.setProperty("--cfg-accent", config.theme.accent);

  refs.mosqueName.textContent = config.identity.mosqueName;
  refs.mosqueAddress.textContent = config.identity.mosqueAddress;

  if (config.identity.logoUrl) {
    refs.mosqueLogo.src = config.identity.logoUrl;
    refs.mosqueLogo.alt = `Logo ${config.identity.mosqueName}`;
    refs.mosqueLogo.classList.remove("is-hidden");
    refs.mosqueLogoFallback.classList.add("is-hidden");
  } else {
    refs.mosqueLogo.removeAttribute("src");
    refs.mosqueLogo.classList.add("is-hidden");
    refs.mosqueLogoFallback.textContent = config.identity.fallbackLogoText;
    refs.mosqueLogoFallback.classList.remove("is-hidden");
  }

  setPrayerPanelPosition(refs, config.layout.prayerPanelPosition);
}

export function applyRuntimePresentationConfig(refs, typedConfig) {
  const profile = typedConfig?.display_profile || {};
  const settings = typedConfig?.system_settings || {};
  const theme = profile.theme || {};
  const mapped = {
    identity: {
      ...VISUAL_CONFIG.identity,
      mosqueName: settings.mosque_name || settings.mosqueName || VISUAL_CONFIG.identity.mosqueName,
      mosqueAddress: settings.mosque_address || settings.mosqueAddress || VISUAL_CONFIG.identity.mosqueAddress,
      logoUrl: settings.logo_url || settings.logoUrl || VISUAL_CONFIG.identity.logoUrl,
    },
    layout: {
      ...VISUAL_CONFIG.layout,
      prayerPanelPosition: profile.prayer_panel_side || profile.prayerPanelPosition || VISUAL_CONFIG.layout.prayerPanelPosition,
    },
    theme: {
      ...VISUAL_CONFIG.theme,
      headerBackground: theme.header_bg || VISUAL_CONFIG.theme.headerBackground,
      headerText: theme.header_text || VISUAL_CONFIG.theme.headerText,
      runningBackground: theme.running_bg || VISUAL_CONFIG.theme.runningBackground,
      runningText: theme.running_text || VISUAL_CONFIG.theme.runningText,
      runningFontSize: theme.running_text_font_size_px,
      runningLabelBackground: theme.running_label_bg || VISUAL_CONFIG.theme.runningLabelBackground,
      runningLabelText: theme.running_label_text || VISUAL_CONFIG.theme.runningLabelText,
      prayerPanelBackground: theme.prayer_panel_bg || VISUAL_CONFIG.theme.prayerPanelBackground,
      prayerRowBackground: theme.prayer_row_bg || VISUAL_CONFIG.theme.prayerRowBackground,
      prayerTitleText: theme.prayer_title_text || VISUAL_CONFIG.theme.prayerTitleText,
      prayerTimeText: theme.prayer_time_text || VISUAL_CONFIG.theme.prayerTimeText,
      prayerHighlightBackground: theme.prayer_highlight_bg || VISUAL_CONFIG.theme.prayerHighlightBackground,
      prayerHighlightTitle: theme.prayer_highlight_title || VISUAL_CONFIG.theme.prayerHighlightTitle,
      prayerHighlightTime: theme.prayer_highlight_time || VISUAL_CONFIG.theme.prayerHighlightTime,
      stageBackground: theme.canvas_bg || VISUAL_CONFIG.theme.stageBackground,
      accent: theme.accent || VISUAL_CONFIG.theme.accent,
    },
  };

  activeRuntime = typedConfig;
  applyVisualConfig(refs, mapped);
  for (const [element, visible] of [
    [refs.clockTime, profile.header_show_clock !== false],
    [refs.clockDate, profile.header_show_gregorian_date !== false],
    [refs.mosqueName?.closest?.(".header-identity"), profile.header_show_mosque !== false],
    [refs.hijriDate, profile.header_show_hijri_date === true],
  ]) if (element) element.classList.toggle("is-hidden", !visible);
  stateAssetRequest = null;
  stateMediaResolver?.clear();
  setRuntimeStatePolicies(new Map());
  renderPrayerRows(refs.prayerRows, null, new Date(), typedConfig);
}

export function setPrayerPanelPosition(refs, position) {
  const resolved = position === "right" ? "right" : "left";
  refs.tvBody.dataset.prayerPosition = resolved;
  refs.prayerPositionSelect.value = resolved;
}

export function renderPrayerRows(container, ramadanMode, now = new Date(), runtime = activeRuntime) {
  const strict = typeof document !== "undefined" && document.documentElement?.dataset?.playerMode === "production";
  const source = runtime ? calculatePrayerRows(runtime, now, ramadanMode, { strict }) :
    (strict ? [] : ramadanMode ? RAMADAN_PRAYERS : DEFAULT_PRAYERS);
  let highlightedName = "";
  try { highlightedName = getNextPrayerName(source, now, runtime?.system_settings?.timezone); } catch {}
  if (!source.length) {
    if (container.dataset) delete container.dataset.prayerCount;
    container.innerHTML = '<div class="prayer-row">Jadwal belum tersedia</div>';
    return;
  }
  if (container.dataset) container.dataset.prayerCount = String(source.length);

  const html = source.map(([name, time]) => `
    <div class="prayer-row ${name === highlightedName ? "is-next" : ""}">
      <span class="prayer-name">${escapeHtml(name)}</span>
      <span class="prayer-time">${escapeHtml(time)}</span>
    </div>
  `).join("");
  if (container.innerHTML !== html) container.innerHTML = html;
}

export function renderState(snapshot, refs, {schedule=null,runtime=activeRuntime,previewAssetUrl=undefined}={}) {
  const { definition } = snapshot;
  if (previewAssetUrl === undefined) requestRuntimeStateAsset(snapshot.state,runtime);
  else {
    // The authenticated CMS resolves preview media; never call the device gateway.
    const base = VISUAL_CONFIG.stateScreens[snapshot.state];
    setRuntimeStatePolicies(base?.customizable && previewAssetUrl ? new Map([[snapshot.state, {assetUrl:previewAssetUrl}]]) : new Map());
  }
  const screenPolicy = getStateScreenPolicy(snapshot.state);

  refs.currentStateCode.textContent = snapshot.state;
  refs.remainingSeconds.textContent = String(snapshot.remainingSeconds);
  refs.stateOverlay.dataset.tone = definition.tone || "normal";
  refs.stateOverlay.dataset.owner = screenPolicy.owner;
  refs.stateOverlay.dataset.renderMode = screenPolicy.renderMode;
  refs.stateBadge.textContent = snapshot.state.replaceAll("_", " ");
  const scheduleNames={subuh:"Subuh",dzuhur:"Dzuhur",ashar:"Ashar",maghrib:"Maghrib",isya:"Isya"};
  const prayerName=scheduleNames[schedule?.prayer];
  refs.stateTitle.textContent = ["PRE_ADHAN","IQAMAH_COUNTDOWN"].includes(snapshot.state) && prayerName ?
    definition.title+" "+prayerName : definition.title;
  refs.stateMessage.textContent = definition.message;

  applyStateAsset(refs.stateOverlay, screenPolicy);

  refs.stateOverlay.classList.toggle("is-hidden", !definition.overlay);
  const countdownMode=schedule?.presentation;
  // Full-frame countdown (above ticker) is a visual policy only; state/alarms are unchanged.
  refs.tvStage.dataset.countdownPresentation=["countdown","urgent"].includes(countdownMode)?countdownMode:"dedicated";

  const hasCountdown = Boolean(definition.countdownLabel && snapshot.remainingSeconds > 0);
  refs.stateOverlay.classList.toggle("has-live-countdown", hasCountdown);
  if (hasCountdown) {
    refs.countdownBox.classList.remove("is-hidden");
    refs.countdownLabel.textContent = snapshot.state === "SYURUQ" ? "Menuju Isyraq" : definition.countdownLabel;
    refs.countdownValue.textContent = formatSeconds(snapshot.remainingSeconds);
  } else {
    refs.countdownBox.classList.add("is-hidden");
  }

  const runningTextVisible = shouldShowRunningText(snapshot.state);
  refs.tvStage.classList.toggle("running-text-hidden", !runningTextVisible);

  renderPrayerRows(refs.prayerRows, snapshot.ramadanMode, new Date(), runtime);
  refs.ramadanToggle.checked = snapshot.ramadanMode;

  if (lastVisualState !== snapshot.state && definition.overlay) {
    restartStateTransition(refs.stateOverlay);
  }
  lastVisualState = snapshot.state;
}

// Resolve only the screen being displayed, not all nine screen images on Home.
function requestRuntimeStateAsset(state, runtime=activeRuntime) {
  if (stateAssetRequest?.state === state && stateAssetRequest?.config === runtime) return;
  const request = { state, config: runtime };
  stateAssetRequest = request;
  setRuntimeStatePolicies(new Map());
  const mediaId = findDedicatedScreenMedia(runtime, state);
  if (!mediaId || !runtime?.revision_id) return;
  if (!stateMediaResolver) stateMediaResolver = new PrivateMediaResolver();
  stateMediaResolver.resolve(mediaId, runtime.revision_id).then(assetUrl => {
    // A previous state or revision can complete after a new one has arrived.
    if (stateAssetRequest !== request) return;
    setRuntimeStatePolicies(new Map([[state, { assetUrl }]]));
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("mjhk:state-assets-ready"));
  }).catch(() => {
    // Keep the built-in template when the private asset is unavailable.
    // Retry on the next state entry or revision application.
  });
}

export function updateClock(timeEl, dateEl, hijriEl, now = new Date(), settings = {}) {
  const timezone = settings?.timezone || "Asia/Jakarta";
  try {
    timeEl.textContent = new Intl.DateTimeFormat("id-ID", {
      timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(now);
    dateEl.textContent = new Intl.DateTimeFormat("id-ID", {
      timeZone: timezone, weekday: "long", day: "2-digit", month: "long", year: "numeric",
    }).format(now);
    hijriEl.textContent = formatHijriDate(now, settings || {});
  } catch {
    timeEl.textContent = "--:--";
    dateEl.textContent = "Timezone belum valid";
    hijriEl.textContent = "--";
  }
}

function applyStateAsset(stateOverlay, policy) {
  const assetUrl = typeof policy.assetUrl === "string" && policy.assetUrl.trim()
    ? policy.assetUrl.trim()
    : "";

  stateOverlay.classList.toggle("has-state-asset", Boolean(assetUrl));
  stateOverlay.style.removeProperty("--state-asset");

  if (assetUrl) {
    stateOverlay.style.setProperty("--state-asset", `url("${cssUrl(assetUrl)}")`);
  }
}

function restartStateTransition(element) {
  element.classList.remove("state-enter");
  void element.offsetWidth;
  element.classList.add("state-enter");
}

function getNextPrayerName(prayers, now, timezone) {
  const parts = new Intl.DateTimeFormat("en-GB",{timeZone:timezone || "Asia/Jakarta",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
  const currentMinutes = Number(parts.find(p=>p.type==="hour")?.value)*60 + Number(parts.find(p=>p.type==="minute")?.value);
  const chronological = prayers
    .map(([name, time]) => ({
      name,
      minutes: toMinutes(time),
    }))
    .sort((a, b) => a.minutes - b.minutes);

  const upcoming = chronological.find((item) => item.minutes >= currentMinutes);
  return upcoming?.name || chronological[0]?.name || "";
}

function toMinutes(value) {
  const [hours, minutes] = String(value).split(":").map(Number);
  return (hours * 60) + minutes;
}

function formatSeconds(total) {
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function cssUrl(value) {
  return String(value).replaceAll('"', '\\"');
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
