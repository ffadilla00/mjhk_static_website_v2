import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
const root=process.cwd();
const pkg=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let pass=0,fail=0;
function check(label,ok){console.log(`[${ok?'PASS':'FAIL'}] ${label}`);ok?pass++:fail++;}
const rels=['admin/tv-pilot-release.html','admin/tv-pilot-release.css','admin/tv-pilot-release.mjs'];
const norm=b=>b.toString('utf8').replace(/\r\n/g,'\n');
for(const rel of rels){const dest=path.join(root,rel),src=path.join(pkg,'patches/phase4fc1c4',rel);
 check(`source ${rel} unchanged`,fs.existsSync(dest)&&norm(fs.readFileSync(dest))===norm(fs.readFileSync(src)));
}
const sql=fs.readFileSync(path.join(root,'supabase/tv/phase4fc1c4/01_install_controlled_activation_rpc.sql'),'utf8');
const js=fs.readFileSync(path.join(root,'admin/tv-pilot-release.mjs'),'utf8');
for (const [label,expected] of [
 ['SQL install transaction',/\bBEGIN;[\s\S]*\bCOMMIT;/],
 ['SQL admin guard',/is_mjhk_admin/],
 ['SQL legacy publisher lock shared',/pg_advisory_xact_lock\(41462,1\)/],
 ['SQL only 2 content statuses promoted',/UPDATE public\.tv_content SET status='published'/],
 ['SQL only selected playlists activated',/UPDATE public\.tv_playlist_items SET active=true[\s\S]*device_scope='selected'/],
 ['SQL latest weekly finance',/periode_akhir-periode_awal=6/],
 ['SQL two page expected ordering',/v_expected_order:=600[\s\S]*v_expected_order:=602/],
 ['SQL storage object existence check',/FROM storage\.objects/],
 ['SQL one pilot device guard',/MJHK-6A1CCCFD7F842D6F/],
 ['SQL avoids changing TV MASJID',/tv_masjid_revision_changed/],
 ['SQL action has exact expected revision pointer',/p_expected_revision_id IS NULL/],
 ['SQL cancel only when old desired=applied',/pilot_already_published_or_revision_changed/],
 ['No SQL auto publish',/^((?!\bUPDATE\s+public\.tv_devices|\bINSERT\s+INTO\s+public\.tv_config_revisions).)*$/s],
])check(label,expected.test(sql));
for(const [label,pattern] of [
 ['UI calls read only gate',/db\.rpc\('tv_admin_bridge_pilot_release_gate'/],
 ['UI activation through RPC',/db\.rpc\(rpcName/],
 ['UI requires exact confirmation',/value\.trim\(\) === CONFIRM/],
 ['UI rejects duplicate clicks',/if \(busy \|\| !sessionReady/],
 ['UI requires Worker confirmation',/workerVerified.*checked/],
 ['UI has no direct insert/update',/^((?!\.from\(|db\.rpc\('tv_admin_publish_pilot_config').)*$/s],
])check(label,pattern.test(js));
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail)process.exitCode=1;
