/**
 * MJHK TV 4F-C1C.4 final regression, READ ONLY with respect to application source/database.
 * Run from repository root: node scripts/regress-tv-phase4fc1c4.mjs
 * Generates audit-output/phase4fc1c4-regression/ (do not git add this directory).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const phases = [];
const warnings = [];
const failures = [];
const relative = (file) => path.join(root, file);
const now = new Date().toISOString();
const auditDir = relative('audit-output/phase4fc1c4-regression');

function record(name, status, detail = '') {
  phases.push({ name, status, detail: String(detail).slice(0, 10000) });
  const prefix = status === 'PASS' ? '[PASS]' : status === 'WARN' ? '[WARN]' : '[FAIL]';
  console.log(`${prefix} ${name}${detail && status !== 'PASS' ? `: ${String(detail).slice(0, 220)}` : ''}`);
  if (status === 'FAIL') failures.push(name);
  if (status === 'WARN') warnings.push(name);
}
function shell(name, command, args = [], required = true) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000,
    maxBuffer: 5 * 1024 * 1024,
  });
  const log = (result.stdout || '') + (result.stderr || '');
  if (result.error || result.status !== 0) {
    record(name, required ? 'FAIL' : 'WARN', result.error?.message || `exit=${result.status}\n${log.slice(-1700)}`);
    return { ok: false, log };
  }
  record(name, 'PASS', log);
  return { ok: true, log };
}
function requiredFile(file) {
  const ok = fs.existsSync(relative(file));
  record(`Source ada: ${file}`, ok ? 'PASS' : 'FAIL', ok ? '' : 'file not found');
  return ok;
}

console.log('MJHK TV Phase 4F-C1C.4 FINAL REGRESSION (LOCAL ONLY)');
console.log(`Timestamp: ${now}`);
console.log('No deploy, DB writes, publish, activation, or revision changes.\n');
const gitRoot = shell('Git repository dikenali', 'git', ['rev-parse', '--show-toplevel']);
if (!gitRoot.ok) {
  console.log('STOP: Run this script from the repository root.');
  process.exit(1);
}

for (const file of [
  'admin/tv-pilot-release.html',
  'admin/tv-pilot-release.mjs',
  'admin/tv-publish-revision.html',
  'tv-player/assets/js/presentation-binding.js',
  'tv-player/assets/js/private-media-resolver.mjs',
  'tv-player/assets/js/pilot-playlist-scope.mjs',
  'worker-tv-mjhk/src/index.js',
  'worker-tv-mjhk/src/signed-media-url.mjs',
  'supabase/tv/phase4fc1c4/03_verify_activation_and_revision_readonly.sql',
]) requiredFile(file);

for (const file of [
  'admin/tv-pilot-release.mjs',
  'admin/tv-pilot-release-state.mjs',
  'tv-player/assets/js/presentation-binding.js',
  'tv-player/assets/js/presentation-adapter.js',
  'tv-player/assets/js/presentation-scheduler.js',
  'tv-player/assets/js/private-media-resolver.mjs',
  'tv-player/assets/js/pilot-playlist-scope.mjs',
  'worker-tv-mjhk/src/index.js',
  'worker-tv-mjhk/src/pilot-media-entitlement.mjs',
  'worker-tv-mjhk/src/signed-media-url.mjs',
]) {
  if (fs.existsSync(relative(file))) shell(`Syntax ${file}`, process.execPath, ['--check', relative(file)]);
}

// The original release verifier checks old HTML/CSS/JS byte hashes.
// Operational UI deliberately replaced those three files after publication.
// Verify the actual installed phase, rather than requiring obsolete hashes.
const operationalUI = fs.existsSync(relative('admin/tv-pilot-release-state.mjs'));
const regressionScripts = [
  ...(operationalUI ? [
    ['Operational UI static', 'scripts/verify-tv-phase4fc1c4-operational-ui.mjs'],
    ['Operational UI contract', 'scripts/test-tv-phase4fc1c4-operational-ui.mjs'],
  ] : [
    ['Release Gate static', 'scripts/verify-tv-phase4fc1c4-release-page.mjs'],
  ]),
  ['Release Gate contract', 'scripts/test-tv-phase4fc1c4-release-page.mjs'],
  ['Source readiness', 'scripts/audit-tv-phase4fc1c4-live-readiness.mjs'],
  ['Heartbeat FK static', 'scripts/verify-tv-phase4fc1c4-heartbeat-fk-hotfix.mjs'],
  ['Heartbeat FK contract', 'scripts/test-tv-phase4fc1c4-heartbeat-fk-hotfix.mjs'],
  ['Signed URL static', 'scripts/verify-tv-phase4fc1c4-signed-url-hotfix.mjs'],
  ['Signed URL contract', 'scripts/test-tv-phase4fc1c4-signed-url-hotfix.mjs'],
  ['Publish/Auto Sync contract', 'scripts/test-tv-phase4fb3-auto-sync.mjs'],
  ['Command status hotfix contract', 'scripts/test-tv-phase4fb31-command-result-hotfix.mjs'],
];
for (const [name, file] of regressionScripts) {
  if (!fs.existsSync(relative(file))) {
    record(name, 'WARN', `${file} missing; inspect scripts installation.`);
    continue;
  }
  const result = shell(name, process.execPath, [relative(file)]);
  if (result.ok && /(?:FAIL\s*[=:]\s*[1-9]|RESULT\s*=\s*FAIL|RESULT\s*=\s*DIRTY)/i.test(result.log)) {
    record(`${name} output summary`, 'FAIL', result.log.slice(-1200));
  }
}

shell('git diff --check', 'git', ['diff', '--check']);
shell('git diff --cached --check', 'git', ['diff', '--cached', '--check']);
const status = shell('git status --short', 'git', ['status', '--short']);
if (status.ok) {
  console.log('\n--- Git working tree (review before commit) ---');
  console.log(status.log.trim() || '(clean)');
  console.log('--- End Git status ---\n');
  if (/\?\?\s+(?:audit-output\/|patches\/)/m.test(status.log)) {
    record('Audit/patch working files must NOT be staged blindly', 'WARN', 'Use explicit git add, not git add -A.');
  }
}

const adminDir = relative('admin');
if (fs.existsSync(adminDir)) {
  const tvPages = fs.readdirSync(adminDir)
    .filter((name) => /^tv(?:-|\.)[^/]*\.html$/i.test(name))
    .filter((name) => {
      const html = fs.readFileSync(path.join(adminDir, name), 'utf8');
      return html.includes('class="sidebar"') && html.includes('tv-publish-revision.html');
    });
  const missingLink = tvPages.filter((name) => !fs.readFileSync(path.join(adminDir, name), 'utf8').includes('href="tv-pilot-release.html"'));
  if (missingLink.length) record('Navigasi Release Gate konsisten', 'WARN', `Missing link: ${missingLink.join(', ')}`);
  else if (tvPages.length) record(`Navigasi Release Gate konsisten (${tvPages.length} pages)`, 'PASS');
  else record('Navigasi Release Gate belum terdeteksi', 'WARN', 'Review sidebar HTML manually.');
}

fs.mkdirSync(auditDir, { recursive: true });
const result = {
  phase: '4F-C1C.4', mode: 'LOCAL_REGRESSION_NO_LIVE_TEST', timestamp_utc: now,
  counts: {
    pass: phases.filter((x) => x.status === 'PASS').length,
    warn: warnings.length, fail: failures.length,
  },
  tests: phases,
  live_checks: [
    'SQL read-only: revision 11 desired=applied; snapshot 2 pages; TV MASJID untouched; Global NULL',
    'Browser: heartbeat HTTP 200; Gateway media HTTP 200; signed image fetch HTTP 200',
    'Browser: page 1 duration 20 seconds, page 2 duration 15 seconds in order',
    'Browser: both images still render after signed URL renewal beyond 600 seconds',
    'Device isolation: TV MASJID desired/applied NULL and no pilot content',
    'CMS navigation: Release Gate menu reachable from every TV CMS page',
  ],
  commit_ready: false,
  note: 'Commit readiness requires user-provided live verification and navigation review, not just this local runner.',
};
fs.writeFileSync(path.join(auditDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
const summary = `# MJHK TV 4F-C1C.4 Local Regression\n\nTimestamp (UTC): ${now}\n\nPASS: ${result.counts.pass}; WARN: ${result.counts.warn}; FAIL: ${result.counts.fail}\n\nResult: ${failures.length ? 'FAIL' : warnings.length ? 'REVIEW' : 'LOCAL CLEAN, LIVE UNVERIFIED'}\n\n## Warnings\n${warnings.length ? warnings.map((w) => `- ${w}`).join('\n') : '- None'}\n\n## Outstanding live checks\n${result.live_checks.map((x) => `- [ ] ${x}`).join('\n')}\n\nDo not commit until live checks and navigation review are complete.\n`;
fs.writeFileSync(path.join(auditDir, 'summary.md'), summary);
console.log(`\nSUMMARY LOCAL PASS=${result.counts.pass} WARN=${result.counts.warn} FAIL=${result.counts.fail} RESULT=${failures.length ? 'FAIL' : warnings.length ? 'REVIEW' : 'LOCAL_CLEAN_LIVE_PENDING'}`);
console.log('REPORT: audit-output/phase4fc1c4-regression/{result.json,summary.md}');
console.log('LIVE: Run read-only SQL and browser checks separately. No claim of E2E PASS.');
if (failures.length) process.exitCode = 1;
