import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
const pkg=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {derivePilotReleaseState}=await import(pathToFileURL(path.join(pkg,'patches/phase4fc1c4-operational/admin/tv-pilot-release-state.mjs')).href);
let pass=0; function check(label,fn){try{fn();console.log(`[PASS] ${label}`);pass++}catch(e){console.error(`[FAIL] ${label}: ${e.message}`);process.exitCode=1}}
const rev='ee2052ae-292c-465d-a109-922c491bb7b8';
const report={ready:false,activated:false,errors:['current_pilot_revision_has_playlist'],active_pages:2,pilot_desired_revision_id:rev,pilot_applied_revision_id:rev,tv_masjid_desired_revision_id:null,tv_masjid_applied_revision_id:null,global_active_revision_id:null};
const proof={published_synced:true,revision_id:rev,revision_number:11,tv_masjid_unchanged:true,global_active_unchanged:true,validated_items:[{snapshot_match:true},{snapshot_match:true}]};
check('Published revision 11 classified as completed, not blocked',()=>{const s=derivePilotReleaseState(report,proof);assert.equal(s.code,'PUBLISHED_SYNCED');assert.equal(s.canActivate,false);assert.equal(s.canCancel,false)});
check('No published proof remains blocked',()=>assert.equal(derivePilotReleaseState(report,{}).code,'BLOCKED'));
check('Proof with other revision rejected',()=>assert.equal(derivePilotReleaseState(report,{...proof,revision_id:'not-equal'}).code,'BLOCKED'));
check('Proof with missing snapshot relation rejected',()=>assert.equal(derivePilotReleaseState(report,{...proof,validated_items:[{snapshot_match:true},{snapshot_match:false}]}).code,'BLOCKED'));
check('Proof with TV MASJID mutation rejected',()=>assert.equal(derivePilotReleaseState(report,{...proof,tv_masjid_unchanged:false}).code,'BLOCKED'));
check('Proof with global activation rejected',()=>assert.equal(derivePilotReleaseState(report,{...proof,global_active_unchanged:false}).code,'BLOCKED'));
check('Legacy pre-publish state preserved',()=>assert.equal(derivePilotReleaseState({...report,activated:true,errors:[]}, {...proof,published_synced:false}).code,'PRE_PUBLISH'));
check('Legacy READY state preserved',()=>assert.equal(derivePilotReleaseState({...report,active_pages:0,ready:true,errors:[]},{published_synced:false}).code,'READY'));
check('Partial playlist cannot report completed',()=>assert.equal(derivePilotReleaseState({...report,active_pages:1},proof).code,'BLOCKED'));
check('Mismatched desired/applied cannot report completed',()=>assert.equal(derivePilotReleaseState({...report,pilot_applied_revision_id:null},proof).code,'BLOCKED'));

// Test guarded installation against a fixture emulating seven nav pages plus dashboard.
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'mjhk-c1c4-operational-'));
function w(rel,text){const f=path.join(temp,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,text)}
try{
 execFileSync('git',['init','-q'],{cwd:temp});
 const src=path.join(pkg,'fixtures');
 for(const name of ['tv-pilot-release.html','tv-pilot-release.css','tv-pilot-release.mjs'])w('admin/'+name,fs.readFileSync(path.join(src,name),'utf8'));
 const navPages=['tv.html','tv-content.html','tv-running-text.html','tv-dedicated-screens.html','tv-theme-layout.html','tv-prayer-settings.html','tv-devices.html','tv-publish-revision.html'];
 for(const name of navPages){w('admin/'+name,`<aside class="sidebar"><nav class="menu">\n<a class="menu-link" href="tv-publish-revision.html">Publish &amp; Revision</a>\n${name==='tv.html'?'':'<a class="menu-link" href="tv-pilot-release.html">C1C.4 Pilot Release Gate</a>'}\n</nav></aside>`)}
 w('supabase/tv/phase4fc1c4-operational/01_install_pilot_publication_status_readonly_rpc.sql',fs.readFileSync(path.join(pkg,'supabase/tv/phase4fc1c4-operational/01_install_pilot_publication_status_readonly_rpc.sql'),'utf8'));
 const exe=path.join(pkg,'scripts/apply-tv-phase4fc1c4-operational-ui.mjs');
 execFileSync('node',[exe],{cwd:temp,stdio:'pipe'});
 check('Installer restores three display menus',()=>{const h=fs.readFileSync(path.join(temp,'admin/tv-pilot-release.html'),'utf8');for(const n of ['tv-dedicated-screens.html','tv-theme-layout.html','tv-prayer-settings.html'])assert.ok(h.includes(n))});
 check('Installer normalizes all 9 sidebar links',()=>{for(const n of [...navPages,'tv-pilot-release.html']){const h=fs.readFileSync(path.join(temp,'admin',n),'utf8');assert.equal((h.match(/>Aktivasi Pilot<\/a>/g)||[]).length,1)}});
 const out=execFileSync('node',[exe],{cwd:temp,encoding:'utf8'});
 check('Installer rerun idempotent',()=>assert.ok(out.includes('0 written')));
 const verification=execFileSync('node',[path.join(pkg,'scripts/verify-tv-phase4fc1c4-operational-ui.mjs')],{cwd:temp,encoding:'utf8'});
 check('Full verification clean on local fixture',()=>assert.ok(verification.includes('FAIL=0 RESULT=CLEAN')));
 // Negative fixture: unrelated modification of release JS must cause full STOP before any write.
 let page=fs.readFileSync(path.join(temp,'admin/tv-pilot-release.mjs'),'utf8');
 fs.writeFileSync(path.join(temp,'admin/tv-pilot-release.mjs'),page+'\n// unrelated local edit\n');
 const before=fs.readFileSync(path.join(temp,'admin/tv-pilot-release.html'),'utf8');
 let refused=false;try{execFileSync('node',[exe],{cwd:temp,stdio:'pipe'})}catch{refused=true}
 check('Diverged source refuses overwrite',()=>assert.equal(refused,true));
 check('Diverged source causes zero file changes',()=>assert.equal(fs.readFileSync(path.join(temp,'admin/tv-pilot-release.html'),'utf8'),before));
}finally{fs.rmSync(temp,{recursive:true,force:true})}
console.log(`SUMMARY TEST PASS=${pass} FAIL=${process.exitCode?1:0} RESULT=${process.exitCode?'FAIL':'CLEAN'}`);
