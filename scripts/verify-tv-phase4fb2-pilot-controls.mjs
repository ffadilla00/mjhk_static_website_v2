#!/usr/bin/env node
/* Phase 4F-B2 static regression checks. No writes, no external calls. */
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const read=(name)=>fs.readFileSync(path.join(process.cwd(),name),'utf8');
let pass=0,fail=0;
function check(name,yes){console.log(`[${yes?'PASS':'FAIL'}] ${name}`);if(yes)pass++;else fail++;}
const js=read('admin/tv-publish-revision.js');
const html=read('admin/tv-publish-revision.html');
const css=read('admin/tv-publish-revision.css');
check('B2 phase marker',html.includes('PHASE 4F-B2')&&js.includes('Phase 4F-B2'));
check('Pilot code hardlocked',js.includes('MJHK-6A1CCCFD7F842D6F'));
check('Uses only targeted pilot publish RPC',js.includes('tv_admin_publish_pilot_config')&&!/\.rpc\(\s*["']tv_admin_publish_config["']/.test(js));
check('Existing preflight RPC used twice', (js.match(/tv_admin_pilot_preflight/g)||[]).length>=2);
check('Explicit server confirmation',js.includes('PILOT MJHK E2E TV A'));
check('UI typed confirmation',js.includes('PUBLISH MJHK E2E TV A')&&html.includes('publishPhrase'));
check('Change summary required',js.includes('summary.length < 12')&&html.includes('publishSummary'));
check('Synchronous duplicate guard',js.includes('state.publishing = true;')&&js.includes('if (state.publishing) return;'));
check('Only synced pilot can publish',js.includes('p.desired_revision_id ?? null')&&js.includes('p.applied_revision_id ?? null'));
check('Only online pilot can publish',js.includes('p?.network_status === "online"')&&js.includes('p.network_status !== "online"'));
check('Revision pointer baseline',js.includes('revisionFingerprint(current.devices) !== baseline.fingerprint'));
check('Global active guard',js.includes('current.global !== baseline.global'));
check('Other device guard on monitoring',js.includes('baseline.others'));
check('ACK verification on applied pointer',js.includes('pilot.applied_revision_id === state.expectedRevisionId'));
check('No raw revision snapshot selected',!(/\.select\(["'][^"']*snapshot/.test(js)));
check('No direct table mutations',!(/\.(?:insert|update|delete|upsert)\s*\(/.test(js)));
check('Publish gated by ready state',js.includes('state.preflightReady = eligible'));
check('No fallback to global publish',html.includes('tv_admin_publish_config')&& !js.includes('db.rpc("tv_admin_publish_config"'));
check('Scope warning TV MASJID',html.includes('TV MASJID'));
check('Confirmation panel',html.includes('pilotConfirmPanel')&&html.includes('confirmPublishBtn'));
check('Progress status',html.includes('publishProgress')&&css.includes('.pub-progress'));
check('Hidden confirmation initially',/id="pilotConfirmPanel"[^>]*hidden/.test(html));
check('Publish initially disabled',/id="publishPilotBtn"[^>]*disabled/.test(html));
check('CSS responsive existing preserved',css.includes('@media(max-width:640px)'));
check('JS syntax valid',(()=>{try{execFileSync('node',['--check','admin/tv-publish-revision.js'],{stdio:'ignore'});return true;}catch{return false;}})());
console.log(`\nSUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail)process.exitCode=1;
