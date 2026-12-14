import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const file = 'tv-player/assets/js/runtime-command-dispatcher.js';
const code = fs.readFileSync(file,'utf8');
const from = code.indexOf('syncNow: async () => {');
const to = code.indexOf('prepareReloadPlayer: async () => {', from + 1);
if (from < 0 || to < 0) throw new Error('Dispatcher syncNow boundaries missing');
const block = code.slice(from,to);
const checks = [
  ['revision sync still invoked', /runRevisionSyncNow\s*\(/.test(block)],
  ['real result status normalized', /result\.status\.toLowerCase\s*\(\s*\)/.test(block)],
  ['success/noop/applied map to ok:true', /if\s*\(\s*status\s*===\s*"success"\s*\|\|\s*status\s*===\s*"noop"\s*\|\|\s*status\s*===\s*"applied"\s*\)\s*\{\s*return\s*\{\s*ok:\s*true/.test(block)],
  ['failures still map to ok:false', /return\s*\{\s*ok:\s*false/.test(block)],
  ['reason is preserved', /typeof result\?\.reason === "string"/.test(block)],
  ['reloadPlayer remains a separate handler', /prepareReloadPlayer:\s*async/.test(code)],
  ['ACK handler remains', /ackCommand:\s*async/.test(code)]
];
try { execFileSync(process.execPath,['--check',file],{stdio:'pipe'}); checks.push(['JS syntax valid',true]); }
catch { checks.push(['JS syntax valid',false]); }
let bad=0;for(const [label,ok] of checks){console.log(`[${ok?'PASS':'FAIL'}] ${label}`);if(!ok)bad++;}
console.log(`SUMMARY PASS=${checks.length-bad} FAIL=${bad} RESULT=${bad?'FAIL':'CLEAN'}`);
if(bad)process.exitCode=1;
