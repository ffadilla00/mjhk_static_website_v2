// Phase 4F-C1B safe installer. C1A source must match exact packaged baseline (LF/CRLF normalized).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const repo=process.cwd();
const pkg=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const patch=path.join(pkg,'patches','phase4fc1b');
const patchFiles=[
 'admin/tv-content.html','admin/tv-content.css','admin/tv-website-candidates.mjs',
 'admin/tv-website-bridge-core.mjs','admin/tv-website-bridge-stage.mjs',
];
const baseline={
 'admin/tv-content.html': '1194995fd24f8212c03b751b46cf74d4d3684a32a2754510fb21dd6069f052fd',
 'admin/tv-content.css':'57e770cef9e155308cd69aa5584b8d5c69f4439ab2eb4823160cb468f72ce3d2',
 'admin/tv-website-candidates.mjs':'75308ce457c8d336ed2cb9dd09a67f40aa709f8ae52b0f717d4fb4fcb3fa810e',
};
const digest=x=>crypto.createHash('sha256').update(Buffer.from(x.toString('utf8').replace(/\r\n/g,'\n'))).digest('hex');
for(const required of ['admin/tv-content.js','admin/tv-website-candidates-core.mjs','admin/tv-publish-revision.js','admin/index.html']){
 if(!fs.existsSync(path.join(repo,required)))throw Error(`STOP: MJHK root missing ${required}.`);
}
if(!fs.readFileSync(path.join(repo,'admin/tv-content.js'),'utf8').includes('source_type.is.null,source_type.eq.manual')){
 throw Error('STOP: slideshow manual boundary differs from audited source.');
}
if(!fs.existsSync(path.join(pkg,'supabase/tv/phase4fc1b/01_install_website_bridge_staging_rpc.sql'))){
 throw Error('STOP: SQL install missing from extracted package.');
}
const plans=[];
for(const rel of patchFiles){
 const dest=path.join(repo,rel),src=path.join(patch,rel);
 if(!fs.existsSync(src))throw Error(`STOP: patch file missing ${rel}`);
 const before=fs.existsSync(dest)?fs.readFileSync(dest):null;
 const after=fs.readFileSync(src);
 const oldHash=before?digest(before):null, newHash=digest(after);
 if(baseline[rel]){
   if(oldHash!==baseline[rel] && oldHash!==newHash)throw Error(`STOP: ${rel} is not matching C1A or C1B. normalized_sha256=${oldHash}. No files changed.`);
 } else if(before && oldHash!==newHash) {
   throw Error(`STOP: ${rel} exists with different source. No files changed.`);
 }
 plans.push({rel,dest,before,after,changed:oldHash!==newHash});
}
const backup=path.join(repo,'audit-output','phase4fc1b-c1a-backup');
for(const item of plans){
 if(!item.changed){console.log(`[SKIP] ${item.rel} already matches C1B`);continue;}
 if(item.before){
   fs.mkdirSync(backup,{recursive:true});
   const target=path.join(backup,path.basename(item.rel));
   if(!fs.existsSync(target))fs.writeFileSync(target,item.before);
 }
 fs.mkdirSync(path.dirname(item.dest),{recursive:true});
 fs.writeFileSync(item.dest,item.after);
 console.log(`[WRITE] ${item.rel}`);
}
console.log('SUMMARY: C1B staging UI installed. SQL requires separate Supabase install. No Player, Publisher, or Phase 4E/B3 source changed.');
console.log('NEXT: node scripts/verify-tv-phase4fc1b-website-staging.mjs');
