import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root=process.cwd();
let pass=0,fail=0;
function check(title,ok){
 console.log(`[${ok?'PASS':'FAIL'}] ${title}`);(ok?pass++:fail++);
}
const pages=['tv.html','tv-content.html','tv-running-text.html','tv-dedicated-screens.html','tv-theme-layout.html','tv-prayer-settings.html','tv-devices.html','tv-publish-revision.html','tv-pilot-release.html'];
for (const name of pages) {
 const f=path.join(root,'admin',name);
 const html=fs.existsSync(f)?fs.readFileSync(f,'utf8'):'';
 const start=html.search(/<nav\b[^>]*class=["'][^"']*\bmenu\b/i);
 const end=start>=0?html.indexOf('</nav>',start):-1;
 const nav=end>start?html.slice(start,end):'';
 const matches=[...nav.matchAll(/<a\b(?=[^>]*href=["']tv-pilot-release\.html["'])[^>]*>[\s\S]*?<\/a>/gi)];
 check(`${name}: exactly one Aktivasi Pilot navigation`,matches.length===1 && matches[0][0].includes('>Aktivasi Pilot</a>'));
}
const html=fs.readFileSync(path.join(root,'admin/tv-pilot-release.html'),'utf8');
for(const needle of ['tv-dedicated-screens.html','tv-theme-layout.html','tv-prayer-settings.html']) {
 check(`Release page restored ${needle}`, html.includes(`href="${needle}"`));
}
check('Release page uses Indonesian title',html.includes('<h1>Aktivasi Pilot</h1>'));
const app=fs.readFileSync(path.join(root,'admin/tv-pilot-release.mjs'),'utf8');
check('Status RPC used read-only from UI',app.includes("db.rpc('tv_admin_bridge_pilot_publication_status')"));
check('Completion shown only after derived proof',app.includes('derivePilotReleaseState(report, attestation)'));
check('UI does not select raw snapshot',!app.includes('.from(\'tv_config_revisions\')')&&!app.includes('.from("tv_config_revisions")'));
check('Legacy activation/cancel RPC still retained',app.includes('tv_admin_bridge_pilot_activate_finance')&&app.includes('tv_admin_bridge_pilot_cancel_activation'));
const sql=fs.readFileSync(path.join(root,'supabase/tv/phase4fc1c4-operational/01_install_pilot_publication_status_readonly_rpc.sql'),'utf8');
check('RPC read-only and admin-guarded',sql.includes('SECURITY DEFINER')&&sql.includes('is_mjhk_admin()')&&!/\b(UPDATE|DELETE|INSERT|TRUNCATE)\s+(?:INTO|FROM|public\.)/i.test(sql.replace(/--[^\n]*/g,'')));
check('RPC checks exact snapshot playlist IDs and content IDs',sql.includes("snap.value->>'id'=v_item.playlist_id::text")&&sql.includes("snap.value->>'content_id'=v_item.content_id::text")&&sql.includes("snap.value->'payload'->>'media_content_id'=v_item.content_id::text"));
check('RPC checks scope and exclusive device links',sql.includes("v_item.device_scope IS DISTINCT FROM 'selected'")&&sql.includes('rel.device_id=v_pilot.id'));
check('RPC checks desired=applied',sql.includes('v_pilot.desired_revision_id IS DISTINCT FROM v_pilot.applied_revision_id'));
check('RPC does not grant anon',sql.includes('FROM PUBLIC,anon')&&sql.includes('TO authenticated'));
for(const rel of ['admin/tv-pilot-release.mjs','admin/tv-pilot-release-state.mjs']){
 try {execFileSync('node',['--check',path.join(root,rel)],{stdio:'pipe'});check(`${rel} JS syntax`,true)}catch{check(`${rel} JS syntax`,false)}
}
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail)process.exitCode=1;
