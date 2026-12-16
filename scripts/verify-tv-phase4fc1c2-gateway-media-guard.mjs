import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const worker = fs.readFileSync('worker-tv-mjhk/src/index.js','utf8');
const helper = fs.readFileSync('worker-tv-mjhk/src/pilot-media-entitlement.mjs','utf8');
const checks = [
  ['C1C2 media authorizer imported',worker.includes('import { maySignPilotMedia } from "./pilot-media-entitlement.mjs"')],
  ['Gateway authenticates via bootstrap',worker.includes('const verifiedBootstrap = await bootstrap(env, auth);')],
  ['Gateway denies other device codes',worker.includes('pilot_media_device_not_allowed')],
  ['Gateway checks desired revision pointer',worker.includes('verifiedBootstrap?.desired_revision_id')],
  ['Gateway fetches desired revision',worker.includes('fetchRevisionForPilotMedia(env, verifiedBootstrap.desired_revision_id)')],
  ['Gateway checks media entitlement before sign',worker.indexOf('if (!maySignPilotMedia({')<worker.indexOf('const signed = await signObject(env, "tv-content"')],
  ['Only private TV Storage signed',worker.includes('signObject(env, "tv-content", content.storage_path')],
  ['No direct public media fallback',!worker.includes('source: "external_or_legacy"')],
  ['Published content still required',worker.includes('status: "eq.published"')],
  ['Other device commands remain',worker.includes('tv_device_pull_commands')&&worker.includes('tv_device_ack_command')],
  ['Revision/ACK routes preserved',worker.includes('tv_device_get_revision')&&worker.includes('tv_device_ack_revision')],
  ['Pilot target locked',helper.includes('MJHK-6A1CCCFD7F842D6F')],
  ['Revision metadata pilot validated',helper.includes('revision.change_summary?.mode !== "pilot"')],
  ['Private bucket enforced',helper.includes('content.storage_bucket !== "tv-content"')],
  ['Selected scope enforced',helper.includes('item.device_scope !== "selected"')],
  ['Exclusive relation enforced',helper.includes('links.length === 1 && links[0].device_id === boot.device_id')],
  ['Approved bridge required',helper.includes('bridge.decision !== "approved"')],
  ['Snapshot storage path equal live content',helper.includes('entry.storage_path !== content.storage_path')],
];
let pass=0,fail=0;
for(const [n,v] of checks){ console.log(`[${v?'PASS':'FAIL'}] ${n}`);if(v)pass++;else fail++; }
for(const f of ['worker-tv-mjhk/src/index.js','worker-tv-mjhk/src/pilot-media-entitlement.mjs']) {
 try {execFileSync('node',['--check',f],{stdio:'pipe'}); console.log(`[PASS] ${f} syntax`);pass++}catch {console.log(`[FAIL] ${f} syntax`);fail++}
}
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'REVIEW':'CLEAN'}`);
if(fail)process.exitCode=1;
