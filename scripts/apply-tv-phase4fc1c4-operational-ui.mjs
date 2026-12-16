#!/usr/bin/env node
/**
 * Phase 4F-C1C.4 operational UI patch. Run from repository root.
 * Fully preflights expected UI sources, stores per-file backups and writes only UI files.
 * Supabase read-only RPC is installed separately by an admin in the SQL editor.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlFiles = [
  'admin/tv.html',
  'admin/tv-content.html',
  'admin/tv-running-text.html',
  'admin/tv-dedicated-screens.html',
  'admin/tv-theme-layout.html',
  'admin/tv-prayer-settings.html',
  'admin/tv-devices.html',
  'admin/tv-publish-revision.html',
];
const releaseFiles = ['admin/tv-pilot-release.html', 'admin/tv-pilot-release.css', 'admin/tv-pilot-release.mjs'];
const stateFile = 'admin/tv-pilot-release-state.mjs';
const patchRoot = path.join(pkg,'patches','phase4fc1c4-operational');
const originalHashes = {
  'admin/tv-pilot-release.html': '1ffdc92e54c79edaec780772d2d09fcfd2dfcfad29247e6cf0aaa0b64b27848c',
  'admin/tv-pilot-release.css': '5b22a140d03ac3395818a988e337babc7654c451740defc97fc3b76b00182c27',
  'admin/tv-pilot-release.mjs': 'e775a115242dfcea8dc5c4a94591b1287d2ba481f7c2f78d91d062a81c16d67a',
};
const normalized = s => s.replace(/\r\n/g,'\n');
const sha = s => crypto.createHash('sha256').update(normalized(s)).digest('hex');

try { execFileSync('git',['rev-parse','--show-toplevel'],{cwd:root,stdio:'pipe'}); }
catch { throw new Error('STOP: Jalankan dari root Git repository MJHK.'); }
if (!fs.existsSync(path.join(root,'admin/tv.html'))) throw new Error('STOP: admin/tv.html tidak ada.');

function patchNav(source, rel) {
  const start=source.search(/<nav\b[^>]*class=["'][^"']*\bmenu\b/i);
  const end=start>=0 ? source.indexOf('</nav>',start) : -1;
  if (start<0 || end<0) throw new Error(`STOP: Nav CMS tidak ditemukan: ${rel}`);
  let nav=source.slice(start,end);
  const anchors=[...nav.matchAll(/<a\b(?=[^>]*href=["']tv-pilot-release\.html["'])[^>]*>[\s\S]*?<\/a>/gi)];
  const publisher=[...nav.matchAll(/<a\b(?=[^>]*href=["']tv-publish-revision\.html["'])[^>]*>[\s\S]*?<\/a>/gi)];
  if (anchors.length>1 || publisher.length!==1) throw new Error(`STOP: Sidebar anchors tidak unik: ${rel}`);
  if (anchors.length===1) {
    const original=anchors[0][0];
    const revised=original.replace(/>\s*(?:C1C\.4 Pilot Release Gate|Aktivasi Pilot)\s*<\/a>/,'>Aktivasi Pilot</a>');
    if (revised===original && !original.includes('>Aktivasi Pilot</a>')) {
      throw new Error(`STOP: Label tidak dikenal pada ${rel}; periksa manual.`);
    }
    nav=nav.replace(original,revised);
  } else {
    const old=publisher[0][0];
    const newline=source.includes('\r\n')?'\r\n':'\n';
    const whitespace=(nav.slice(0,publisher[0].index).match(/(?:^|\n)([ \t]*)$/)||[])[1]||'      ';
    nav=nav.replace(old, old+newline+whitespace+'<a class="menu-link" href="tv-pilot-release.html">Aktivasi Pilot</a>');
  }
  return source.slice(0,start)+nav+source.slice(end);
}

// Preflight all 8 navigation sources and three known release sources before modifying any.
const plan=[];
for(const rel of htmlFiles) {
  const file=path.join(root,rel);
  if (!fs.existsSync(file)) throw new Error(`STOP: File tidak ditemukan: ${rel}`);
  const old=fs.readFileSync(file,'utf8');
  const next=patchNav(old,rel);
  plan.push({rel,old,next});
}
for (const rel of releaseFiles) {
  const file=path.join(root,rel);
  const packageFile=path.join(patchRoot,rel);
  if (!fs.existsSync(file)||!fs.existsSync(packageFile)) throw new Error(`STOP: Release source tidak ditemukan: ${rel}`);
  const old=fs.readFileSync(file,'utf8');
  const next=fs.readFileSync(packageFile,'utf8');
  if (sha(old)!==originalHashes[rel] && sha(old)!==sha(next)) {
    throw new Error(`STOP: ${rel} berbeda dari baseline C1C.4. Tidak ada file diubah. Periksa git diff dan review manual.`);
  }
  plan.push({rel,old,next});
}
const newPath=path.join(root,stateFile);
const stateSrc=path.join(patchRoot,stateFile);
if (!fs.existsSync(stateSrc)) throw new Error('STOP: Berkas helper state hilang.');
const stateNext=fs.readFileSync(stateSrc,'utf8');
if (fs.existsSync(newPath) && sha(fs.readFileSync(newPath,'utf8'))!==sha(stateNext)) {
  throw new Error(`STOP: ${stateFile} sudah ada dengan isi berbeda.`);
}
plan.push({rel:stateFile,old:fs.existsSync(newPath)?fs.readFileSync(newPath,'utf8'):null,next:stateNext});

let count=0;
const backupRoot=path.join(root,'audit-output/phase4fc1c4-operational-ui-backup');
for(const row of plan) {
  if (row.old!==null && sha(row.old)===sha(row.next)) {
    console.log(`[SKIP] ${row.rel}`);
    continue;
  }
  if (row.old!==null) {
    const name=path.join(backupRoot,row.rel+'.'+sha(row.old).slice(0,12)+'.bak');
    fs.mkdirSync(path.dirname(name),{recursive:true});
    if(!fs.existsSync(name)) fs.writeFileSync(name,row.old,'utf8');
    else if(fs.readFileSync(name,'utf8')!==row.old) throw new Error(`Backup conflict: ${name}`);
  }
  fs.writeFileSync(path.join(root,row.rel),row.next,'utf8');
  console.log(`[WRITE] ${row.rel}`);
  count++;
}
console.log(`SUMMARY: ${plan.length} files checked; ${count} written; UI ONLY. No RPC executed, publish, activation, device, Gateway, or revision changed.`);
console.log('NEXT: install SQL read-only status RPC, then verify + test.');
