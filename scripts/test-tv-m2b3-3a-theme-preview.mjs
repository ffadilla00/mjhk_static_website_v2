import assert from "node:assert/strict";
import fs from "node:fs";
import {filterPreviewTicker,previewSeconds,readPreviewSources,readDedicatedPreview,projectPreviewProfile,PREVIEW_TARGET_CODE} from "../admin/tv-preview-source.mjs";
import {runningTextLine} from "../tv-player/assets/js/presentation-scheduler.js";
let passed=0;
async function test(label,fn){await fn();passed++;console.log("[PASS] "+label);}
const settings={timezone:"Asia/Jakarta",latitude:-6.21959,longitude:106.6013784,prayer_calculation_config:{},ramadan_mode:"auto",hijri_adjustment_days:0,
  imsak_offset_minutes:10,syuruq_adjustment_minutes:0,syuruq_wait_minutes:10,isyraq_duration_minutes:3,
  forbidden_before_maghrib_minutes:3,fullscreen_adhan_threshold_minutes:2,fullscreen_iqamah_threshold_minutes:1};
const rules=["subuh","dzuhur","ashar","maghrib","isya","jumat"].map(prayer_code=>({prayer_code,enabled:true,
  adhan_countdown_minutes:5,iqamah_countdown_minutes:7,time_adjustment_minutes:0}));
const ticker=(id,scope,active=true)=>({id,active,device_scope:scope,text_content:id,priority:10,sort_order:1,state_scope:["NORMAL"],weekdays:[0,1,2,3,4,5,6]});
const target="target-pilot",links=[{device_id:target,running_text_id:"pilot"},{device_id:"other",running_text_id:"other"}];
const rows=[ticker("all","all"),ticker("pilot","selected"),ticker("other","selected"),ticker("off","all",false),ticker("unknown","unknown")];
const config={system_settings:settings,prayer_rules:rules,running_text:filterPreviewTicker(rows,links,target),display_profile:{id:"profile",is_default:true,
  prayer_panel_side:"right",header_show_clock:false,header_show_gregorian_date:true,header_show_mosque:false,header_show_hijri_date:true,
  running_text_speed_px_per_second:450,home_duration_seconds:30,default_slide_duration_seconds:15,
  theme:{header_bg:"#112233",running_bg:"#556677",running_text_font_size_px:42}}};
await test("running text filters exact pilot links, active rows and production schedule",()=>{
  assert.deepEqual(config.running_text.map(x=>x.id),["all","pilot"]);
  const now=new Date("2026-12-21T02:00:00Z");
  assert.equal(runningTextLine(config,"NORMAL",now),"all • pilot");
  assert.equal(runningTextLine(config,"ADHAN",now),"");
});
await test("preview duration uses CMS rules including Jumat, Syuruq and disabled zero",()=>{
  assert.equal(previewSeconds("PRE_ADHAN","dzuhur",config),300);
  assert.equal(previewSeconds("IQAMAH_COUNTDOWN","maghrib",config),420);
  assert.equal(previewSeconds("FRIDAY_PRE_ADHAN","subuh",config),300);
  assert.equal(previewSeconds("SYURUQ","dzuhur",config),600);
  assert.equal(previewSeconds("ISYRAQ","dzuhur",config),180);
  assert.equal(previewSeconds("PRE_ADHAN","missing",config),0);
});
const calls=[];
const asset={id:"asset",status:"published",content_type:"image",source_type:"dedicated_screen",source_id:"ADHAN_PAUSE",
  metadata:{role:"dedicated_screen",state_code:"ADHAN_PAUSE"},storage_bucket:"tv-content",storage_path:"cms-dedicated-screen/adhan_pause/screen.jpg",storage_url:null};
const data={
  tv_devices:{id:target},tv_system_settings:{...settings,not_for_preview:"no"},
  tv_prayer_rules:rules,tv_running_text:rows,tv_running_text_devices:links,
  tv_state_assets:[{state_code:"ADHAN_PAUSE",content_id:asset.id,enabled:true}],tv_content:[asset]
};
const db={auth:{async getSession(){return {data:{session:{user:{id:"admin"}}}};}},
  from(table){calls.push(["from",table]);const q={select(){return q;},eq(key,value){calls.push(["eq",table,key,value]);return q;},single(){return q;},
    then(resolve){resolve({data:data[table]});}};return q;},
  storage:{from(bucket){return {async createSignedUrl(path){calls.push(["sign",bucket,path]);return {data:{signedUrl:"https://fixture.invalid/sign"}};}};}}};
