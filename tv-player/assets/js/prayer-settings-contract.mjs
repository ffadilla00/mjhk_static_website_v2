// Shared CMS/runtime contract. The astronomical formula is unchanged.
const DEFAULTS = { fajrAngle:20, ishaAngle:18, asrFactor:1, imsakOffsetMinutes:10, syuruqAdjustmentMinutes:0 };
const KEYS = new Set(["method","calculation_method","fajr_angle","fajrAngle","isha_angle","ishaAngle","asr_factor","asrFactor","imsak_offset_minutes","syuruq_adjustment_minutes"]);
const METHODS = new Set(["kemenag","indonesia","custom","default"]);
function invalid(field) { throw new Error("Konfigurasi tidak valid: " + field); }
export function strictNumber(value, min, max, field, integer=false) {
  if ((typeof value !== "number" && typeof value !== "string") || String(value).trim()==="") invalid(field);
  const n = Number(value);
  if (!Number.isFinite(n) || n<min || n>max || (integer && !Number.isInteger(n))) invalid(field);
  return n;
}
function alias(obj, a, b, fallback, normalize) {
  const read = key => Object.prototype.hasOwnProperty.call(obj,key) ? normalize(obj[key],key) : undefined;
  const v=read(a), w=read(b);
  if (v!==undefined && w!==undefined && v!==w) invalid(a+" / "+b+" konflik");
  return v ?? w ?? fallback;
}
export function resolvePrayerCalculationConfig(value, settings={}) {
  const obj=value===undefined ? {} : value;
  if (!obj || typeof obj!=="object" || Array.isArray(obj)) invalid("Prayer Calculation Config harus object");
  for (const key of Object.keys(obj)) if (!KEYS.has(key)) invalid("parameter JSON tidak didukung: "+key);
  alias(obj,"method","calculation_method","default",(v,k)=>{
    if (typeof v!=="string" || !METHODS.has(v.trim().toLowerCase())) invalid(k);
    return v.trim().toLowerCase();
  });
  const angle=(v,k)=>strictNumber(v,0.001,89.999,k);
  const factor=(v,k)=>strictNumber(v,0.001,2,k);
  const jsonImsak=alias(obj,"imsak_offset_minutes","imsak_offset_minutes",DEFAULTS.imsakOffsetMinutes,(v,k)=>strictNumber(v,0,60,k,true));
  const jsonSyuruq=alias(obj,"syuruq_adjustment_minutes","syuruq_adjustment_minutes",DEFAULTS.syuruqAdjustmentMinutes,(v,k)=>strictNumber(v,-30,30,k,true));
  return {
    fajrAngle:alias(obj,"fajr_angle","fajrAngle",DEFAULTS.fajrAngle,angle),
    ishaAngle:alias(obj,"isha_angle","ishaAngle",DEFAULTS.ishaAngle,angle),
    asrFactor:alias(obj,"asr_factor","asrFactor",DEFAULTS.asrFactor,factor),
    imsakOffsetMinutes:settings.imsak_offset_minutes!==undefined?strictNumber(settings.imsak_offset_minutes,0,60,"imsak_offset_minutes",true):jsonImsak,
    syuruqAdjustmentMinutes:settings.syuruq_adjustment_minutes!==undefined?strictNumber(settings.syuruq_adjustment_minutes,-30,30,"syuruq_adjustment_minutes",true):jsonSyuruq,
  };
}
export function countdownPresentation(state, remainingSeconds, settings={}) {
  const key=state==="IQAMAH_COUNTDOWN"?"fullscreen_iqamah_threshold_minutes":
    ["PRE_ADHAN","FRIDAY_PRE_ADHAN"].includes(state)?"fullscreen_adhan_threshold_minutes":null;
  if (!key || remainingSeconds<=0) return "dedicated";
  // Legacy snapshots without this field preserve the original dedicated view.
  const limit=settings[key]===undefined ? 0 :
    strictNumber(settings[key],0,key.includes("iqamah")?60:30,key,true);
  return remainingSeconds<=limit*60 ? "urgent" : "countdown";
}
export function validatePrayerSettingsContract(settings, rules, { requireFridayAutomatic=true }={}) {
  if (!settings || !Array.isArray(rules)) invalid("Prayer Settings");
  if (typeof settings.timezone!=="string" || !settings.timezone.trim()) invalid("timezone");
  try { new Intl.DateTimeFormat("en",{timeZone:settings.timezone}).format(new Date(0)); } catch { invalid("timezone"); }
  strictNumber(settings.latitude,-89.999,89.999,"latitude");
  strictNumber(settings.longitude,-180,180,"longitude");
  resolvePrayerCalculationConfig(settings.prayer_calculation_config,settings);
  const ranges={hijri_adjustment_days:[-3,3],imsak_offset_minutes:[0,60],syuruq_adjustment_minutes:[-30,30],syuruq_wait_minutes:[0,60],isyraq_duration_minutes:[1,30],forbidden_before_maghrib_minutes:[0,30],fullscreen_adhan_threshold_minutes:[0,30],fullscreen_iqamah_threshold_minutes:[0,60],beep_adhan_count:[0,60],beep_iqamah_count:[0,60],beep_forbidden_count:[0,60],beep_isyraq_count:[0,60],beep_imsak_count:[0,60]};
  for (const [key,[min,max]] of Object.entries(ranges)) strictNumber(settings[key],min,max,key,true);
  if (!["auto","force_on","force_off","on","off"].includes(settings.ramadan_mode)) invalid("ramadan_mode");
  if (!["manual","duration"].includes(settings.jumat_prayer_end_mode)) invalid("jumat_prayer_end_mode");
  if (settings.jumat_prayer_end_mode==="duration") strictNumber(settings.jumat_prayer_duration_minutes,1,60,"jumat_prayer_duration_minutes",true);
  const seen=new Set();
  for (const r of rules) {
    if (!r || !["subuh","dzuhur","ashar","maghrib","isya","jumat"].includes(r.prayer_code) || seen.has(r.prayer_code) || typeof r.enabled!=="boolean") invalid("prayer_rules");
    seen.add(r.prayer_code);
    if (!r.enabled) continue;
    for (const [key,min,max] of [["time_adjustment_minutes",-60,60],["adhan_countdown_minutes",0,30],["adhan_pause_minutes",r.prayer_code==="jumat"&&settings.jumat_prayer_end_mode==="duration"?1:0,60]]) strictNumber(r[key],min,max,r.prayer_code+"."+key,true);
    if (r.prayer_code==="jumat") {
      if (requireFridayAutomatic && settings.jumat_prayer_end_mode!=="duration") invalid("Jumat aktif: pilih mode selesai Berdasarkan Durasi");
    } else for (const [key,min,max] of [["iqamah_countdown_minutes",0,60],["iqamah_pause_seconds",0,300],["prayer_duration_minutes",1,60]]) strictNumber(r[key],min,max,r.prayer_code+"."+key,true);
  }
}
