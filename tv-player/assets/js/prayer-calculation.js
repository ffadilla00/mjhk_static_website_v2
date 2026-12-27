import { resolvePrayerCalculationConfig } from "./prayer-settings-contract.mjs";

const DEFAULTS = Object.freeze({
  fajrAngle: 20,
  ishaAngle: 18,
  asrFactor: 1,
  imsakOffsetMinutes: 10,
  syuruqAdjustmentMinutes: 0,
});

const ORDER = Object.freeze(["subuh", "syuruq", "dzuhur", "ashar", "maghrib", "isya"]);

const DAY_MS = 86400000;
const dayCache = new WeakMap();

export function prayerDateParts(date, timezone) {
  return localDateParts(date, timezone);
}

export function shiftPrayerDate(parts, offset) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offset));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function prayerDateKey(parts) {
  return [parts.year, String(parts.month).padStart(2, "0"), String(parts.day).padStart(2, "0")].join("-");
}

// Single source of minute-aligned UTC instants for both display and runtime.
// Always throws on missing/invalid calculation prerequisites; never schedules fallback rows.
export function calculatePrayerDay(runtime, parts) {
  if (!runtime || typeof runtime !== "object") throw new Error("Konfigurasi jadwal belum tersedia");
  const settings = runtime.system_settings || {};
  const timezone = settings.timezone;
  if (typeof timezone !== "string" || !timezone.trim()) throw new Error("Timezone CMS belum valid");
  const coordinates = { latitude: Number(settings.latitude), longitude: Number(settings.longitude) };
  if (settings.latitude == null || settings.longitude == null ||
      settings.latitude === "" || settings.longitude === "" ||
      !Number.isFinite(coordinates.latitude) || Math.abs(coordinates.latitude) >= 90 ||
      !Number.isFinite(coordinates.longitude) || Math.abs(coordinates.longitude) > 180) {
    throw new Error("Koordinat CMS belum valid");
  }
  // Timezone must resolve even when the day is passed explicitly.
  localDateParts(new Date(Date.UTC(parts.year, parts.month - 1, parts.day)), timezone);
  const key = prayerDateKey(parts);
  let cached = dayCache.get(runtime);
  if (cached?.has(key)) return cached.get(key);
  const rules = new Map((runtime.prayer_rules || []).map(rule => [rule.prayer_code, rule]));
  const config = resolvePrayerCalculationConfig(settings.prayer_calculation_config, settings);
  if (config.fajrAngle <= 0 || config.fajrAngle >= 90 || config.ishaAngle <= 0 ||
      config.ishaAngle >= 90 || config.asrFactor <= 0 || config.asrFactor > 2 ||
      !Number.isInteger(config.imsakOffsetMinutes) || config.imsakOffsetMinutes < 0 || config.imsakOffsetMinutes > 60 ||
      !Number.isInteger(config.syuruqAdjustmentMinutes) || Math.abs(config.syuruqAdjustmentMinutes) > 30)
    throw new Error("Parameter perhitungan CMS belum valid");
  for (const rule of rules.values()) {
    const adj = rule.time_adjustment_minutes ?? 0;
    if (!Number.isInteger(adj) || Math.abs(adj) > 60) throw new Error("Adjustment salat CMS belum valid");
  }
  const solar = solarTimes(parts.year, parts.month, parts.day, coordinates, config);
  const values = {
    subuh: addMinutes(solar.fajr, ruleAdjustment(rules, "subuh")),
    syuruq: addMinutes(solar.sunrise, config.syuruqAdjustmentMinutes),
    dzuhur: addMinutes(solar.solarNoon, ruleAdjustment(rules, "dzuhur")),
    ashar: addMinutes(solar.asr, ruleAdjustment(rules, "ashar")),
    maghrib: addMinutes(solar.sunset, ruleAdjustment(rules, "maghrib")),
    isya: addMinutes(solar.isha, ruleAdjustment(rules, "isya")),
  };
  values.imsak = addMinutes(values.subuh, -config.imsakOffsetMinutes);
  values.jumat = addMinutes(solar.solarNoon, ruleAdjustment(rules, "jumat"));
  const times = Object.freeze(Object.fromEntries(Object.entries(values).map(([code, value]) =>
    [code, Math.floor((value - 2440587.5) * DAY_MS / 60000) * 60000])));
  if (Object.values(times).some(value => !Number.isFinite(value))) throw new Error("Jadwal astronomis tidak tersedia");
  for (let i = 1; i < ORDER.length; i++) {
    if (times[ORDER[i]] <= times[ORDER[i-1]]) throw new Error("Urutan jadwal CMS tidak valid");
  }
  const result = Object.freeze({ key, weekday: new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay(), timezone, times });
  if (!cached) { cached = new Map(); dayCache.set(runtime, cached); }
  cached.set(key, result);
  if (cached.size > 5) cached.delete(cached.keys().next().value);
  return result;
}

export function calculatePrayerRows(runtime, date = new Date(), ramadanOverride = null, { strict = false } = {}) {
  const settings = runtime?.system_settings || {};
  const rules = new Map((runtime?.prayer_rules || []).map(rule => [rule.prayer_code, rule]));
  const timezone = settings.timezone || "Asia/Jakarta";
  try {
    const ramadan = resolveRamadanMode(settings,date,ramadanOverride);
    const day = calculatePrayerDay(runtime, localDateParts(date, timezone));
    const codes = [...ORDER];
    if (day.weekday === 5 && rules.get("jumat")?.enabled === true) codes[2] = "jumat";
    if (ramadan) codes.unshift("imsak");
    return codes.map(code => [displayName(rules, code), formatEpochClock(day.times[code], timezone)]);
  } catch {
    if (strict) return [];
    let ramadan = false;
    try { ramadan = resolveRamadanMode(settings,date,ramadanOverride); } catch {}
    let offset = DEFAULTS.imsakOffsetMinutes;
    try { offset = resolvePrayerCalculationConfig(settings.prayer_calculation_config,settings).imsakOffsetMinutes; } catch {}
    return fallbackRows(rules, ramadan, offset);
  }
}

