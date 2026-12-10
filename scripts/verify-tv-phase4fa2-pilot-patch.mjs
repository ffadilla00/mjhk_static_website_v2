#!/usr/bin/env node
// Offline verifier for the 4F-A2 candidate patch. No external calls.
import fs from 'node:fs';
import path from 'node:path';
const filename='supabase/tv/phase4fa2/01_install_pilot_guarded_rpc.sql';
const orig='supabase/tv/phase2b/01_phase2b_secure_device_rpc.sql';
const code=fs.readFileSync(filename,'utf8');
const original=fs.existsSync(orig)?fs.readFileSync(orig,'utf8'):'';
let passed=0,failed=0;
function assert(name,ok){console.log(`[${ok?'PASS':'FAIL'}] ${name}`);ok?passed++:failed++;}
const pub=code.split('CREATE OR REPLACE FUNCTION public.tv_admin_publish_pilot_config(')[1] || '';
const pre=code.split('CREATE OR REPLACE FUNCTION public.tv_admin_pilot_preflight(')[1]?.split('CREATE OR REPLACE FUNCTION public.tv_admin_publish_pilot_config(')[0] || '';
assert('Phase 2B original publisher still exists',original.includes('tv_admin_publish_config'));
assert('Pilot preflight defined',pre.includes('PILOT_DEVICE_NOT_ELIGIBLE'));
assert('Pilot publisher defined',pub.includes('PILOT_PREFLIGHT_BLOCKED'));
assert('Explicit code lock on both functions',(pre.match(/MJHK-6A1CCCFD7F842D6F/g)||[]).length===1&&(pub.match(/MJHK-6A1CCCFD7F842D6F/g)||[]).length>=2);
assert('Pilot preserves global state',!pub.includes('UPDATE public.tv_publication_state')&&!pub.includes('SET active_revision_id ='));
assert('Pilot never sets any revision to published',!pub.includes("set status = 'published'")&&!pub.includes("'published',\n    v_snapshot"));
assert('Pilot inserts draft revision',/INSERT INTO public\.tv_config_revisions[\s\S]*?\(\s*'draft',/.test(pub));
assert('Pilot update has id predicate',/UPDATE public\.tv_devices[\s\S]*?WHERE id = v_target\.id/.test(pub));
assert('Pilot does not include draft content in snapshot',/FROM public\.tv_content c\s+WHERE c\.status = 'published'/i.test(pub));
assert('Preflight requires published media references',pre.includes('STATE_ASSET_REFERENCES_UNPUBLISHED_CONTENT'));
assert('One-device confirmation guard',pub.includes('PILOT MJHK E2E TV A'));
assert('Authenticated grant for both RPCs',code.includes('TO authenticated;'));
assert('Install does not call publish RPC',!code.includes('SELECT public.tv_admin_publish_pilot_config('));
console.log(`\nSUMMARY PASS=${passed} FAIL=${failed} RESULT=${failed===0?'CLEAN':'BLOCKED'}`);
process.exitCode=failed?1:0;
