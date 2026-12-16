import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=process.cwd();
const pkg=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const baseline=JSON.parse(fs.readFileSync(path.join(pkg,'scripts/phase4fc1c3-baseline.json'),'utf8'));
const names=['presentation-adapter.js','presentation-binding.js','presentation-scheduler.js',
  'private-media-resolver.mjs','pilot-playlist-scope.mjs'];
const rels=names.map(n=>`tv-player/assets/js/${n}`);
const sha=b=>crypto.createHash('sha256').update(b.toString('utf8').replace(/\r\n/g,'\n')).digest('hex');
for(const required of ['tv-player/assets/js/gateway-client.js','tv-player/assets/js/device-session.js',
 'worker-tv-mjhk/src/pilot-media-entitlement.mjs','worker-tv-mjhk/src/index.js',
 'supabase/tv/phase4fc1b/01_install_website_bridge_staging_rpc.sql']) {
 if(!fs.existsSync(path.join(root,required)))throw Error(`STOP: missing prerequisite ${required}`);
}
if(!fs.readFileSync(path.join(root,'worker-tv-mjhk/src/index.js'),'utf8').includes('maySignPilotMedia'))
 throw Error('STOP: C1C2 Worker media guard must be installed locally first.');
const plans=[];
for(const rel of rels){
 const dest=path.join(root,rel), p=path.join(pkg,'patches/phase4fc1c3',rel);
 if(!fs.existsSync(p))throw Error(`STOP: missing packaged patch ${rel}`);
 const old=fs.existsSync(dest)?fs.readFileSync(dest):null;
 const next=fs.readFileSync(p);
 const h=old?sha(old):null,nh=sha(next);
 if(old && h!==nh && h!==baseline[rel])throw Error(`STOP: ${rel} diverges from audited baseline (${h}). No changes made.`);
 plans.push({rel,dest,old,next,changed:h!==nh});
}
const changed=plans.filter(x=>x.changed);
const tracked=changed.filter(x=>x.old).map(x=>x.rel);
if(tracked.length){
 const status=execFileSync('git',['status','--porcelain','--',...tracked],{cwd:root,encoding:'utf8'}).trim();
 // Reject unstaged existing edits, preserving user's work.
 if(status)throw Error(`STOP: local modifications on audited Player source. Commit or inspect first:\n${status}`);
}
for(const item of changed){
 if(item.old){
  const backup=path.join(root,'audit-output/phase4fc1c3-player-backup',item.rel);
  fs.mkdirSync(path.dirname(backup),{recursive:true});
  if(!fs.existsSync(backup))fs.writeFileSync(backup,item.old);
 }
 fs.mkdirSync(path.dirname(item.dest),{recursive:true});
 fs.writeFileSync(item.dest,item.next);
 console.log(`[WRITE] ${item.rel}`);
}
for(const item of plans.filter(x=>!x.changed))console.log(`[SKIP] ${item.rel}`);
console.log('SUMMARY: 5 Player files checked. SQL NOT installed. Gateway NOT deployed. No playlist/revision writes.');
