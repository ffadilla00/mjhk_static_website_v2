#!/usr/bin/env node
// MJHK TV Phase 4F-A1. Local static audit ONLY.
// No network, no Supabase calls, no changes to existing source files.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT = process.cwd();
const OUT = path.join(ROOT,"audit-output");
fs.mkdirSync(OUT,{recursive:true});

const paths = {
  publisher:"supabase/tv/phase2b/01_phase2b_secure_device_rpc.sql",
  runtime:"tv-player/assets/js/runtime-config-core.js",
  validator:"tv-player/assets/js/revision-validator.js",
  adapter:"tv-player/assets/js/presentation-adapter.js",
  bridge:"tv-player/assets/js/presentation-player-bridge.js",
  sync:"tv-player/assets/js/revision-sync-startup.js",
  gateway:"worker-tv-mjhk/src/index.js",
  content:"admin/tv-content.js",
  dedicated:"admin/tv-dedicated-screens.js",
  themes:"admin/tv-theme-layout.js",
  prayer:"admin/tv-prayer-settings.js",
};
const texts={};
const exists={};
for(const [key,rel] of Object.entries(paths)){
 const abs=path.join(ROOT,rel);
 exists[key]=fs.existsSync(abs);
 texts[key]=exists[key] ? fs.readFileSync(abs,"utf8") : "";
}
const expectedKeys=[
 "schema_version","generated_at","system_settings","display_profiles",
 "prayer_rules","audio_rules","state_definitions","state_assets","content",
 "playlist_items","playlist_item_devices","running_text","running_text_devices"
];

