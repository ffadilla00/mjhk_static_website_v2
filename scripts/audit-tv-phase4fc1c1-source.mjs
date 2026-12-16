import fs from 'node:fs';
import path from 'node:path';

// Performs static inspection only, never rewrites source.
const root=process.cwd();
const contracts={
  'Publisher Phase 4F-A2':'supabase/tv/phase4fa2/03_install_running_text_hotfix_and_retry_rpc_v2.sql',
  'Player adapter':'tv-player/assets/js/presentation-adapter.js',
  'Player scheduler':'tv-player/assets/js/presentation-scheduler.js',
  'Revision sync':'tv-player/assets/js/revision-sync-startup.js',
  'C1B RPC':'supabase/tv/phase4fc1b/01_install_website_bridge_staging_rpc.sql',
};
let missing=0;
for (const [label,rel] of Object.entries(contracts)) {
  const full=path.join(root,rel);
  if (!fs.existsSync(full)) {missing++;console.log(`[MISSING] ${label}: ${rel}`)}
  else console.log(`[FOUND] ${label}: ${rel}`);
}
if(missing){ console.error(`SUMMARY: ${missing} source files missing. STOP.`);process.exitCode=1; }
else {
  const pub=fs.readFileSync(path.join(root,contracts['Publisher Phase 4F-A2']),'utf8');
  const adapter=fs.readFileSync(path.join(root,contracts['Player adapter']),'utf8');
  const sched=fs.readFileSync(path.join(root,contracts['Player scheduler']),'utf8');
  console.log(pub.includes('to_jsonb(pi)')?'[REVIEW] Publisher copies raw tv_playlist_items':'[REVIEW] Publisher differs from supplied Phase4F-A2 source, inspect live SQL');
  console.log(!adapter.includes('device_scope')?'[REVIEW] Player adapter has no device_scope validation':'[REVIEW] Adapter has scope-related logic, inspect manually');
  console.log(sched.includes('if (item.always_show === true) return true;')?'[REVIEW] Scheduler always_show bypasses schedule':'[REVIEW] Scheduler differs, inspect manually');
  console.log('[BLOCKED] Pilot activation requires a verified private-media URL contract and trusted Player device identity.');
  console.log('RESULT: READ-ONLY AUDIT COMPLETE. No production source modified.');
}