await test("admin reads exact pilot, projects only source/presentation fields, does not publish",async()=>{
  const result=await readPreviewSources(db);assert.equal(result.system_settings.not_for_preview,undefined);
  assert.deepEqual(result.running_text.map(x=>x.id),["all","pilot"]);
  assert.ok(calls.some(x=>x[0]==="eq"&&x[1]==="tv_devices"&&x[2]==="device_code"&&x[3]===PREVIEW_TARGET_CODE));
  assert.ok(calls.some(x=>x[0]==="eq"&&x[1]==="tv_running_text_devices"&&x[3]===target));
  assert.equal(projectPreviewProfile({...config.display_profile,secret:"no"}).secret,undefined);
});
await test("dedicated media signs only matching private draft or published asset; locked state never signs",async()=>{
  assert.deepEqual(await readDedicatedPreview(db,"ADHAN"),{url:"https://fixture.invalid/sign",draft:false});
  asset.status="draft";assert.deepEqual(await readDedicatedPreview(db,"ADHAN"),{url:"https://fixture.invalid/sign",draft:true});asset.status="published";
  const count=calls.filter(x=>x[0]==="sign").length;
  assert.equal(await readDedicatedPreview(db,"PRE_ADHAN"),null);
  data.tv_state_assets[0].enabled=false;assert.equal(await readDedicatedPreview(db,"ADHAN"),null);
  data.tv_state_assets[0].enabled=true;asset.metadata.state_code="IQAMAH_PAUSE";assert.equal(await readDedicatedPreview(db,"ADHAN"),null);
  asset.metadata.state_code="ADHAN_PAUSE";
  assert.equal(calls.filter(x=>x[0]==="sign").length,count);
});
class Element {
  constructor(){this.dataset={};this.style={setProperty:(k,v)=>this.style[k]=v,removeProperty:k=>delete this.style[k]};
    this.children=[];this.hidden=false;this.textContent="";this.scrollWidth=900;this.isConnected=true;this.events={};
    const set=new Set();this.classList={add:k=>set.add(k),remove:k=>set.delete(k),contains:k=>set.has(k),
      toggle:(k,value)=>value?set.add(k):set.delete(k)};}
  replaceChildren(...children){for(const node of this.children)node.isConnected=false;this.children=children;}
  append(...children){this.children.push(...children);}
  addEventListener(name,fn){this.events[name]=fn;}
  setAttribute(){} removeAttribute(name){delete this[name];} closest(){return this;}
}
const nodes=new Map();const element=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
globalThis.document={documentElement:new Element(),getElementById:element,createElement:()=>new Element()};
const messages=[],listeners={};
const parent={postMessage:(msg,origin)=>messages.push({msg,origin})};
globalThis.window={parent,innerWidth:1920,innerHeight:1080,location:{origin:"http://localhost:5500"},addEventListener:(name,fn)=>listeners[name]=fn};
const originalInterval=globalThis.setInterval;
globalThis.setInterval=()=>0;
let fetchCalls=0;globalThis.fetch=()=>{fetchCalls++;throw new Error("Preview must not fetch device endpoint");};
await import("../tv-player/assets/js/preview-renderer.js");
globalThis.setInterval=originalInterval;
const send=(payload,origin=window.location.origin,source=parent)=>listeners.message({data:{type:"mjhk-tv-theme-preview",payload},origin,source});
const draft={config,state:"NORMAL",prayer:"dzuhur",remaining:0,ramadan:"off",homeUrl:"blob:http://localhost:5500/home",stateAssetUrl:null};
await test("iframe only accepts parent origin and shows same production stylesheet markup",()=>{
  assert.equal(document.documentElement.dataset.playerMode,"production");
  assert.equal(messages[0].msg.type,"mjhk-tv-theme-preview-ready");
  send(draft,"https://other.invalid");send(draft,window.location.origin,{});
  assert.equal(element("tvStage").style["--cfg-header-bg"],undefined);
  const preview=fs.readFileSync("tv-player/preview.html","utf8"),player=fs.readFileSync("tv-player/index.html","utf8");
  assert.equal(preview,player.replace("MJHK TV Player Simulator","MJHK TV CMS Preview").replace("assets/js/player.js","assets/js/preview-renderer.js"));
});
await test("draft Home, real time, theme, independent header flags and prayer panel use production renderer",async()=>{
  send(draft);await Promise.resolve();
  assert.equal(element("tvStage").style["--cfg-header-bg"],"#112233");
  assert.equal(element("tvStage").style["--cfg-running-font-size"],"42px");
  assert.equal(element("tvBody").dataset.prayerPosition,"right");
  assert.ok(element("clockTime").classList.contains("is-hidden"));
  assert.ok(!element("clockDate").classList.contains("is-hidden"));
  assert.ok(!element("hijriDate").classList.contains("is-hidden"));
  assert.equal(element("prayerRows").dataset.prayerCount,"6");
  assert.equal(element("clockTime").textContent,new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date()));
  const mount=element("normalContent").children[0],image=mount.children[0];
  assert.equal(image.src,draft.homeUrl);image.events.load();
  assert.equal(element("tvStage").dataset.presentationHomeActive,"true");
  assert.equal(element("runningText").textContent,"all • pilot");
  assert.equal(element("runningText").style.animationDuration,"2s");
});
await test("Ramadan simulation shows seven rows without changing CMS mode",()=>{
  send({...draft,ramadan:"on"});assert.equal(element("prayerRows").dataset.prayerCount,"7");assert.match(element("prayerRows").innerHTML,/Imsak/);assert.equal(settings.ramadan_mode,"auto");
});
await test("countdown threshold preserves ticker and lock, Maghrib shows prohibition warning",()=>{
  send({...draft,state:"PRE_ADHAN",prayer:"maghrib",remaining:121,stateAssetUrl:"https://fixture.invalid/image"});
  assert.equal(element("tvStage").dataset.countdownPresentation,"countdown");
  assert.equal(element("scheduleWarning").hidden,false);
  assert.equal(element("runningText").hidden,false);
  assert.equal(element("stateOverlay").classList.contains("has-state-asset"),false);
  send({...draft,state:"PRE_ADHAN",prayer:"maghrib",remaining:120});
  assert.equal(element("tvStage").dataset.countdownPresentation,"urgent");
  assert.equal(element("countdownValue").textContent,"02:00");
});
await test("dedicated media and Syuruq countdown reuse production state and ticker policy",()=>{
  send({...draft,state:"ADHAN",stateAssetUrl:"https://fixture.invalid/image"});
  assert.ok(element("stateOverlay").classList.contains("has-state-asset"));
  assert.ok(element("tvStage").classList.contains("running-text-hidden"));
  send({...draft,state:"SYURUQ",remaining:600,stateAssetUrl:"https://fixture.invalid/syuruq"});
  assert.ok(element("stateOverlay").classList.contains("has-live-countdown"));
  assert.equal(element("countdownLabel").textContent,"Menuju Isyraq");
  send({...draft,state:"SALAT",stateAssetUrl:null});
  assert.equal(element("stateOverlay").classList.contains("has-state-asset"),false);
});
await test("demo rotation uses saved Home and default slide timing, while normal preview remains static",()=>{
  const oldSet=globalThis.setTimeout,oldClear=globalThis.clearTimeout;
  let timer=null;
  globalThis.setTimeout=(fn,ms)=>{timer={fn,ms};return 42;};
  globalThis.clearTimeout=()=>{timer=null;};
  try {
    send({...draft,state:"DEMO_SLIDESHOW"});
    assert.equal(timer.ms,30000);
    timer.fn();assert.equal(timer.ms,15000);
    assert.equal(element("tvStage").dataset.presentationContentActive,"true");
    timer.fn();assert.equal(timer.ms,30000);
    send(draft);assert.equal(timer,null);
  }finally{globalThis.setTimeout=oldSet;globalThis.clearTimeout=oldClear;}
});
await test("preview never boots player/gateway, writes revision or sends device request",()=>{
  assert.equal(fetchCalls,0);
  const renderer=fs.readFileSync("tv-player/assets/js/preview-renderer.js","utf8");
  assert.doesNotMatch(renderer,/new PrivateMediaResolver|\.rpc\(|fetch\(|new AudioContext|revision-store|runtime-heartbeat|runtime-command/);
  const source=fs.readFileSync("admin/tv-preview-source.mjs","utf8");
  assert.doesNotMatch(source,/\.rpc\(|\.(insert|update|delete|upsert|upload)\(/);
  assert.match(source,/event\.origin !== window\.location\.origin/);
  assert.match(source,/event\.source!==frame\.contentWindow/);
});
await test("deployment headers allow embedding only preview route and keep general frame deny",()=>{
  for(const name of ["safe","report-only","enforce"]){
    const text=fs.readFileSync("deploy-config/_headers."+name,"utf8");
    assert.match(text,/\/\*\n[\s\S]*?X-Frame-Options: DENY/);
    assert.match(text,/\/tv-player\/preview\.html\n  ! X-Frame-Options\n  X-Frame-Options: SAMEORIGIN/);
    assert.match(text,/frame-ancestors 'self'; script-src 'self';/);
    assert.match(text,/connect-src 'none'; form-action 'none'/);
    if(name!=="safe")assert.match(text,/\/admin\/tv-theme-layout\.html\n  ! Content-Security-Policy[^\n]*\n[^\n]*frame-src 'self'/);
  }
});
console.log("SUMMARY M2-B3.3A PASS="+passed+" FAIL=0");