const src=texts.publisher;
const idx=src.search(/create\s+or\s+replace\s+function\s+public\.tv_admin_publish_config\s*\(/i);
let publishBody=idx>=0?src.slice(idx):"";
const next=publishBody.search(/\ncreate\s+or\s+replace\s+function/i);
if(next>0) publishBody=publishBody.slice(0,next);
const snapshotIndex=publishBody.search(/v_snapshot\s*:=\s*jsonb_build_object/i);
const afterSnapshot = snapshotIndex<0 ? "" : publishBody.slice(snapshotIndex);
const updateIndex=afterSnapshot.search(/\n\s*update\s+public\.tv_config_revisions/i);
const builder = updateIndex<0?afterSnapshot:afterSnapshot.slice(0,updateIndex);
const foundKeys=expectedKeys.filter(k=> new RegExp("'"+k+"'","i").test(builder));
const missingKeys=expectedKeys.filter(k=>!foundKeys.includes(k));

const normalized=publishBody.toLowerCase().replace(/\s+/g," ");
const globalAssignment = /update public\.tv_devices set desired_revision_id\s*=\s*v_revision_id where enabled\s*=\s*true/.test(normalized);
const globalActive = /update public\.tv_publication_state set active_revision_id\s*=\s*v_revision_id/.test(normalized);
const publishContentOnly = /from public\.tv_content c where c\.status\s*=\s*'published'/.test(normalized);
const includeEnabledStateAssets = /from public\.tv_state_assets sa where sa\.enabled\s*=\s*true/.test(normalized);
const publicationGuard = /is_mjhk_admin/.test(normalized);
const trackedSelectedFields=[
 "playlist_items","running_text","content","state_assets","display_profiles","prayer_rules","system_settings"
];
const playerJs=(texts.runtime+"\n"+texts.validator+"\n"+texts.adapter+"\n"+texts.bridge);
const playerKeyReads=trackedSelectedFields.filter(k=>new RegExp("(?:snapshot|config)\\s*(?:\\?\\.)?\\s*\\.\\s*"+k+"\\b").test(playerJs));
const playerImports = [...(texts.adapter.matchAll(/(?:^|\n)\s*export\s+(?:function|class|const)\s+([A-Za-z_$][\w$]*)/g))].map(m=>m[1]);
const checks=[
 {name:"Publish SQL available",ok:exists.publisher && idx>=0},
 {name:"All declared top-level snapshot keys found",ok:missingKeys.length===0},
 {name:"Admin guard in publisher",ok:publicationGuard},
 {name:"Player runtime and adapter available",ok:exists.runtime && exists.adapter && exists.validator},
 {name:"Player uses playlist_items and running_text",ok:playerKeyReads.includes("playlist_items") && playerKeyReads.includes("running_text")},
];
const hazards=[
 {key:"pilot_assignment_global",found:globalAssignment,action:"Do not run tv_admin_publish_config for a one-device pilot."},
 {key:"global_active_pointer_change",found:globalActive,action:"Pilot RPC must NOT change tv_publication_state.active_revision_id."},
 {key:"content_reference_status_gap",found:publishContentOnly && includeEnabledStateAssets,
  action:"Validate all enabled state_assets against published tv_content; draft refs are omitted from snapshot content."},
];
const report={
 phase:"4F-A1",version:"1",mode:"READ_ONLY_LOCAL_AUDIT",
 checkedAt:new Date().toISOString(),
 repoRoot:path.basename(ROOT),
 fileExists:exists,
 snapshotKeysFound:foundKeys,
 snapshotKeysMissing:missingKeys,
 playerSnapshotKeyReads:playerKeyReads,
 adapterExports:playerImports,
 sourceContract:{
  globalAssignment,globalActive,publishContentOnly,includeEnabledStateAssets,
  publicationGuard
 },
 checks,
 hazards,
 status:checks.every(c=>c.ok)?"SOURCE_AUDIT_CAPTURED":"SOURCE_AUDIT_INCOMPLETE",
 publishReady:false,
 note:"Static contract checks are NOT live database snapshot validation. Do not publish."
};
const outJson=path.join(OUT,"phase4fa1-source-contract.json");
const outTxt=path.join(OUT,"phase4fa1-source-contract.txt");
fs.writeFileSync(outJson,JSON.stringify(report,null,2)+"\n");
const lines=[
 "=== MJHK TV PHASE 4F-A1 SNAPSHOT CONTRACT ===",
 "MODE: READ ONLY / NO MUTATION",
 `STATUS: ${report.status}`,
 "",
 "1) SOURCE FILES",
 ...Object.entries(exists).map(([key,v])=>`[${v?"FOUND":"MISSING"}] ${paths[key]}`),
 "",
 "2) SNAPSHOT KEYS FROM PUBLISHER",
 `FOUND: ${foundKeys.join(", ")||"(none)"}`,
 `MISSING: ${missingKeys.join(", ")||"(none)"}`,
 "",
 "3) PLAYER STATIC CONTRACT",
 `KEY READS: ${playerKeyReads.join(", ") || "(not statically detected)"}`,
 `ADAPTER EXPORTS: ${playerImports.join(", ") || "(not statically detected)"}`,
 "",
 "4) PUBLISH CONTRACT SAFETY",
 `GLOBAL DESIRED REVISION ASSIGNMENT: ${globalAssignment}`,
 `UPDATES GLOBAL ACTIVE REVISION: ${globalActive}`,
 `CONTENT ONLY WHERE published: ${publishContentOnly}`,
 `INCLUDES ALL ENABLED STATE ASSETS: ${includeEnabledStateAssets}`,
 `ADMIN GUARD FOUND: ${publicationGuard}`,
 "",
 "5) EXPECTED HAZARDS",
 ...hazards.map(x=>`[${x.found?"BLOCKER":"NOT DETECTED"}] ${x.key}\n  ${x.action}`),
 "",
 "6) STATIC CHECKS",
 ...checks.map(x=>`[${x.ok?"PASS":"REVIEW"}] ${x.name}`),
 "",
 "STATUS: NOT YET PUBLISH READY",
 "Do not call tv_admin_publish_config until live preflight + pilot RPC guards pass.",
];
fs.writeFileSync(outTxt,lines.join("\n")+"\n");
console.log(lines.join("\n"));
console.log("\nOUTPUTS:");
console.log("audit-output/phase4fa1-source-contract.txt");
console.log("audit-output/phase4fa1-source-contract.json");
