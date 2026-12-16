/** Verifies every sidebar Release Gate link without modifying source. */
import fs from 'node:fs';
import path from 'node:path';
const root = process.cwd();
const names = [
  'tv-content.html', 'tv-dedicated-screens.html', 'tv-devices.html',
  'tv-prayer-settings.html', 'tv-publish-revision.html',
  'tv-running-text.html', 'tv-theme-layout.html',
];
let pass=0, fail=0;
for (const name of names) {
  const file = path.join(root, 'admin', name);
  const html = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const start = html.search(/<nav\b[^>]*class=["'][^"']*\bmenu\b/i);
  const end = start >= 0 ? html.indexOf('</nav>',start) : -1;
  const nav = end >= 0 ? html.slice(start,end) : '';
  const hits = [...nav.matchAll(/<a\b[^>]*href=["']tv-pilot-release\.html["'][^>]*>/gi)];
  const publisher = nav.indexOf('href="tv-publish-revision.html"');
  const linkIndex = nav.indexOf('href="tv-pilot-release.html"');
  const good = hits.length === 1 && publisher >= 0 && linkIndex > publisher && /class=["'][^"']*menu-link/.test(hits[0][0]);
  if (good) { pass++; console.log(`[PASS] ${name} sidebar Release Gate link`); }
  else { fail++; console.error(`[FAIL] ${name} missing/duplicate/misplaced Release Gate link`); }
}
const gateFile = path.join(root,'admin/tv-pilot-release.html');
if (fs.existsSync(gateFile)) { pass++; console.log('[PASS] Release Gate target exists'); }
else { fail++; console.error('[FAIL] Release Gate target missing'); }
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail) process.exitCode=1;
