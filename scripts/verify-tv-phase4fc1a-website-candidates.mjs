import fs from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const files = Object.fromEntries(
 ['admin/tv-content.html','admin/tv-content.css','admin/tv-content.js',
  'admin/tv-website-candidates.mjs','admin/tv-website-candidates-core.mjs',
  'admin/tv-publish-revision.js'].map(p=>[p,fs.readFileSync(p,'utf8')])
);
let pass=0,fail=0;
function check(name,fn) {try{assert.equal(Boolean(fn()),true); console.log(`[PASS] ${name}`);pass++} catch(e){console.error(`[FAIL] ${name}: ${e.message}`);fail++}}
const h=files['admin/tv-content.html'],ui=files['admin/tv-website-candidates.mjs'],core=files['admin/tv-website-candidates-core.mjs'];
check('4F-C1A phase marker',()=>h.includes('Phase 4F-C1A'));
check('manual slideshow remains',()=>files['admin/tv-content.js'].includes('source_type.is.null,source_type.eq.manual'));
check('candidate panel included',()=>h.includes('id="websiteBridgePanel"'));
check('automatic module bootstrapped',()=>h.includes('type="module" src="tv-website-candidates.mjs"'));
check('no source changes to Website admin',()=>!h.includes('script src="admin.js"'));
check('agenda publish query',()=>ui.includes("db.from('kajian')")&&ui.includes(".eq('status','publish')"));
check('finance publish query',()=>ui.includes("db.from('keuangan')"));
check('Asia Jakarta cutoff',()=>core.includes("'Asia/Jakarta'"));
check('scheduled agenda filter',()=>core.includes('isoDate(row.tanggal) >= date'));
check('weekly finance only',()=>core.includes('daysBetween(row.periode_awal, row.periode_akhir) === 6'));
check('preview uses original Storage URLs',()=>ui.includes('storage/v1/object/public'));
check('preview URL host locked',()=>ui.includes('url.hostname === supabaseHost'));
check('safe textContent rendering',()=>ui.includes('el.textContent = String(text)'));
check('no write to content or playlist from candidate module',()=>!/(\.insert\s*\(|\.update\s*\(|\.delete\s*\(|\.upsert\s*\(|\.rpc\s*\()/i.test(ui+core));
check('Publisher source unchanged by module',()=>!ui.includes('tv_admin_publish'));
check('no direct publish or sync from module',()=>!/(sync_now|reload_player)/i.test(ui+core));
check('JS module syntax',()=>{execFileSync('node',['--check','admin/tv-website-candidates.mjs']);execFileSync('node',['--check','admin/tv-website-candidates-core.mjs']);return true});
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'REVIEW':'CLEAN'}`);
if(fail) process.exitCode=1;
