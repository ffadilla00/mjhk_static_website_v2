import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=process.cwd(),pkg=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const names=['presentation-adapter.js','presentation-binding.js','presentation-scheduler.js','private-media-resolver.mjs','pilot-playlist-scope.mjs'];
const sha=b=>crypto.createHash('sha256').update(b.toString('utf8').replace(/\r\n/g,'\n')).digest('hex');
let pass=0,fail=0;
function check(label,ok){console.log(`[${ok?'PASS':'FAIL'}] ${label}`);ok?pass++:fail++;}
for(const name of names){const rel=`tv-player/assets/js/${name}`;
 const a=path.join(root,rel),b=path.join(pkg,'patches/phase4fc1c3',rel);
 check(`${name} packaged hash match`,fs.existsSync(a)&&fs.existsSync(b)&&sha(fs.readFileSync(a))===sha(fs.readFileSync(b)));
}
const sql=fs.readFileSync(path.join(root,'supabase/tv/phase4fc1c3/01_install_pilot_typed_publisher.sql'),'utf8');
check('SQL publisher pilot only',sql.includes("p_device_code IS DISTINCT FROM 'MJHK-6A1CCCFD7F842D6F'"));
check('SQL has typed playlist projection',sql.includes('media_content_id')&&sql.includes('pilot_playlist_contract'));
check('SQL never embeds signed URL',!sql.includes('signObject(')&&!sql.includes("'image_url',"));
check('SQL does not publish on installation',!/^\s*(INSERT INTO public.tv_config_revisions|UPDATE public.tv_devices|UPDATE public.tv_playlist_items)/mi.test(sql.split('CREATE OR REPLACE FUNCTION')[0]));
check('SQL sorts by playlist priority and order',sql.includes('ORDER BY pi.priority DESC, pi.sort_order, pi.id'));
check('SQL requires published approved content',sql.includes('PILOT_BRIDGE_NOT_APPROVED_OR_PUBLISHED') && sql.includes("c.status = 'published'"));
check('SQL target relation must be exclusive',sql.includes('count(*) FROM public.tv_playlist_item_devices pid'));
check('SQL revision and media URLs not written on install',sql.includes("'revision_status', 'draft'") && !sql.includes('signedURL'));
check('SQL transaction',sql.includes('BEGIN;')&&sql.trim().endsWith('COMMIT;'));
check('C1C2 Gateway entitlement retained',fs.readFileSync(path.join(root,'worker-tv-mjhk/src/index.js'),'utf8').includes('maySignPilotMedia'));
check('C1C3 did not enable playlist from browser',!fs.readFileSync(path.join(root,'tv-player/assets/js/private-media-resolver.mjs'),'utf8').includes('tv_playlist_items'));
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'REVIEW':'CLEAN'}`);
if(fail)process.exitCode=1;
