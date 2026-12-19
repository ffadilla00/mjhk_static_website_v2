const DEFAULTS = Object.freeze({
  fajrAngle: 20,
  ishaAngle: 18,
  asrFactor: 1,
  imsakOffsetMinutes: 10,
  syuruqAdjustmentMinutes: 0,
});

const ORDER = Object.freeze(["subuh", "syuruq", "dzuhur", "ashar", "maghrib", "isya"]);

export function calculatePrayerRows(runtime, date = new Date()) {
  const settings = runtime?.system_settings || {};
  const rules = new Map((runtime?.prayer_rules || []).map((rule) => [rule.prayer_code, rule]));
  const coordinates = {
    latitude: Number(settings.latitude),
    longitude: Number(settings.longitude),
  };

  if (!Number.isFinite(coordinates.latitude) || !Number.isFinite(coordinates.longitude)) {
    return fallbackRows(runtime, rules);
  }

  const timezone = settings.timezone || "Asia/Jakarta";
  const config = resolveCalculationConfig(settings.prayer_calculation_config);
  const parts = localDateParts(date, timezone);
  const solar = solarTimes(parts.year, parts.month, parts.day, coordinates, config);

  const values = {
    subuh: addMinutes(solar.fajr, ruleAdjustment(rules, "subuh")),
    syuruq: addMinutes(solar.sunrise, config.syuruqAdjustmentMinutes),
    dzuhur: addMinutes(solar.solarNoon, ruleAdjustment(rules, "dzuhur")),
    ashar: addMinutes(solar.asr, ruleAdjustment(rules, "ashar")),
    maghrib: addMinutes(solar.sunset, ruleAdjustment(rules, "maghrib")),
    isya: addMinutes(solar.isha, ruleAdjustment(rules, "isya")),
  };

  const ramadan = settings.ramadan_mode === "on" ||
    (settings.ramadan_mode === "auto" && isRamadan(date, settings.hijri_adjustment_days));
  const display = ORDER.map((code) => {
    if (ramadan && code === "syuruq") {
      return ["Imsak", addMinutes(values.subuh, -config.imsakOffsetMinutes)];
    }
    return [displayName(rules, code), values[code]];
  });

  return display.map(([name, value]) => [name, formatClock(value, timezone)]);
}

function fallbackRows(runtime, rules) {
  const fallback = [
    ["subuh", "04:33"], ["syuruq", "05:44"], ["dzuhur", "11:52"],
    ["ashar", "15:05"], ["maghrib", "17:54"], ["isya", "19:02"],
  ];
  return fallback.map(([code, time]) => [displayName(rules, code), time]);
}

function resolveCalculationConfig(value) {
  const config = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const method = String(config.method || config.calculation_method || "").toLowerCase();
  const methodDefaults = method.includes("kemenag") || method.includes("indonesia")
    ? { fajrAngle: 20, ishaAngle: 18 }
    : {};
  return {
    fajrAngle: numberValue(config.fajr_angle ?? config.fajrAngle, methodDefaults.fajrAngle ?? DEFAULTS.fajrAngle),
    ishaAngle: numberValue(config.isha_angle ?? config.ishaAngle, methodDefaults.ishaAngle ?? DEFAULTS.ishaAngle),
    asrFactor: numberValue(config.asr_factor ?? config.asrFactor, DEFAULTS.asrFactor),
    imsakOffsetMinutes: numberValue(config.imsak_offset_minutes, DEFAULTS.imsakOffsetMinutes),
    syuruqAdjustmentMinutes: numberValue(config.syuruq_adjustment_minutes, DEFAULTS.syuruqAdjustmentMinutes),
  };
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
  const hourAngle = Math.acos(clamp(numerator / denominator, -1, 1));
  return transit + direction * toDeg(hourAngle) / 360;
}

function localDateParts(date, timezone) {
  const values = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  return Object.fromEntries(values.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
}

function formatClock(julian, timezone) {
  const date = new Date((julian - 2440587.5) * 86400000);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false,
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
  const defaults = { subuh: "Subuh", syuruq: "Syuruq", dzuhur: "Dzuhur", ashar: "Ashar", maghrib: "Maghrib", isya: "Isya" };
  return rules.get(code)?.display_name || defaults[code] || code;
}

function isRamadan(date, adjustmentDays = 0) {
  const shifted = new Date(date.getTime() + Number(adjustmentDays || 0) * 86400000);
  const parts = new Intl.DateTimeFormat("en-u-ca-islamic", { month: "numeric" }).formatToParts(shifted);
  return Number(parts.find((part) => part.type === "month")?.value) === 9;
}

function numberValue(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function degNorm(value) { return ((value % 360) + 360) % 360; }
function sin(value) { return Math.sin(toRad(value)); }
function cos(value) { return Math.cos(toRad(value)); }
function asin(value) { return toDeg(Math.asin(clamp(value, -1, 1))); }
function toRad(value) { return value * Math.PI / 180; }
function toDeg(value) { return value * 180 / Math.PI; }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
