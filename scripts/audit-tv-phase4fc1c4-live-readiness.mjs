// READ-ONLY filesystem audit. Does not make network calls or deploy anything.
import fs from 'node:fs';
const checks = [
 ['C1C2 Worker source', 'worker-tv-mjhk/src/index.js', s=>s.includes('maySignPilotMedia') && s.includes('mediaMatch')],
 ['C1C2 entitlement source','worker-tv-mjhk/src/pilot-media-entitlement.mjs',s=>s.includes('snapshot.playlist_items')&&s.includes('snapshot.playlist_item_devices')],
 ['C1C3 typed publisher source','supabase/tv/phase4fc1c3/01_install_pilot_typed_publisher.sql',s=>s.includes('pilot_playlist_contract')&&s.includes('media_content_id')],
 ['C1C3 Player private media resolver','tv-player/assets/js/private-media-resolver.mjs',s=>s.includes('signed_storage')&&s.includes('deviceCode')],
 ['C1C3 Player scope guard','tv-player/assets/js/pilot-playlist-scope.mjs',s=>s.includes('pilot_item_device_relation_invalid')],
 ['C1C4 release page','admin/tv-pilot-release.html',s=>s.includes('workerVerified')],
];
let pass=0, fail=0;
for(const [name,path,test] of checks) {
 const ok=fs.existsSync(path)&&test(fs.readFileSync(path,'utf8'));
 console.log(`[${ok?'PASS':'FAIL'}] ${name}`);ok?pass++:fail++;
}
for(const config of ['worker-tv-mjhk/wrangler.toml','worker-tv-mjhk/wrangler.jsonc','worker-tv-mjhk/wrangler.json','wrangler.toml','wrangler.jsonc']) {
 if(fs.existsSync(config))console.log(`[INFO] Wrangler config found: ${config}`);
}
console.log('[INFO] Source audit cannot verify whether Worker is deployed to Cloudflare.');
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail)process.exitCode=1;
