#!/usr/bin/env node
/* Verify 4F-B1 read-only UI source in repository. No writes/network. */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
const root=process.cwd();
const read=(p)=>fs.existsSync(path.join(root,p))?fs.readFileSync(path.join(root,p),"utf8"):"";
const html=read("admin/tv-publish-revision.html");
const js=read("admin/tv-publish-revision.js");
const css=read("admin/tv-publish-revision.css");
let pass=0,fail=0,warn=0;
const test=(name,ok)=>{console.log(`[${ok?'PASS':'FAIL'}] ${name}`);ok?pass++:fail++;};
const advisory=(name,ok)=>{console.log(`[${ok?'PASS':'WARN'}] ${name}`);ok?pass++:warn++;};
console.log("=== MJHK TV PHASE 4F-B1 READ-ONLY UI VERIFY ===");
test("HTML created",!!html);
test("CSS created",!!css);
test("JS created",!!js);
test("Page has Phase 4F-B1 marker",/PHASE 4F-B1/i.test(html));
test("Pilot code matches locked Phase 4F-A2",js.includes("MJHK-6A1CCCFD7F842D6F"));
test("Preflight uses read-only RPC",js.includes('db.rpc("tv_admin_pilot_preflight"'));
test("Reads revision metadata only",js.includes('select("id,revision_number,status,created_at,change_summary")'));
test("Reads device desired/applied",js.includes("desired_revision_id,applied_revision_id"));
test("No publish RPC used",!/\.rpc\s*\(\s*["'](?:tv_admin_publish_config|tv_admin_publish_pilot_config|tv_admin_retry_failed_pilot_revision6)/i.test(js));
test("No mutation API calls",!/\.\s*(?:insert|update|delete|upsert|remove)\s*\(/.test(js));
test("No raw snapshot read",!/select\([^)]*snapshot/i.test(js));
test("XSS-resistant DOM rendering",/\.textContent\s*=/.test(js) && !/\.innerHTML\s*=|insertAdjacentHTML\s*\(/.test(js));
test("Pilot button disabled",/Publish Pilot \(Phase 4F-B2\)/.test(html) && /<button[^>]*\bdisabled\b[^>]*>Publish Pilot/.test(html));
test("Both JS scripts referenced",html.includes("../assets/js/supabase-client.js") && html.includes("tv-publish-revision.js"));
test("Status/history/preflight sections",["deviceRows","revisionRows","preflightPanel","globalRevision"].every(x=>html.includes(`id="${x}"`)));
const syntax=spawnSync(process.execPath,["--check",path.join(root,"admin/tv-publish-revision.js")],{encoding:"utf8"});
test("JS syntax",syntax.status===0);
const navFiles=["admin/tv.html","admin/tv-content.html","admin/tv-running-text.html","admin/tv-dedicated-screens.html","admin/tv-theme-layout.html","admin/tv-prayer-settings.html","admin/tv-devices.html"];
for(const rel of navFiles) {advisory(`Sidebar ${rel}`,read(rel).includes('href="tv-publish-revision.html"'));}
console.log(`\nSUMMARY PASS=${pass} WARN=${warn} FAIL=${fail} RESULT=${fail?'FAIL':warn?'REVIEW':'CLEAN'}`);
if(fail)process.exitCode=1;
