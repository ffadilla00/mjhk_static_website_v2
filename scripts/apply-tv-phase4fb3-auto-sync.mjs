#!/usr/bin/env node
/* Phase 4F-B3. Apply only 3 UI files, never touch Supabase or Phase 4E. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const ROOT=process.cwd();
const HASH={
 'admin/tv-publish-revision.js':'2051725ead85cccd8e9f0ab452ae82ffa2a4c2202257a5616815d1d84ed80d10',
 'admin/tv-publish-revision.html':'ff8a725653abd58d8e0f0011419b41f86f2f0225f81e6c057a5a46bf991d69a2',
 'admin/tv-publish-revision.css':'31fc2cd487ade0b28c1d50d8afa0e8cb01f8f6f9d5911ac1eabdfbc29ebcae72'
};
const normalize=s=>s.replace(/\r\n/g,'\n');
const digest=s=>createHash('sha256').update(normalize(s)).digest('hex');
for(const check of ['admin/tv-devices.html','scripts/verify-tv-phase4fb2-pilot-controls.mjs']) {
 if(!fs.existsSync(path.join(ROOT,check)))throw Error(`Not an MJHK 4F-B2 repository root: ${check} missing`);
}
const tasks=[];
for (const [rel,oldHash] of Object.entries(HASH)) {
 const current=path.join(ROOT,rel);
 const incoming=path.join(ROOT,'patches/phase4fb3',rel);
 if(!fs.existsSync(current)||!fs.existsSync(incoming)) throw Error(`Missing input: ${rel}. Extract complete B3 ZIP to repository root.`);
 const before=fs.readFileSync(current,'utf8');
 const after=fs.readFileSync(incoming,'utf8');
 const old=digest(before),next=digest(after);
 if(old!==oldHash && old!==next) throw Error(`${rel} is not the locked B2 baseline or B3 output. STOP, no source files changed.\nExpected B2: ${oldHash}\nCurrent: ${old}\nB3: ${next}`);
 tasks.push({rel,current,before,after,changed:old!==next});
}
const backup=path.join(ROOT,'audit-output','phase4fb3-b2-backup');
fs.mkdirSync(backup,{recursive:true});
for (const t of tasks) {
 const b=path.join(backup,path.basename(t.rel));
 if (t.changed && !fs.existsSync(b)) fs.writeFileSync(b,t.before);
}
for (const t of tasks) {
 if(t.changed) fs.writeFileSync(t.current,t.after);
 console.log(`[${t.changed?'WRITE':'OK'}] ${t.rel}`);
}
console.log(`SUMMARY UI=3 CHECKED=3 CHANGED=${tasks.filter(x=>x.changed).length}. Database not touched.`);
console.log('NEXT: node scripts/verify-tv-phase4fb3-auto-sync.mjs');
