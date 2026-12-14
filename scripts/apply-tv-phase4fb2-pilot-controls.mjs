#!/usr/bin/env node
/* MJHK Phase 4F-B2 - guarded UI-only installer, run from repo root.
   Only touches 3 Publish & Revision files. Does not write to Supabase. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = process.cwd();
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseHashes = {
  'admin/tv-publish-revision.html': 'cbb042d290c47ff0344f5119f81370f7543ed6d534aaedbf889eec77e7779f94',
  'admin/tv-publish-revision.css': '03639ba5037debaf9d27625ac0b5ba596c7da80e454e517bacb6a7bace0d7320',
  'admin/tv-publish-revision.js': '281c885afbeb3ae7a03c8451208402f05b454daff16a6d1e70568d397d9f4317',
};
function digest(s) { return createHash('sha256').update(s).digest('hex'); }
// Git for Windows may check out tracked text as CRLF (core.autocrlf=true)
// while the canonical B1 ZIP contains LF. Compare canonical LF only.
// This does NOT ignore whitespace or other source-code changes.
function canonicalDigest(bytes) {
  return digest(Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
}

for (const key of ['admin/tv.html','admin/tv-devices.html','assets/js/supabase-client.js']) {
  if (!fs.existsSync(path.join(root,key))) throw new Error(`Not MJHK repository root: ${key} not found`);
}
const all = [];
for (const [rel,base] of Object.entries(baseHashes)) {
  const oldPath = path.join(root,rel);
  const newPath = path.join(packageRoot,'patches/phase4fb2',rel);
  if (!fs.existsSync(oldPath)||!fs.existsSync(newPath)) throw new Error(`Missing file: ${rel}`);
  const before = fs.readFileSync(oldPath);
  const after = fs.readFileSync(newPath);
  const oldHash = canonicalDigest(before);
  const newHash = canonicalDigest(after);
  if (oldHash !== base && oldHash !== newHash) {
    throw new Error(`${rel} differs beyond line endings. STOP: no files changed.\n` +
      `  canonical worktree SHA256: ${oldHash}\n` +
      `  expected B1 SHA256:      ${base}\n` +
      `  expected B2 SHA256:      ${newHash}\n` +
      `  Compare using: git --no-pager diff HEAD -- ${rel}`);
  }
  const lineEnding = before.includes(Buffer.from('\r\n')) ? 'CRLF' : 'LF';
  all.push({rel,oldPath,after,changed:oldHash!==newHash,lineEnding});
}
// Never overwrite uncommitted local edits. The user must commit locked 4F-B1 first.
const needWrite=all.filter(x=>x.changed).map(x=>x.rel);
if (needWrite.length) {
  const changes=execFileSync('git',['status','--porcelain','--',...needWrite],{cwd:root,encoding:'utf8'}).trim();
  if (changes) throw new Error(`Uncommitted Publish & Revision files detected:\n${changes}\nCommit 4F-B1 before patching B2.`);
}
for (const f of all) {
  if (f.changed) fs.writeFileSync(f.oldPath,f.after);
  console.log(`[${f.changed?'WRITE':'OK'}] ${f.rel} (previous EOL=${f.lineEnding})`);
}
console.log('SUMMARY: 3 UI files checked. No backend, gateway, schema, or Phase 4E changes.');
console.log('NEXT: node scripts/verify-tv-phase4fb2-pilot-controls.mjs');
