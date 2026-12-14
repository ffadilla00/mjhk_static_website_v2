#!/usr/bin/env node
/* Phase 4F-B3 static contract verifier. No DB/network writes. */
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const j=fs.readFileSync('admin/tv-publish-revision.js','utf8');
const h=fs.readFileSync('admin/tv-publish-revision.html','utf8');
const c=fs.readFileSync('admin/tv-publish-revision.css','utf8');
const sql=fs.readFileSync('supabase/tv/phase4fb3/01_install_atomic_pilot_sync_rpc.sql','utf8');
let pass=0,fail=0;
function ck(name,v){console.log(`[${v?'PASS':'FAIL'}] ${name}`);v?pass++:fail++;}
ck('B3 UI marker',h.includes('PHASE 4F-B3'));
ck('Pilot target hardlocked',j.includes('MJHK-6A1CCCFD7F842D6F'));
ck('Targeted publish preserved',j.includes('tv_admin_publish_pilot_config'));
ck('No global publisher',!/db\.rpc\(\s*["']tv_admin_publish_config["']/.test(j));
ck('Auto queue after publish', j.indexOf('await queuePilotSync(data.revision_id,"auto")') > j.indexOf('await db.rpc("tv_admin_publish_pilot_config"'));
ck('Atomic enqueue RPC used',j.includes('db.rpc("tv_admin_queue_pilot_sync_now"'));
ck('Retry reuses desired revision',j.includes('const expected = current.desired_revision_id;'));
ck('No second publish on queue failure',j.includes('Never publish again as a recovery'));
ck('Separate command and revision statuses', h.includes('syncCommandState') && h.includes('syncRevisionState'));
ck('Server ACK only from applied pointer',j.includes('pilot.applied_revision_id === state.expectedRevisionId'));
ck('Only pilot target',j.includes('data?.target_device_code !== PILOT_CODE'));
ck('Legacy phase 4E unchanged by installer',!fs.readFileSync('scripts/apply-tv-phase4fb3-auto-sync.mjs','utf8').includes("fs.writeFileSync('admin/tv-device-commands.js'"));
ck('No direct table mutations from B3 UI',!j.match(/\.(insert|update|upsert|delete)\s*\(/));
ck('No reload_player from B3 UI',!j.includes('reload_player'));
ck('No raw snapshot selected',!j.match(/\.select\(\s*["'][^"']*snapshot/));
ck('Runtime is not edited by installer',!fs.readFileSync('scripts/apply-tv-phase4fb3-auto-sync.mjs','utf8').includes('tv-player/assets/js/'));
ck('DB function is SECURITY DEFINER',sql.includes('SECURITY DEFINER'));
ck('DB function has admin guard',sql.includes('public.is_mjhk_admin()'));
ck('DB queue checks exact revision',sql.includes('PILOT_DESIRED_REVISION_CHANGED'));
ck('DB uses pilot row lock',sql.includes('FOR UPDATE'));
ck('DB guard handles legacy inserts',sql.includes('BEFORE INSERT ON public.tv_device_commands'));
ck('DB guard transaction advisory lock',sql.includes('pg_advisory_xact_lock'));
ck('DB checks active TTL and status',sql.includes("c.status IN ('pending', 'delivered')") && sql.includes('c.expires_at > pg_catalog.now()'));
ck('SQL install transaction only, no immediate publish',sql.trim().startsWith('--')&&sql.trim().endsWith('COMMIT;')&&!sql.includes('tv_admin_publish_config('));
ck('Retry UI initially disabled',/id="retrySyncBtn"[^>]*disabled/.test(h));
ck('Existing responsiveness preserved',c.includes('@media(max-width:640px)'));
ck('JS syntax valid',(()=>{try{execFileSync('node',['--check','admin/tv-publish-revision.js'],{stdio:'ignore'});return true;}catch{return false;}})());
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail)process.exitCode=1;
