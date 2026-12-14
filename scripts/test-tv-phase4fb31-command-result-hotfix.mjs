import fs from 'node:fs';
const code = fs.readFileSync('tv-player/assets/js/runtime-command-dispatcher.js','utf8');
const from = code.indexOf('syncNow: async () => {');
const to = code.indexOf('prepareReloadPlayer: async () => {', from + 1);
if (from < 0 || to < 0) throw new Error('Expected syncNow handler missing');
const block = code.slice(from,to);
const match = block.match(/if\s*\(\s*(status\s*===\s*"success"\s*\|\|\s*status\s*===\s*"noop"\s*\|\|\s*status\s*===\s*"applied")\s*\)\s*\{\s*return\s*\{\s*ok:\s*true/);
if(!match)throw new Error('Cannot identify patched success predicate');
const predicate=Function('status',`return Boolean(${match[1]});`);
const cases=[
 ['applied marks execution successful','applied',true],
 ['success still successful','success',true],
 ['noop still successful','noop',true],
 ['failed remains failure','failed',false],
 ['unknown remains failure','unknown',false],
 ['missing result status remains failure','',false],
 ['reason not used as a success substitute','revision_applied',false]
];
let bad=0;for(const [label,status,want] of cases){const ok=predicate(status)===want;console.log(`[${ok?'PASS':'FAIL'}] ${label}`);if(!ok)bad++;}
console.log(`SUMMARY TEST PASS=${cases.length-bad} FAIL=${bad} RESULT=${bad?'FAIL':'CLEAN'}`);
if(bad)process.exitCode=1;
