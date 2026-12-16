/**
 * MJHK TV C1C.4: guarded sidebar navigation hotfix.
 * Only adds one anchor following Publish & Revision in seven known CMS HTML pages.
 * Does NOT modify scripts, styles, database, Gateway or Player.
 * Idempotent. Backups stored in audit-output/ and must not be committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const names = [
  'tv-content.html',
  'tv-dedicated-screens.html',
  'tv-devices.html',
  'tv-prayer-settings.html',
  'tv-publish-revision.html',
  'tv-running-text.html',
  'tv-theme-layout.html',
];
const releasePage = path.join(root, 'admin/tv-pilot-release.html');
if (!fs.existsSync(releasePage)) throw new Error('STOP: C1C.4 Release Gate page not found.');
try {
  execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, stdio: 'pipe' });
} catch {
  throw new Error('STOP: Run from mjhk_static_website_v2 Git repository root.');
}

function inspect(fileName) {
  const file = path.join(root, 'admin', fileName);
  if (!fs.existsSync(file)) throw new Error(`STOP: Missing ${fileName}. No changes written.`);
  const original = fs.readFileSync(file, 'utf8');
  if (!/<aside\b[^>]*class=["'][^"']*\bsidebar\b/i.test(original)) {
    throw new Error(`STOP: Sidebar not found: ${fileName}. No changes written.`);
  }
  const navStart = original.search(/<nav\b[^>]*class=["'][^"']*\bmenu\b/i);
  if (navStart < 0) throw new Error(`STOP: Sidebar nav not found in ${fileName}. No changes written.`);
  const navEnd = original.indexOf('</nav>', navStart);
  if (navEnd < 0) throw new Error(`STOP: Nav close missing in ${fileName}. No changes written.`);
  const nav = original.slice(navStart, navEnd);
  const existing = [...nav.matchAll(/<a\b[^>]*href=["']tv-pilot-release\.html["'][^>]*>/gi)];
  if (existing.length > 1) throw new Error(`STOP: Duplicate Release Gate links: ${fileName}. No changes written.`);
  if (existing.length === 1) return { file, fileName, original, next: original, changed: false };
  const anchors = [...nav.matchAll(/(^[ \t]*)(<a\b[^>]*\bclass=["'][^"']*\bmenu-link\b[^"']*["'][^>]*\bhref=["']tv-publish-revision\.html["'][^>]*>[\s\S]*?<\/a>)/gm)];
  // Attribute ordering may differ, so fallback searches any Publish anchor in the sidebar nav.
  const fallback = [...nav.matchAll(/(^[ \t]*)(<a\b(?=[^>]*href=["']tv-publish-revision\.html["'])[^>]*>[\s\S]*?<\/a>)/gm)];
  const matches = anchors.length ? anchors : fallback;
  if (matches.length !== 1 || !/menu-link/.test(matches[0][2])) {
    throw new Error(`STOP: Expected exactly one Publish & Revision sidebar link: ${fileName}. No changes written.`);
  }
  const anchor = matches[0];
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const link = `${anchor[1]}<a class="menu-link" href="tv-pilot-release.html">C1C.4 Pilot Release Gate</a>`;
  const at = navStart + anchor.index + anchor[0].length;
  const next = original.slice(0, at) + eol + link + original.slice(at);
  return { file, fileName, original, next, changed: true };
}

// Preflight ALL targets before writing ANY file.
const plan = names.map(inspect);
const changes = plan.filter(x => x.changed);
if (changes.length) {
  const audit = path.join(root, 'audit-output/phase4fc1c4-sidebar-backup');
  fs.mkdirSync(audit, { recursive: true });
  for (const row of changes) {
    const backup = path.join(audit, row.fileName);
    if (fs.existsSync(backup)) {
      const existing = fs.readFileSync(backup, 'utf8');
      if (existing !== row.original) {
        throw new Error(`STOP: Existing backup differs: ${row.fileName}. No changes written. Move backup before retry.`);
      }
    }
  }
  for (const row of changes) {
    const backup = path.join(audit, row.fileName);
    if (!fs.existsSync(backup)) fs.copyFileSync(row.file, backup);
  }
  for (const row of changes) {
    fs.writeFileSync(row.file, row.next, 'utf8');
    console.log(`[WRITE] admin/${row.fileName}`);
  }
}
for (const row of plan.filter(x => !x.changed)) console.log(`[SKIP] admin/${row.fileName} already linked`);
console.log(`SUMMARY: ${plan.length} nav pages inspected, ${changes.length} changed. No JS, CSS, database, Gateway, Player, publisher or revision touched.`);
console.log('NEXT: node scripts/verify-tv-phase4fc1c4-sidebar-navigation.mjs');
