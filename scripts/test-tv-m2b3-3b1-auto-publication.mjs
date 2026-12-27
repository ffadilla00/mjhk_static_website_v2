import assert from "node:assert/strict";
import fs from "node:fs";
import {processAutoPublication,AUTO_PILOT_CODE} from "../worker-tv-mjhk/src/auto-publication.mjs";
const code=AUTO_PILOT_CODE;
const target="f6cf4616-8e65-4edb-8bc4-c01e0b01ff27", base="0e3c776f-55e7-46a2-aab7-6c0335d5b64e", cid="11111111-1111-4111-8111-111111111111", pid="22222222-2222-4222-8222-222222222222";
const fixture=()=>({state:"candidate",generation:1,base_revision_id:base,base_revision_number:16,fingerprint:"a".repeat(64),
 snapshot:{pilot_playlist_contract:"4F-C1C3",mixed_playlist_contract:"M2-B2",target_device_code:code,target_device_id:target,
 system_settings:{timezone:"Asia/Jakarta",latitude:-6.21959,longitude:106.6013784,
  prayer_calculation_config:{},ramadan_mode:"auto",hijri_adjustment_days:0,imsak_offset_minutes:10,syuruq_adjustment_minutes:0,
  syuruq_wait_minutes:10,isyraq_duration_minutes:3,forbidden_before_maghrib_minutes:3,
  jumat_prayer_end_mode:"duration",jumat_prayer_duration_minutes:10,fullscreen_adhan_threshold_minutes:2,fullscreen_iqamah_threshold_minutes:3,
  beep_adhan_count:10,beep_iqamah_count:20,beep_forbidden_count:10,beep_isyraq_count:10,beep_imsak_count:10},
 prayer_rules:["subuh","dzuhur","ashar","maghrib","isya","jumat"].map(prayer_code=>({prayer_code,enabled:true,time_adjustment_minutes:0,
    adhan_countdown_minutes:5,adhan_pause_minutes:3,iqamah_countdown_minutes:7,iqamah_pause_seconds:15,prayer_duration_minutes:10})),
 display_profiles:[{is_default:true}],state_assets:[],running_text:[],playlist_items:[{id:pid,content_id:cid,type:"text",title:"Uji",duration_seconds:15,
    fullscreen:false,always_show:false,starts_at:null,ends_at:null,active:true,device_scope:"selected",payload:{heading:"Uji",body:"Isi"}}],
 playlist_item_devices:[{playlist_item_id:pid,device_id:target}],
 content:[{id:cid,status:"published",source_type:"manual",content_type:"text",metadata:{heading:"Uji",body:"Isi",pilot_library:{schema:1,decision:"approved",pilot_code:code}}}]}});
let count=0;
async function test(name,run){await run();console.log("[PASS] "+name);count++;}
async function run(candidate,result={state:"awaiting_ack"}){const paths=[];const output=await processAutoPublication(async(name,args)=>{
  paths.push([name,args]);return name.endsWith("prepare")?candidate:result;
});return {paths,output};}
await test("idle, pending, blocked: one prepare RPC only",async()=>{
 for(const state of ["idle","awaiting_ack","waiting_previous","blocked","no_change","busy"]){
  const x=await run({state});assert.equal(x.paths.length,1);assert.equal(x.output.state,state);
 }
});
await test("valid candidate uses shared adapter + prayer validation and sends fingerprint only",async()=>{
 const x=await run(fixture());assert.equal(x.paths[1][0],"tv_m2b33b_auto_commit");
 assert.deepEqual(x.paths[1][1],{p_generation:1,p_base_revision_id:base,p_fingerprint:"a".repeat(64)});
});
await test("invalid Friday mode, scope and missing dedicated media fail before commit",async()=>{
 for(const change of [c=>c.snapshot.system_settings.jumat_prayer_end_mode="manual",
  c=>c.snapshot.target_device_code="other",c=>c.snapshot.state_assets.push({state_code:"SALAT",enabled:true,content_id:cid}),
  c=>c.snapshot.display_profiles[0].home_content_id=cid]){
  const c=fixture();change(c);const x=await run(c);assert.equal(x.paths[1][0],"tv_m2b33b_auto_reject");
 }
});
await test("stale candidate is not retried in same heartbeat",async()=>{const x=await run(fixture(),{state:"stale"});assert.equal(x.paths.length,2);assert.equal(x.output.state,"stale");});
await test("invalid envelope does not commit",async()=>{const c=fixture();c.fingerprint="bad";await assert.rejects(run(c));});
await test("SQL is install-only and preserves audited existing guards (static)",()=>{
 const sql=fs.readFileSync("supabase/tv/m2b33b1/01_install_auto_publication_engine.sql","utf8");
 assert.match(sql,/BEGIN;[\s\S]*M2B33B_AUDIT_DRIFT[\s\S]*COMMIT;/);
 assert.doesNotMatch(sql,/CREATE (?:OR REPLACE )?FUNCTION public\.tv_admin_publish_pilot_config/i);
 assert.match(sql,/generation<=q.handled_generation/);
 assert.match(sql,/d.desired_revision_id IS DISTINCT FROM d.applied_revision_id/);
 assert.match(sql,/AUTO_FINANCE_PAIR_REQUIRED/);
 assert.match(sql,/REVOKE ALL ON TABLE public.tv_auto_publication_pilot FROM PUBLIC,anon,authenticated,service_role/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public.tv_m2b33b_auto_prepare\(\)/);
 assert.match(sql,/pg_try_advisory_xact_lock\(41462,1\)/);
 assert.match(sql,/AUTO_SYNC_COMMAND_FAILED/);
});
await test("Gateway processes only authenticated pilot heartbeat in background (static)",()=>{
 const s=fs.readFileSync("worker-tv-mjhk/src/index.js","utf8");
 assert.match(s,/await rpc\(env, "tv_device_heartbeat",[\s\S]*?auth.deviceCode === AUTO_PILOT_CODE[\s\S]*?ctx.waitUntil\(processAutoPublication/);
});
console.log("SUMMARY M2-B3.3B.1 PASS="+count+" FAIL=0 (RPC mocked; DB SQL static)");
