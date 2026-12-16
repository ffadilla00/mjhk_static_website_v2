import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const root = process.cwd();
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = [
  'worker-tv-mjhk/src/index.js',
  'worker-tv-mjhk/src/pilot-media-entitlement.mjs',
];
const meta = JSON.parse(fs.readFileSync(path.join(packageRoot,'scripts/tv-phase4fc1c2-baseline.json'),'utf8'));
const hash = buf => createHash('sha256').update(buf.toString('utf8').replace(/\r\n/g,'\n')).digest('hex');
const checks=[];
for (const rel of targets) {
  const source = path.join(packageRoot,'patches/phase4fc1c2',rel);
  const dest = path.join(root,rel);
  if (!fs.existsSync(source)) throw new Error(`STOP: missing packaged patch ${source}`);
  const replacement=fs.readFileSync(source);
  const before=fs.existsSync(dest)?fs.readFileSync(dest):null;
  if (rel.endsWith('index.js')) {
    if (!before) throw new Error('STOP: existing Worker source is missing');
    if (![meta.source_sha256_LF,meta.patched_sha256_LF].includes(hash(before))) {
      throw new Error(`STOP: Worker source differs from audited baseline: current LF SHA256=${hash(before)}. No files changed.`);
    }
  } else if(before && hash(before)!==hash(replacement)) {
    throw new Error(`STOP: existing helper module differs: ${rel}. No files changed.`);
  }
  checks.push({rel,dest,before,replacement,needsChange:!before || hash(before)!==hash(replacement)});
}
const changed = checks.filter(x=>x.needsChange);
if (changed.length) {
  const trackedChanges = execFileSync('git',['status','--porcelain','--',...changed.filter(x=>x.before).map(x=>x.rel)],{cwd:root,encoding:'utf8'}).trim();
  if (trackedChanges) throw new Error(`STOP: local changes in Worker files. Commit/review first.\n${trackedChanges}`);
}
const backupDir=path.join(root,'audit-output/phase4fc1c2-backup/worker-tv-mjhk/src');
fs.mkdirSync(backupDir,{recursive:true});
for(const item of changed) {
  if(item.before) fs.writeFileSync(path.join(backupDir,path.basename(item.rel)),item.before);
  fs.mkdirSync(path.dirname(item.dest),{recursive:true});
  fs.writeFileSync(item.dest,item.replacement);
  console.log(`[WRITE] ${item.rel}`);
}
for(const item of checks.filter(x=>!x.needsChange)) console.log(`[SKIP] ${item.rel} already matches C1C2`);
console.log('SUMMARY: Gateway source patched locally. NOT deployed. No Supabase, Player, Publisher, playlist, revision, or command changes.');
console.log('NEXT: node scripts/test-tv-phase4fc1c2-gateway-media-guard.mjs');
