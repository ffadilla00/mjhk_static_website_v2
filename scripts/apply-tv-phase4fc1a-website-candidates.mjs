// Phase 4F-C1A safe installer. Extract ZIP to repository root before running.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo = process.cwd();
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const patchRoot = path.join(packageRoot, 'patches', 'phase4fc1a');
const tracked = {
  'admin/tv-content.html': 'e8e1a69b9b47dff6ae908f390e08edb40d333e9fd4d8a9de2bb6bd11b0d57196',
  'admin/tv-content.css': '28734c2536290a519d8584bd637d05838815e22c23790d33fdc60df3093d2c32',
};
const additional = ['admin/tv-website-candidates-core.mjs','admin/tv-website-candidates.mjs'];
const clean = (x) => Buffer.from(x.toString('utf8').replace(/\r\n/g,'\n'));
const digest = (x) => crypto.createHash('sha256').update(clean(x)).digest('hex');

for (const rel of ['admin/tv-content.js', 'admin/tv-publish-revision.js', 'admin/index.html']) {
  if (!fs.existsSync(path.join(repo,rel))) throw new Error(`Repository path missing: ${rel}. Run from MJHK root.`);
}
const plan = [];
for (const rel of [...Object.keys(tracked), ...additional]) {
  const dst = path.join(repo,rel);
  const src = path.join(patchRoot,rel);
  if (!fs.existsSync(src)) throw new Error(`Missing ZIP patch file: patches/phase4fc1a/${rel}`);
  if (tracked[rel] && !fs.existsSync(dst)) throw new Error(`Missing baseline: ${rel}`);
  const before = fs.existsSync(dst) ? fs.readFileSync(dst) : null;
  const after = fs.readFileSync(src);
  const afterHash = digest(after);
  const oldHash = before ? digest(before) : null;
  if (tracked[rel] && oldHash !== tracked[rel] && oldHash !== afterHash) {
    throw new Error(`STOP: ${rel} does not match supplied source baseline or C1A patch. No files changed. Current normalized sha256=${oldHash}`);
  }
  if (!tracked[rel] && before && oldHash !== afterHash) {
    throw new Error(`STOP: candidate module already exists with different content: ${rel}. No files changed.`);
  }
  plan.push({ rel,dst,after,changed:oldHash!==afterHash });
}
const modifiedTracked = plan.filter(x=>tracked[x.rel] && x.changed).map(x=>x.rel);
if (modifiedTracked.length) {
  const dirty=execFileSync('git',['status','--porcelain','--',...modifiedTracked],{cwd:repo,encoding:'utf8'}).trim();
  if (dirty) throw new Error(`STOP: uncommitted Slideshow files. Review/commit them before patching:\n${dirty}`);
}
const backupPath = path.join(repo,'audit-output','phase4fc1a-backup');
if (plan.some(x=>x.changed && tracked[x.rel])) fs.mkdirSync(backupPath,{recursive:true});
for (const item of plan) {
  if (!item.changed) { console.log(`[SKIP] ${item.rel} already matches C1A`);continue; }
  if (tracked[item.rel]) {
    const backup = path.join(backupPath,path.basename(item.rel));
    if (!fs.existsSync(backup)) fs.copyFileSync(item.dst, backup);
  }
  fs.mkdirSync(path.dirname(item.dst),{recursive:true});
  fs.writeFileSync(item.dst,item.after);
  console.log(`[WRITE] ${item.rel}`);
}
console.log('SUMMARY: C1A candidate preview installed. Source tables, storage, playlist, publisher, and revisions NOT changed.');
console.log('NEXT: node scripts/verify-tv-phase4fc1a-website-candidates.mjs');