function fallbackRows(rules,ramadan,offset) {
  const fallback = [
    ["subuh", "04:33"], ["syuruq", "05:44"], ["dzuhur", "11:52"],
    ["ashar", "15:05"], ["maghrib", "17:54"], ["isya", "19:02"],
  ];
  const rows = fallback.map(([code,time]) => [displayName(rules,code),time]);
  if (ramadan) {
    const minutes = ((4*60+33-offset)%1440+1440)%1440;
    rows.unshift(["Imsak", String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0")]);
  }
  return rows;
}

function solarTimes(year, month, day, coordinates, config) {
  const jd = Date.UTC(year, month - 1, day) / 86400000 + 2440587.5;
  const n = Math.round(jd - 2451545.0 + 0.0008);
  const jstar = n - coordinates.longitude / 360;
  const meanAnomaly = degNorm(357.5291 + 0.98560028 * jstar);
  const equation = 1.9148 * sin(meanAnomaly) + 0.0200 * sin(2 * meanAnomaly) + 0.0003 * sin(3 * meanAnomaly);
  const eclipticLongitude = degNorm(meanAnomaly + equation + 180 + 102.9372);
  const solarTransit = 2451545 + jstar + 0.0053 * sin(meanAnomaly) - 0.0069 * sin(2 * eclipticLongitude);
  const declination = asin(sin(eclipticLongitude) * sin(23.44));
  const noon = solarTransit;
  return {
    solarNoon: noon,
    sunrise: eventJulian(solarTransit, coordinates.latitude, declination, -0.833, -1),
    sunset: eventJulian(solarTransit, coordinates.latitude, declination, -0.833, 1),
    fajr: eventJulian(solarTransit, coordinates.latitude, declination, -config.fajrAngle, -1),
    isha: eventJulian(solarTransit, coordinates.latitude, declination, -config.ishaAngle, 1),
    asr: eventJulian(solarTransit, coordinates.latitude, declination,
      toDeg(Math.atan(1 / (config.asrFactor + Math.tan(Math.abs(toRad(coordinates.latitude - declination)))))), 1),
  };
}

function eventJulian(transit, latitude, declination, altitude, direction) {
  const numerator = sin(altitude) - sin(latitude) * sin(declination);
  const denominator = cos(latitude) * cos(declination);
  const ratio = numerator / denominator;
  const hourAngle = Math.abs(ratio) <= 1 ? Math.acos(ratio) : NaN;
  return transit + direction * toDeg(hourAngle) / 360;
}

function localDateParts(date, timezone) {
  const values = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  return Object.fromEntries(values.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
}

function formatEpochClock(epoch, timezone) {
  const date = new Date(epoch);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const hh = Number(parts.find((part) => part.type === "hour")?.value || 0);
  const mm = Number(parts.find((part) => part.type === "minute")?.value || 0);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function addMinutes(julian, minutes) {
  return julian + Number(minutes || 0) / 1440;
}

function ruleAdjustment(rules, code) {
  return Number(rules.get(code)?.time_adjustment_minutes || 0);
}

function displayName(rules, code) {
  const defaults = { jumat: "Jumat", imsak: "Imsak", subuh: "Subuh", syuruq: "Syuruq", dzuhur: "Dzuhur", ashar: "Ashar", maghrib: "Maghrib", isya: "Isya" };
  return rules.get(code)?.display_name || defaults[code] || code;
}

export function resolveRamadanMode(settings={}, date=new Date(), override=null) {
  if (typeof override === "boolean") return override;
  return ["on", "force_on"].includes(settings.ramadan_mode) ||
    (settings.ramadan_mode === "auto" && isRamadan(date,settings.hijri_adjustment_days,settings.timezone || "Asia/Jakarta"));
}

function isRamadan(date, adjustmentDays = 0, timezone="Asia/Jakarta") {
  const shifted = adjustedHijriDate(date, adjustmentDays);
  const parts = new Intl.DateTimeFormat("en-u-ca-islamic", { month: "numeric", timeZone: timezone }).formatToParts(shifted);
  return Number(parts.find((part) => part.type === "month")?.value) === 9;
}

export function adjustedHijriDate(date, adjustmentDays = 0) {
  const days = Number.isInteger(adjustmentDays) && Math.abs(adjustmentDays) <= 3 ? adjustmentDays : 0;
  return new Date(date.getTime() + days * DAY_MS);
}

export function formatHijriDate(date, settings = {}) {
  return new Intl.DateTimeFormat("id-ID-u-ca-islamic", {
    day: "numeric", month: "long", year: "numeric",
    timeZone: settings.timezone || "Asia/Jakarta",
  }).format(adjustedHijriDate(date, settings.hijri_adjustment_days));
}

function degNorm(value) { return ((value % 360) + 360) % 360; }
function sin(value) { return Math.sin(toRad(value)); }
function cos(value) { return Math.cos(toRad(value)); }
function asin(value) { return toDeg(Math.asin(clamp(value, -1, 1))); }
function toRad(value) { return value * Math.PI / 180; }
function toDeg(value) { return value * 180 / Math.PI; }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
