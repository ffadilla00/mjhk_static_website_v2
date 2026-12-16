import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
const root=process.cwd();
const pkg=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const norm=b=>b.toString('utf8').replace(/\r\n/g,'\n');
const files=['admin/tv-pilot-release.html','admin/tv-pilot-release.css','admin/tv-pilot-release.mjs'];
const required=['admin/tv-content.html','admin/tv-publish-revision.html',
 'tv-player/assets/js/private-media-resolver.mjs',
 'worker-tv-mjhk/src/pilot-media-entitlement.mjs',
 'supabase/tv/phase4fc1c3/01_install_pilot_typed_publisher.sql',
 'supabase/tv/phase4fc1c4/01_install_controlled_activation_rpc.sql'];
for(const rel of required) if(!fs.existsSync(path.join(root,rel))) throw Error(`STOP: prerequisite missing ${rel}`);
const worker=fs.readFileSync(path.join(root,'worker-tv-mjhk/src/index.js'),'utf8');
if(!worker.includes('maySignPilotMedia'))throw Error('STOP: C1C2 Gateway local guard not installed.');
const plans=[];
for(const rel of files) {
 const src=path.join(pkg,'patches/phase4fc1c4',rel),dst=path.join(root,rel);
 if(!fs.existsSync(src))throw Error(`STOP: missing packaged file ${rel}`);
 const next=fs.readFileSync(src),old=fs.existsSync(dst)?fs.readFileSync(dst):null;
 if(old && norm(old)!==norm(next))throw Error(`STOP: existing ${rel} differs; no files changed.`);
 plans.push({rel,dst,next,changed:!old});
}
for(const f of plans) {
 if(f.changed){fs.mkdirSync(path.dirname(f.dst),{recursive:true});fs.writeFileSync(f.dst,f.next);console.log('[WRITE]',f.rel);}
 else console.log('[SKIP]',f.rel,'already installed');
}
console.log('SUMMARY: C1C4 UI installed. NO SQL executed; NO activation, publish, deploy or revision changes.');
