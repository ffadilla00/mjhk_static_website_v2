// CMS-only preview: same UI, clock, presentation binder and state policies as production.
// No player.js, device session, gateway resolver, revision store, scheduler execution or audio.
import {applyRuntimePresentationConfig,renderState,updateClock,renderPrayerRows,scaleStage} from "./ui.js";
import {PresentationBinder} from "./presentation-binding.js";
import {resolveRamadanMode} from "./prayer-calculation.js";
import {countdownPresentation} from "./prayer-settings-contract.mjs";
import {getStateDefinition} from "./states.js";
import {PRESENTATION_STATES} from "./presentation-scheduler.js";

const $=id=>document.getElementById(id);
document.documentElement.dataset.playerMode="production";
const refs=Object.fromEntries(["tvStage","tvBody","prayerPanel","prayerRows","prayerPositionSelect","mosqueLogo","mosqueLogoFallback",
  "mosqueName","mosqueAddress","clockTime","clockDate","hijriDate","currentStateCode","remainingSeconds","stateOverlay",
  "stateBadge","stateTitle","stateMessage","countdownBox","countdownLabel","countdownValue","ramadanToggle"].map(id=>[id,$(id)]));
const stage=refs.tvStage;
const mount=document.createElement("div");mount.id="presentationMount";mount.className="presentation-mount";
$("normalContent").append(mount);
let payload=null,config=null,homeUrl=null;
const binder=new PresentationBinder({root:stage,stage:mount,runningText:$("runningText"),emptyBehavior:"preserve",
  mediaResolver:{clear(){},async resolve(id){if(id==="preview-home"&&homeUrl)return homeUrl;throw new Error("Preview media unavailable");}}});
function localImageUrl(value) {
  if(!value || typeof value!=="string")return null;
  try {const u=new URL(value);return ["https:","http:","blob:"].includes(u.protocol)?u.href:null;}catch{return null;}
}
function renderClock() {
  if(!config||!payload)return;
  const now=new Date(),settings=config.system_settings;
  updateClock(refs.clockTime,refs.clockDate,refs.hijriDate,now,settings);
  let ramadan=false;
  try {ramadan=resolveRamadanMode(settings,now,payload.ramadan==="on"?true:payload.ramadan==="off"?false:null);}catch{}
  renderPrayerRows(refs.prayerRows,ramadan,now,config);
  binder.refreshTicker();
}
function applyDraft(data) {
  if(!data?.config?.display_profile||!data.config.system_settings||!Array.isArray(data.config.prayer_rules)||!Array.isArray(data.config.running_text))return;
  const state=PRESENTATION_STATES.includes(data.state)?data.state:"NORMAL";
  homeUrl=localImageUrl(data.homeUrl);
  payload=data;
  const demo=data.state==="DEMO_SLIDESHOW";
  const duration=Number(data.config.display_profile.default_slide_duration_seconds);
  const sample=Object.freeze({id:"preview-demo",type:"text",duration_seconds:Number.isFinite(duration)&&duration>=1&&duration<=300?duration:10,
    fullscreen:false,always_show:true,payload:{heading:"Contoh Slideshow",body:"Simulasi durasi slideshow dan tampilan TV. Konten ini tidak dipublikasikan."}});
  config=Object.freeze({...data.config,revision_id:"cms-preview",playlist_items:demo?[sample]:[],home_content_id:homeUrl?"preview-home":null});
  const remaining=Math.max(0,Math.min(3600,Math.floor(Number(data.remaining)||0)));
  const settings=config.system_settings;
  let ramadan=false,presentation="dedicated";
  try {
    ramadan=resolveRamadanMode(settings,new Date(),data.ramadan==="on"?true:data.ramadan==="off"?false:null);
    presentation=countdownPresentation(state,remaining,settings);
  }catch{}
  applyRuntimePresentationConfig(refs,config);
  binder.stop();
  binder.setConfig(config);
  binder.setPresentationState(state,{countdownTicker:["countdown","urgent"].includes(presentation)});
  renderState({state,definition:getStateDefinition(state),remainingSeconds:remaining,ramadanMode:ramadan},refs,
    {runtime:config,schedule:{prayer:data.prayer,presentation},previewAssetUrl:localImageUrl(data.stateAssetUrl)});
  $("scheduleWarning").hidden=!(state==="PRE_ADHAN"&&data.prayer==="maghrib"&&remaining>0&&remaining<=Number(settings.forbidden_before_maghrib_minutes)*60);
  if(demo)binder.start();
  renderClock();
}
window.addEventListener("message",event=>{
  if(window.parent===window || event.origin !== window.location.origin || event.source!==window.parent)return;
  if(event.data?.type==="mjhk-tv-theme-preview")applyDraft(event.data.payload);
});
scaleStage(stage);window.addEventListener("resize",()=>scaleStage(stage));
setInterval(renderClock,1000);
if(window.parent!==window)window.parent.postMessage({type:"mjhk-tv-theme-preview-ready"},window.location.origin);
