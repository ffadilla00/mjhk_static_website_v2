import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root=process.cwd();
const file=path.join(root,'scripts/regress-tv-phase4fc1c4.mjs');
const source=fs.readFileSync(file,'utf8');
let pass=0,fail=0;
function check(label,ok){console.log(`[${ok?'PASS':'FAIL'}] ${label}`);ok?pass++:fail++}
check('Operational UI detection present',source.includes("const operationalUI = fs.existsSync(relative('admin/tv-pilot-release-state.mjs'))"));
check('Operational verifier runs for post-publish UI',source.includes("['Operational UI static', 'scripts/verify-tv-phase4fc1c4-operational-ui.mjs']"));
check('Operational test runs for post-publish UI',source.includes("['Operational UI contract', 'scripts/test-tv-phase4fc1c4-operational-ui.mjs']"));
check('Legacy static verifier only in legacy branch',source.includes("  ] : [\n    ['Release Gate static', 'scripts/verify-tv-phase4fc1c4-release-page.mjs']"));
check('Legacy release contract stays checked',source.includes("['Release Gate contract', 'scripts/test-tv-phase4fc1c4-release-page.mjs']"));
check('No publish or database mutations introduced',!source.includes('db.rpc(')&&!source.includes('wrangler deploy'));
try{execFileSync(process.execPath,['--check',file],{cwd:root,stdio:'pipe'});check('Runner JS syntax valid',true)}catch{check('Runner JS syntax valid',false)}
console.log(`SUMMARY PASS=${pass} FAIL=${fail} RESULT=${fail?'FAIL':'CLEAN'}`);
if(fail)process.exitCode=1;
