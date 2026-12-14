import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const rel = 'tv-player/assets/js/runtime-command-dispatcher.js';
const file = path.join(root, rel);
const backup = path.join(root, 'audit-output/phase4fb31-backup/runtime-command-dispatcher.js');
const fail = (message) => { throw new Error(`[STOP] ${message}`); };

if (!fs.existsSync(file)) fail(`Missing ${rel}. Run from repository root.`);
if (!fs.existsSync(path.join(root, 'admin/tv-publish-revision.js')) ||
    !fs.existsSync(path.join(root, 'tv-player/assets/js/revision-sync-startup.js'))) {
  fail('Project baseline files missing. Run from mjhk_static_website_v2 root.');
}
const source = fs.readFileSync(file, 'utf8');
const start = source.indexOf('syncNow: async () => {');
const end = source.indexOf('prepareReloadPlayer: async () => {', start + 1);
if (start < 0 || end <= start) fail('Expected Phase 4E-C1 syncNow/prepareReloadPlayer boundaries missing.');
let block = source.slice(start, end);
if (!block.includes('runRevisionSyncNow(') || !block.includes('outcome?.result') ||
    !block.includes('result.status.toLowerCase()') || !/ok:\s*false/.test(block)) {
  fail('Unexpected Phase 4E-C1 dispatcher shape. Review manually.');
}
if (/status\s*===\s*["']applied["']/.test(block)) {
  console.log('[NOOP] Already maps status "applied" to success. No file changed.');
  process.exit(0);
}
const exact = /status\s*===\s*"success"\s*\|\|\s*status\s*===\s*"noop"/g;
const matches = [...block.matchAll(exact)];
if (matches.length !== 1) fail(`Expected exactly one success/noop condition, found ${matches.length}.`);
const match = matches[0];
const indent = match[0].match(/(?:^|\r?\n)([ \t]*)status\s*===\s*"noop"/)?.[1] ?? '          ';
const eol = source.includes('\r\n') ? '\r\n' : '\n';
const replacement = `${match[0]} ||${eol}${indent}status === "applied"`;
block = block.slice(0, match.index) + replacement + block.slice(match.index + match[0].length);
const updated = source.slice(0, start) + block + source.slice(end);
if (updated === source) fail('No change prepared.');

// Check generated syntax before modifying the original, then preserve the original bytes.
const scratch = path.join(os.tmpdir(), `mjhk-b31-${process.pid}.mjs`);
try {
  fs.writeFileSync(scratch, updated, 'utf8');
  execFileSync(process.execPath, ['--check', scratch], { stdio: 'pipe' });
} catch (error) {
  fail(`Generated JavaScript syntax check failed: ${String(error?.stderr || error?.message || error)}`);
} finally {
  try { fs.unlinkSync(scratch); } catch { /* best effort temp cleanup */ }
}

// Do not overwrite other local changes, particularly in a locked Phase 4E file.
try {
  const changes = execFileSync('git', ['status', '--porcelain', '--', rel], { cwd: root, encoding: 'utf8' }).trim();
  if (changes) fail(`${rel} has uncommitted modifications:\n${changes}\nReview/commit them first; do not restore blindly.`);
} catch (error) {
  if (String(error?.message || '').startsWith('[STOP]')) throw error;
  fail('Git status check failed. Do not patch an unverified working tree.');
}
fs.mkdirSync(path.dirname(backup), { recursive: true });
if (fs.existsSync(backup)) {
  if (!fs.readFileSync(backup).equals(Buffer.from(source, 'utf8'))) {
    fail(`Existing backup differs: ${backup}. Preserve it and review before retrying.`);
  }
} else {
  fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
}
fs.writeFileSync(file, updated, 'utf8');
console.log(`[WRITE] ${rel}`);
console.log(`[BACKUP] ${path.relative(root, backup).replaceAll('\\', '/')}`);
console.log('[CHANGE] Treat outcome.result.status === "applied" as sync execution success.');
console.log('[UNCHANGED] Backend, Gateway, Supabase, publisher, revision ACK, and other Phase 4E sources.');
console.log('NEXT: node scripts/verify-tv-phase4fb31-command-result-hotfix.mjs');
