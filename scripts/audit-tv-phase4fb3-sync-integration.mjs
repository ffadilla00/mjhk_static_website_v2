#!/usr/bin/env node
// MJHK TV / Phase 4F-B3 / local READ-ONLY integration contract audit
// No writes to app source, DB, or remote services. Produces audit-output reports.
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const outputDir = path.join(root, "audit-output");
const files = {
  commands: "admin/tv-device-commands.js",
  publisher: "admin/tv-publish-revision.js",
  publishHtml: "admin/tv-publish-revision.html",
  poller: "tv-player/assets/js/runtime-command-poller.js",
  dispatcher: "tv-player/assets/js/runtime-command-dispatcher.js",
  coordinator: "tv-player/assets/js/runtime-command-coordinator.js",
  supervisor: "tv-player/assets/js/runtime-operations-supervisor.js",
  player: "tv-player/assets/js/player.js",
  gatewayWorker: "worker-tv-mjhk/src/index.js",
};
const contents = Object.fromEntries(Object.entries(files).map(([key, rel]) => {
  const full = path.join(root, rel);
  return [key, fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null];
}));
const display = (key, pattern) => {
  const src = contents[key];
  if (!src) return null;
  const rows = src.split(/\r?\n/);
  const found = rows.findIndex(line => pattern.test(line));
  return found < 0 ? null : { file: files[key], line: found + 1, excerpt: rows[found].trim().slice(0, 240) };
};
const hits = (key, pattern) => {
  const src = contents[key];
  if (!src) return [];
  const rows = src.split(/\r?\n/);
  return rows.flatMap((line, i) => pattern.test(line) ? [{file: files[key],line:i+1,excerpt:line.trim().slice(0,220)}] : []);
};
const checklist = [
  ["Phase 4E command UI source", "commands", /sync_now/],
  ["Phase 4E device lookup", "commands", /from\s*\(\s*["']tv_devices["']\s*\)/],
  ["Phase 4E command queue table", "commands", /from\s*\(\s*["']tv_device_commands["']\s*\)/],
  ["Phase 4E command insertion", "commands", /\.insert\s*\(/],
  ["Phase 4E active duplicate checks", "commands", /\.in\s*\(\s*["']status["']\s*,\s*\[\s*["']pending["']\s*,\s*["']delivered["']/],
  ["Phase 4E command TTL check", "commands", /\.gt\s*\(\s*["']expires_at["']/],
  ["Phase 4E eligibility check", "commands", /paired_at/],
  ["Phase 4F B2 pilot-only target", "publisher", /MJHK-6A1CCCFD7F842D6F/],
  ["Phase 4F B2 targeted publisher RPC", "publisher", /tv_admin_publish_pilot_config/],
  ["Phase 4F B2 preflight RPC", "publisher", /tv_admin_pilot_preflight/],
  ["Phase 4F B2 desired/applied pointers", "publisher", /applied_revision_id/],
  ["Phase 4F B2 revision-pointer baseline", "publisher", /revisionFingerprint/],
  ["Phase 4F B2 post-publish monitoring", "publisher", /beginMonitoring/],
  ["Phase 4F B2 applied-revision ACK check", "publisher", /pilot\.applied_revision_id\s*===\s*state\.expectedRevisionId/],
  ["Phase 4F B2 no global publish RPC", "publisher", /tv_admin_publish_config\s*\(/],
  ["Runtime command poller", "poller", /export\s+(?:function|const)\s+createRuntimeCommandPoller/],
  ["Runtime sync-now dispatcher", "dispatcher", /sync_now/],
  ["Runtime command coordinator", "coordinator", /export\s+(?:function|const)\s+attachRuntimeCommandCoordinator/],
  ["Runtime supervisor", "supervisor", /export\s+(?:function|const)\s+createRuntimeOperationsSupervisor/],
  ["Runtime player wires coordinator", "player", /attachRuntimeCommandCoordinator/],
];
const results = checklist.map(([label, file, regex]) => {
  const evidence = display(file, regex);
  const negative = label === "Phase 4F B2 no global publish RPC";
  const pass = negative ? Boolean(contents[file]) && !evidence : Boolean(evidence);
  return {label, file:files[file], pass, negative, evidence};
});
const reference = {
  deviceRead: hits("commands", /from\s*\(\s*["']tv_devices["']\s*\)|select\s*\(\s*["']id,name,device_code,enabled,paired_at,network_status/),
  existingCommand: hits("commands", /activeDuplicateExists|\.eq\s*\(\s*["']command_type["']|\.in\s*\(\s*["']status["']|\.gt\s*\(\s*["']expires_at["']/),
  queueInsert: hits("commands", /\.insert\s*\(|device_id:|command_type:|payload:/),
  publishBoundary: hits("publisher", /verifyBeforePublishForOperation|tv_admin_publish_pilot_config|beginMonitoring|expectedRevisionId|MAX_MONITOR_CHECKS|global_active_revision_unchanged/),
  syncRuntime: hits("dispatcher", /sync_now|revision|sync/).slice(0,24),
};
const warnings = [];
if (contents.commands && contents.publisher && !(/tv_device_commands/.test(contents.publisher))) warnings.push("EXPECTED_GAP: B2 does not currently enqueue sync_now after successful publish.");
if (contents.commands && /activeDuplicateExists/.test(contents.commands)) warnings.push("CHECK_AT_DB: client-side duplicate check may race across tabs; inspect index/RLS and consider server-side atomic guard.");
if (contents.publisher && /stopMonitor\(\)/.test(contents.publisher)) warnings.push("ACK polling stops at time limit; sync command may need separately observable retry path.");
const report = {
  phase:"4F-B3",mode:"READ_ONLY_LOCAL_AUDIT",source:"LOCAL_REPOSITORY",
  fileStatus:Object.entries(files).map(([key,rel])=>({key,path:rel,found:contents[key]!==null})),
  checks:results,
  references:reference,
  warnings,
  decisionsToReview:[
    "Reuse existing tv_device_commands + sync_now, not reload_player.",
    "Queue after successful targeted publish and valid revision response; never before publish.",
    "If command queue fails after publish, DO NOT re-publish; expose Retry Sync for same desired revision.",
    "Do not send command to TV MASJID or change global active revision.",
    "Never call full global publisher from B3.",
    "Do not claim ACK from command status DONE; require desired_revision_id == applied_revision_id.",
    "If command is already pending/delivered and unexpired, reuse existing command; do not queue duplicate.",
    "Test offline -> online, duplicate attempt, expired command, ACK timeout, reload avoidance.",
  ],
};
fs.mkdirSync(outputDir,{recursive:true});
const jsonPath=path.join(outputDir,"phase4fb3-integration-audit.json");
const textPath=path.join(outputDir,"phase4fb3-integration-audit.txt");
fs.writeFileSync(jsonPath,JSON.stringify(report,null,2)+"\n");
const lines=[
  "=== MJHK TV / PHASE 4F-B3 / READ-ONLY INTEGRATION AUDIT ===",
  "This audit does not modify application source or Supabase.", "",
  "FILE INVENTORY:",
  ...report.fileStatus.map(x=>`[${x.found?"FOUND":"MISSING"}] ${x.path}`),"",
  "CONTRACT CHECKS:",
  ...results.map(r=>`[${r.pass?"PASS":"REVIEW"}] ${r.label}${r.evidence?` (${r.evidence.file}:${r.evidence.line})`:""}`),"",
  "SOURCE EVIDENCE (line numbers from local files):",
  ...Object.entries(reference).flatMap(([label,items])=>[label.toUpperCase()+":",...(items.length?items.map(x=>`  ${x.file}:${x.line}  ${x.excerpt}`):["  (none detected)"])]),"",
  "RISKS / DECISIONS:",...warnings.map(x=>`[CHECK] ${x}`),...report.decisionsToReview.map(x=>`[RULE] ${x}`),"",
  `STATIC RESULTS: PASS=${results.filter(x=>x.pass).length} REVIEW=${results.filter(x=>!x.pass).length} (not a release gate)`,
  "NEXT: Run the live read-only SQL audit before patching B3.",
];
fs.writeFileSync(textPath,lines.join("\n")+"\n");
console.log(lines.join("\n"));
console.log("\nSaved audit-output/phase4fb3-integration-audit.{txt,json}");
