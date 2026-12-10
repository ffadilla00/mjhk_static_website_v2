/**
 * MJHK Phase 4F-A resumed contract audit v2.
 * Read-only: does not mutate repository, database, or player state.
 * Run from project root: node scripts/audit-tv-phase4fa-resume-v2.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const out = path.join(root, 'audit-output');
fs.mkdirSync(out, { recursive: true });
const result = {
  phase: '4F-A', version: 2, mode: 'read-only', repository: path.basename(root),
  checkedAt: new Date().toISOString(), files: {}, functions: {},
  sourceTables: {}, snapshotSourceTables: [], snapshotKeys: [],
  player: {}, navigation: {}, potentialGaps: [], notes: [],
};
let PASS = 0, WARN = 0, FAIL = 0;
const lines = [];
const log = (s='') => lines.push(s);
const logCheck = (ok, label, required=false) => {
  const state = ok ? 'PASS' : required ? 'FAIL' : 'WARN';
  if (ok) PASS++; else if (required) FAIL++; else WARN++;
  log(`[${state}] ${label}`);
};
const fileExists = rel => fs.existsSync(path.join(root,rel));
const read = rel => fileExists(rel) ? fs.readFileSync(path.join(root,rel),'utf8') : '';
const repoRel = abs => path.relative(root,abs).replaceAll('\\','/');
const walk = (sub, allowedExts=['.sql']) => {
  const start=path.join(root,sub); if (!fs.existsSync(start)) return [];
  const hits=[];
  function recur(dir){
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      if (['.git','node_modules','audit-output'].includes(entry.name)) continue;
      if (/\.before-|\.bak$|\.backup$/.test(entry.name)) continue;
      const full=path.join(dir,entry.name);
      if (entry.isDirectory()) recur(full);
      else if (entry.isFile() && allowedExts.includes(path.extname(entry.name))) hits.push(full);
    }
  }
  recur(start);return hits;
};
const unique = arr => [...new Set(arr)].sort();
const refs = text => unique([...text.matchAll(/\b(?:public\.)?(tv_[a-z][a-z0-9_]*)\b/gi)].map(x=>x[1].toLowerCase()));

log('=== MJHK TV PHASE 4F-A RESUME AUDIT V2 ===');
log(`Repository: ${result.repository}`);
log('Read-only. No publication, revision assignment, or database writes.');
log();
log('1) Core contract files');
const core = {
  'player revision client':'tv-player/assets/js/revision-client.js',
  'player validator':'tv-player/assets/js/revision-validator.js',
  'player revision store':'tv-player/assets/js/revision-store.js',
  'player sync orchestrator':'tv-player/assets/js/revision-sync-orchestrator.js',
  'player sync startup':'tv-player/assets/js/revision-sync-startup.js',
  'player ACK delivery':'tv-player/assets/js/revision-ack-delivery.js',
  'player ACK outbox':'tv-player/assets/js/revision-ack-outbox.js',
  'Gateway worker':'worker-tv-mjhk/src/index.js',
  'CMS TV navigation':'admin/tv.html',
  'Dedicated screens editor':'admin/tv-dedicated-screens.js',
  'Theme editor':'admin/tv-theme-layout.js',
  'Prayer settings editor':'admin/tv-prayer-settings.js',
  'Content editor':'admin/tv-content.js',
  'Running text editor':'admin/tv-running-text.js',
};
for (const [name,file] of Object.entries(core)){
  const exists=fileExists(file);
  result.files[file]={exists};
  logCheck(exists,`${name} (${file})`, name==='Gateway worker'||name==='CMS TV navigation');
}

log();log('2) Local Supabase RPC inventory');
const sqlFiles=walk('supabase/tv');
const signatures={
  'tv_admin_publish_config': /create\s+or\s+replace\s+function\s+(?:public\.)?tv_admin_publish_config\s*\(/i,
  'tv_device_get_revision': /create\s+or\s+replace\s+function\s+(?:public\.)?tv_device_get_revision\s*\(/i,
  'tv_device_ack_revision': /create\s+or\s+replace\s+function\s+(?:public\.)?tv_device_ack_revision\s*\(/i,
};
for (const [name,re] of Object.entries(signatures)) {
  const matches=[];
  for (const file of sqlFiles) {
    const txt=fs.readFileSync(file,'utf8');
    const start=re.exec(txt);
    if (!start) continue;
    const body=txt.slice(start.index, Math.min(txt.length,start.index+35000));
    const closing=body.indexOf('$$;',body.indexOf('AS $$'));
    const snippet=closing >= 0 ? body.slice(0,closing+3) : body;
    matches.push({file:repoRel(file), line:txt.slice(0,start.index).split('\n').length, body:snippet});
  }
  result.functions[name]={matches:matches.map(({file,line})=>({file,line}))};
  logCheck(matches.length>0,`${name} defined locally (${matches.length} matching file${matches.length===1?'':'s'})`,true);
  for (const m of matches) log(`   ${m.file}:${m.line}`);
  if (name==='tv_admin_publish_config' && matches.length){
    const best=matches.find(m=>m.file.includes('phase2b'))??matches[0];
    const body=best.body;
    result.snapshotSourceTables=refs(body).filter(x=>!['tv_config_revisions','tv_devices','tv_system_settings'].includes(x));
    if (/\btv_system_settings\b/i.test(body)) result.snapshotSourceTables.unshift('tv_system_settings');
    const section=body.match(/v_snapshot\s*:=\s*jsonb_build_object\s*\(([\s\S]*?)\n\s*update\s+public\.tv_config_revisions/i)?.[1] ?? body;
    result.snapshotKeys=unique([...section.matchAll(/'([a-z][a-z0-9_]+)'\s*,/gi)].map(x=>x[1]));
    result.functions[name].guards={
      adminGuard:/is_mjhk_admin\s*\(/i.test(body),
      insertedRevision:/insert\s+into\s+(?:public\.)?tv_config_revisions\b/i.test(body),
      updatesDesired:/desired_revision_id\s*=/i.test(body),
      setsActive:/active_revision_id\s*=/i.test(body),
      marksSuperseded:/superseded/i.test(body),
    };
    for (const [guard,ok] of Object.entries(result.functions[name].guards))
      logCheck(ok,`publish RPC ${guard}`,false);
  }
}

log();log('3) CMS configuration source inventory');
const cmsFiles=walk('admin',['.js']);
const fromRe=/\.from\(\s*['"](tv_[a-z][a-z0-9_]*)['"]\s*\)/gi;
for (const file of cmsFiles){
  const text=fs.readFileSync(file,'utf8');
  let match;
  while ((match=fromRe.exec(text))) {
    const name=match[1].toLowerCase();
    if (!result.sourceTables[name]) result.sourceTables[name]=[];
    result.sourceTables[name].push(repoRel(file));
  }
}
for (const [tbl,files] of Object.entries(result.sourceTables)) result.sourceTables[tbl]=unique(files);
const sourceTables=Object.keys(result.sourceTables).sort();
const snapshotTables=unique(result.snapshotSourceTables);
log(`Source tables found by direct .from() calls (${sourceTables.length}):`);
for(const t of sourceTables) log(`   ${t}: ${result.sourceTables[t].join(', ')}`);
log('Tables referenced inside historical publish function:');
for(const t of snapshotTables) log(`   ${t}`);
const candidates=sourceTables.filter(x=>!snapshotTables.includes(x) && !/tv_(devices|device_|config_revisions|audit|security_events)/.test(x));
result.potentialGaps=candidates;
if(candidates.length){
  log(`[REVIEW] Tables edited/referenced by CMS but not directly referenced in historical publish function (${candidates.length}):`);
  for(const t of candidates)log(`   ${t}`);
  result.notes.push('Unreferenced table is not automatically a bug. The publisher may serialize indirectly or the table may be admin-only. Review each field against the player schema.');
} else log('[PASS] No unmatched tables found from this simple source comparison.');
log('Snapshot keys inferred from static SQL:');
for(const k of result.snapshotKeys) log(`   ${k}`);

log();log('4) Gateway and player wiring');
const worker=read('worker-tv-mjhk/src/index.js');
const checks={
  'Gateway revision route':/\/v1\/device\/revision/i.test(worker),
  'Gateway revision ACK':/\/v1\/device\/revision\/ack/i.test(worker),
  'Player startup sync':/startRevisionStartupSync|RevisionSyncOrchestrator/.test(read('tv-player/assets/js/revision-sync-startup.js')),
  'Player LKG store':/LastKnownGood|lastKnownGood|last_known_good/i.test(read('tv-player/assets/js/revision-store.js')),
  'Player ACK handling':/revision_id|desired_revision_id/i.test(read('tv-player/assets/js/revision-ack-delivery.js')),
  'CMS navigation Publish & Revision':/Publish\s*(?:&|&amp;)\s*Revision/i.test(read('admin/tv.html')),
};
for(const [name,ok] of Object.entries(checks)) { result.player[name]=ok;logCheck(ok,name,false); }

log();log('5) Syntax of player revision JS');
for (const [label,rel] of Object.entries(core)) {
  if (!label.startsWith('player ') || !fileExists(rel)) continue;
  const chk=spawnSync(process.execPath,['--check',path.join(root,rel)],{encoding:'utf8'});
  const ok=chk.status===0;
  result.files[rel].syntaxOk=ok;
  logCheck(ok,`${rel} syntax`,true);
}

log();log('6) Audit interpretation');
log('   STATUS: ANALYSIS ONLY, NOT PROOF THAT PUBLISH IS SAFE.');
log('   Compare existing snapshot builder with Phase 4C/4D settings and player schema.');
log('   Verify live RPC definitions and grants against deployed Supabase, not just git SQL.');
log('   Never publish/repoint/revoke/ACK during Phase 4F-A.');
log();log(`SUMMARY PASS=${PASS} WARN=${WARN} FAIL=${FAIL}`);
log(FAIL ? 'LOCAL AUDIT: INCOMPLETE (fix missing source before proceeding)' : 'LOCAL AUDIT: CAPTURED (needs contract review and live SQL result)');

result.counts={pass:PASS,warn:WARN,fail:FAIL};
const report=path.join(out,'phase4fa-local-report-v2.txt');
const json=path.join(out,'phase4fa-source-map-v2.json');
fs.writeFileSync(report,lines.join('\n')+'\n');
fs.writeFileSync(json,JSON.stringify(result,null,2)+'\n');
process.stdout.write(lines.join('\n')+'\n');
console.log(`\nArtifacts: ${path.relative(root,report)}, ${path.relative(root,json)}`);
if(FAIL) process.exitCode=1;
