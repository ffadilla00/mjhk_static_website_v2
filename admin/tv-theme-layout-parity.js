import {createPreviewFrame,readPreviewSources,readDedicatedPreview,projectPreviewProfile,previewSeconds,setPreviewStateOptions} from "./tv-preview-source.mjs";
import {getStateDefinition} from "../tv-player/assets/js/states.js";

const $=id=>document.getElementById(id);
const db=window.mjhkSupabase;
const frame=createPreviewFrame($("tvPreviewMount"));
setPreviewStateOptions($("previewState"));
let sources=null, home=null, assetUrl=null, assetState=null, assetGeneration=0, sourceGeneration=0, sourceError="", assetError="";
function status() {
  const text=sourceError||assetError;
  $("previewStatus").textContent = text || (sources?"Preview lokal • sumber CMS":"Memuat sumber CMS...");
}
function buildPayload() {
  const sourceProfile=window.mjhkThemePreviewProfile;
  if(!sourceProfile || !sources)return null;
  const profile=projectPreviewProfile(sourceProfile);
  profile.prayer_panel_side=$("prayerPanelSide").value;
  for(const [field,id] of Object.entries({header_show_clock:"headerShowClock",header_show_mosque:"headerShowMosque",
    header_show_gregorian_date:"headerShowGregorianDate",header_show_hijri_date:"headerShowHijriDate"})) profile[field]=$(id).checked;
  for(const [field,id,min,max] of [["default_slide_duration_seconds","slideDuration",1,300],["running_text_speed_px_per_second","runningSpeed",1,500]]) {
    const n=Number($(id).value); if(Number.isFinite(n)&&n>=min&&n<=max) profile[field]=n;
  }
  profile.theme={...profile.theme};
  for(const input of document.querySelectorAll("#themeFields [data-theme-key]")) {
    if(/^#[0-9a-f]{6}$/i.test(input.value.trim())) profile.theme[input.dataset.themeKey]=input.value.trim();
  }
  const size=Number($("runningFontSize").value);
  if(Number.isInteger(size)&&size>=20&&size<=48) profile.theme.running_text_font_size_px=size;
  const selectedHome=home?.profileId===profile.id?home:null;
  if(selectedHome)profile.home_duration_seconds=selectedHome.duration;
  const state=$("previewState").value;
  return {config:{...sources,display_profile:profile},state,prayer:$("previewPrayer").value,
    ramadan:$("previewRamadan").value,remaining:Math.max(0,Math.min(previewSeconds(state,$("previewPrayer").value,sources),Number($("previewRemaining").value)||0)),
    homeUrl:selectedHome?.url||null,stateAssetUrl:assetState===state?assetUrl:null};
}
function sendPreview() {const payload=buildPayload();if(payload)frame.set(payload);}
async function refreshAsset() {
  const generation=++assetGeneration;
  const state=$("previewState").value;
  assetUrl=null;assetState=state;assetError="";sendPreview();
  try {
    const url=await readDedicatedPreview(db,state);
    if(generation!==assetGeneration)return;
    assetUrl=url?.url||null;
    if(url?.draft)assetError="Gambar dedicated masih draft. Preview saja, belum eligible untuk revision.";
    sendPreview();
  } catch {if(generation===assetGeneration)assetError="Media dedicated tidak dapat dimuat. Menampilkan template."; }
  if(generation===assetGeneration)status();
}
function resetRemaining() {
  const state=$("previewState").value;
  const hasCountdown=Boolean(getStateDefinition(state).countdownLabel);
  $("previewRemainingLabel").hidden=!hasCountdown;
  const seconds=previewSeconds(state,$("previewPrayer").value,sources);
  $("previewRemaining").max=String(seconds||1);
  $("previewRemaining").min=seconds?"1":"0";
  $("previewRemaining").value=String(seconds);
}
async function refreshSources() {
  const generation=++sourceGeneration;
  sourceError="";sources=null;status();
  try {
    const result=await readPreviewSources(db);
    if(generation!==sourceGeneration)return;
    sources=result;resetRemaining();sendPreview();await refreshAsset();
  } catch {if(generation===sourceGeneration)sourceError="Sumber preview tidak dapat dimuat. Klik Refresh.";}
  if(generation===sourceGeneration)status();
}
window.mjhkThemePreviewRefresh=sendPreview;
window.addEventListener("mjhk:tv-home-preview",event=>{home=event.detail;sendPreview();});
home=window.mjhkHomePreview||null;
document.addEventListener("input",event=>{
  if(event.target.matches("#themeFields input,#slideDuration,#runningSpeed,#runningFontSize,#previewRemaining"))sendPreview();
});
document.addEventListener("change",event=>{
  if(event.target.matches("#prayerPanelSide,#headerShowClock,#headerShowMosque,#headerShowGregorianDate,#headerShowHijriDate,#previewRamadan,#themeFields input"))sendPreview();
});
$("previewState").addEventListener("change",()=>{resetRemaining();void refreshAsset();});
$("previewPrayer").addEventListener("change",()=>{resetRemaining();sendPreview();});
$("refreshBtn").addEventListener("click",()=>void refreshSources());
void refreshSources();
