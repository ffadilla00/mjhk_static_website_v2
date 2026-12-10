#!/usr/bin/env node
/* MJHK TV 4F-B1: source-only UI installer. Run from repository root. */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = process.cwd();
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const canonical = ["admin/tv.html", "admin/tv-devices.html", "admin/tv-admin.css", "assets/js/supabase-client.js"];
const targets = ["admin/tv-publish-revision.html", "admin/tv-publish-revision.css", "admin/tv-publish-revision.js"];
const navPages = [
  "admin/tv.html", "admin/tv-content.html", "admin/tv-running-text.html",
  "admin/tv-dedicated-screens.html", "admin/tv-theme-layout.html",
  "admin/tv-prayer-settings.html", "admin/tv-devices.html",
];
for (const rel of canonical) {
  if (!fs.existsSync(path.join(root, rel))) {
    console.error(`[FAIL] Bukan root MJHK repo atau file wajib hilang: ${rel}`);
    process.exit(1);
  }
}

// Refuse to overwrite an unrelated implementation and refuse partial install.
for (const rel of targets) {
  const dest = path.join(root,rel);
  if (!fs.existsSync(dest)) continue;
  const current = fs.readFileSync(dest,"utf8");
  if (!current.includes("4F-B1")) {
    console.error(`[FAIL] File ${rel} sudah ada, tidak ditimpa (bukan 4F-B1).`);
    process.exit(1);
  }
}

for (const rel of targets) {
  const src = path.join(packageRoot, rel);
  const dest = path.join(root,rel);
  const content = fs.readFileSync(src,"utf8");
  if (fs.existsSync(dest) && fs.readFileSync(dest,"utf8")===content) {
    console.log(`[OK] ${rel} sudah cocok`);
  } else {
    fs.writeFileSync(dest,content,"utf8");
    console.log(`[WRITE] ${rel}`);
  }
}

const replacement = '<a class="menu-link" href="tv-publish-revision.html">Publish &amp; Revision</a>';
let count = 0, warnings = 0;
for (const rel of navPages) {
  const file=path.join(root,rel);
  if (!fs.existsSync(file)) {console.warn(`[WARN] Halaman tidak ditemukan: ${rel}`);warnings++;continue;}
  const source=fs.readFileSync(file,"utf8");
  if (/href\s*=\s*["']tv-publish-revision\.html["']/i.test(source)) {
    console.log(`[OK] Navigation sudah wired: ${rel}`);count++;continue;
  }
  // Replace exactly the known disabled "Publish & Revision Phase 4F" button.
  // Preserve all other UI/scripts and refuse broad string replacement.
  const pattern=/<button\b(?=[^>]*\bdisabled\b)(?=[^>]*\bmenu-link\b)[^>]*>\s*Publish\s*(?:&amp;|&)\s*Revision\s*<small>\s*Phase\s*4F\s*<\/small>\s*<\/button>/i;
  if (!pattern.test(source)) {
    console.warn(`[WARN] Placeholder Phase 4F tidak cocok, cek sidebar manual: ${rel}`);
    warnings++;continue;
  }
  fs.writeFileSync(file,source.replace(pattern,replacement),"utf8");
  console.log(`[WIRE] ${rel}`);count++;
}
console.log(`\nSUMMARY: UI=3 NAV_OK=${count}/${navPages.length} WARN=${warnings}`);
console.log("BOUNDARY: no Supabase calls, schema updates, publish, or deploy from installer.");
console.log("NEXT: node scripts/verify-tv-phase4fb1-readonly-ui.mjs");
if (count === 0) process.exitCode=2;
