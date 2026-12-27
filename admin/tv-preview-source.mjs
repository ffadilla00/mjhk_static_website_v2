// M2-B3.3A. Admin source -> isolated preview. No revision, device session or command writes.
import { DEDICATED_STATE_CODES, findDedicatedScreenMedia } from "../tv-player/assets/js/dedicated-screen-media.mjs";
import { PRESENTATION_STATES } from "../tv-player/assets/js/presentation-scheduler.js";
import { getStateDefinition } from "../tv-player/assets/js/states.js";

export const PREVIEW_TARGET_CODE = "MJHK-6A1CCCFD7F842D6F";
export function filterPreviewTicker(items, links, targetId) {
  const selected = new Set(links.filter(x=>targetId && x.device_id===targetId).map(x=>x.running_text_id));
  return items.filter(x=>x.active===true && (x.device_scope==="all" || (x.device_scope==="selected" && selected.has(x.id))))
    .map(x=>({id:x.id,text:x.text_content,enabled:true,priority:x.priority,sort_order:x.sort_order,
      starts_at:x.starts_at,ends_at:x.ends_at,weekdays:x.weekdays===undefined?[0,1,2,3,4,5,6]:(Array.isArray(x.weekdays)?x.weekdays:[]),state_scope:x.state_scope}));
}
function unwrap(result) { if(result.error) throw result.error; return result.data; }
export async function readPreviewSources(db) {
  const auth=await db.auth.getSession();
  if(auth.error || !auth.data?.session) throw new Error("Session admin diperlukan");
  const target=unwrap(await db.from("tv_devices").select("id").eq("device_code",PREVIEW_TARGET_CODE).single());
  const [settings,rules,ticker,links] = await Promise.all([
    db.from("tv_system_settings").select("*").eq("id",1).single(),
    db.from("tv_prayer_rules").select("*").eq("enabled",true),
    db.from("tv_running_text").select("id,text_content,active,device_scope,priority,sort_order,starts_at,ends_at,weekdays,state_scope").eq("active",true),
    db.from("tv_running_text_devices").select("running_text_id,device_id").eq("device_id",target.id),
  ]).then(results=>results.map(unwrap));
  // Only presentation/calculation fields; never pass credentials or session data to the frame.
  const keys=["mosque_name","mosque_address","logo_url","timezone","latitude","longitude","prayer_calculation_config",
    "hijri_adjustment_days","ramadan_mode","imsak_offset_minutes","syuruq_adjustment_minutes","syuruq_wait_minutes",
    "isyraq_duration_minutes","forbidden_before_maghrib_minutes","fullscreen_adhan_threshold_minutes","fullscreen_iqamah_threshold_minutes"];
  return {system_settings:Object.fromEntries(keys.filter(k=>Object.hasOwn(settings,k)).map(k=>[k,settings[k]])),
    prayer_rules:rules, running_text:filterPreviewTicker(ticker,links,target.id)};
}
// Draft content remains unpublished. Preview may render it, but all identity/storage
// conditions besides publication status are identical to the runtime contract.
export function findDedicatedDraftMedia(asset,content,state) {
  if(!content || !["draft","published"].includes(content.status))return null;
  return findDedicatedScreenMedia({state_assets:[asset],content:[{...content,status:"published"}]},state);
}
export async function readDedicatedPreview(db,state) {
  const code=DEDICATED_STATE_CODES[state];
  if(!code)return null;
  const assets=unwrap(await db.from("tv_state_assets").select("state_code,content_id,enabled").eq("state_code",code));
  if(assets.length!==1 || assets[0].enabled!==true || !assets[0].content_id) return null;
  const content=unwrap(await db.from("tv_content").select("id,status,content_type,source_type,source_id,metadata,storage_bucket,storage_path,storage_url").eq("id",assets[0].content_id));
  if(content.length!==1 || !findDedicatedDraftMedia(assets[0],content[0],state))return null;
  return {url:unwrap(await db.storage.from("tv-content").createSignedUrl(content[0].storage_path,3600)).signedUrl,
    draft:content[0].status==="draft"};
}
export function projectPreviewProfile(profile) {
  const keys=["id","is_default","prayer_panel_side","header_show_clock","header_show_mosque","header_show_gregorian_date",
    "header_show_hijri_date","default_slide_duration_seconds","running_text_speed_px_per_second","home_duration_seconds","theme"];
  return Object.fromEntries(keys.filter(k=>Object.hasOwn(profile,k)).map(k=>[k,profile[k]]));
}
export function previewSeconds(state,prayer,sources) {
  const settings=sources?.system_settings||{};
  const rule=sources?.prayer_rules?.find(r=>r.prayer_code===(state==="FRIDAY_PRE_ADHAN"?"jumat":prayer));
  const mins={PRE_ADHAN:rule?.adhan_countdown_minutes,FRIDAY_PRE_ADHAN:rule?.adhan_countdown_minutes,
    IQAMAH_COUNTDOWN:rule?.iqamah_countdown_minutes,SYURUQ:settings.syuruq_wait_minutes,ISYRAQ:settings.isyraq_duration_minutes}[state];
  const n=Number(mins);
  return Number.isInteger(n)&&n>=0&&n<=60?n*60:0;
}
export function createPreviewFrame(mount) {
  const viewport=document.createElement("div");
  viewport.className="tv-player-preview-viewport";
  const frame=document.createElement("iframe");
  frame.className="tv-player-preview-frame";
  frame.title="MJHK TV Player Live Preview";
  frame.src="../tv-player/preview.html";
  frame.referrerPolicy="no-referrer";
  frame.setAttribute("scrolling","no");
  viewport.append(frame); mount.replaceChildren(viewport);
  let current=null;
  function send() { if(current && frame.contentWindow) frame.contentWindow.postMessage({type:"mjhk-tv-theme-preview",payload:current},window.location.origin); }
  function scale() { if(viewport.clientWidth) frame.style.transform=`scale(${viewport.clientWidth/1920})`; }
  const receive=event=>{
    if(event.origin !== window.location.origin || event.source!==frame.contentWindow) return;
    if(event.data?.type==="mjhk-tv-theme-preview-ready") send();
  };
  window.addEventListener("message",receive);
  frame.addEventListener("load",()=>{scale();send();});
  const observer=typeof ResizeObserver==="function"?new ResizeObserver(scale):null;
  if(observer)observer.observe(viewport);else window.addEventListener("resize",scale);
  return {set(payload){current=payload;scale();send();},destroy(){observer?.disconnect();window.removeEventListener("resize",scale);window.removeEventListener("message",receive);viewport.remove();}};
}
export function setPreviewStateOptions(select) {
  const names={NORMAL:"Home",PRE_ADHAN:"Countdown Adzan",ADHAN:"Adzan",IQAMAH_COUNTDOWN:"Countdown Iqamah",
    IQAMAH:"Iqamah",SALAT:"Salat",PRAYER_PROHIBITION:"Larangan Salat",SYURUQ:"Syuruq",ISYRAQ:"Isyraq",IMSAK:"Imsak",
    FRIDAY_PRE_ADHAN:"Countdown Adzan Jumat",FRIDAY_KHUTBAH:"Khutbah Jumat",FRIDAY_SALAT:"Salat Jumat"};
  for(const state of PRESENTATION_STATES) {
    const option=document.createElement("option");option.value=state;
    option.textContent=names[state]||getStateDefinition(state).title;
    select.append(option);
  }
  const demo=document.createElement("option");demo.value="DEMO_SLIDESHOW";demo.textContent="Simulasi Home + slide contoh";select.append(demo);
}
