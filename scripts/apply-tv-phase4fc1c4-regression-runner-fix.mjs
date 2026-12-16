import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root=process.cwd();
const packageRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const target=path.join(root,'scripts/regress-tv-phase4fc1c4.mjs');
const patch=path.join(packageRoot,'patches/phase4fc1c4-regression/scripts/regress-tv-phase4fc1c4.mjs');
const baseline='d7686fc49bd809ea27de1bce2ff72b0f0b1d6113738faef821ed87374f9dce1b';
const expected='449bae24d756dfc1338722d9178c6dfd1208d7890990d0a4ab82e62da29dd3c2';
function sha(bytes){return crypto.createHash('sha256').update(bytes).digest('hex')}
function normalize(bytes){return bytes.toString('utf8').replace(/\r\n/g,'\n')}
if(!fs.existsSync(target)||!fs.existsSync(patch))throw new Error('Missing runner or patch. Extract ZIP to repository root.');
if(!fs.existsSync(path.join(root,'.git')))throw new Error('Run at root mjhk_static_website_v2');
const actual=fs.readFileSync(target);
const desired=fs.readFileSync(patch);
if(sha(desired)!==expected)throw new Error('STOP: Packaged patch differs from expected checksum.');
const contentHash=sha(Buffer.from(normalize(actual)));
if(contentHash===expected){console.log('[SKIP] Final regression runner already upgraded.');process.exit(0)}
if(contentHash!==baseline)throw new Error('STOP: Regression runner diverges from original baseline. No files changed. Review manually.');
const backups=path.join(root,'audit-output/phase4fc1c4-regression-backups');
fs.mkdirSync(backups,{recursive:true});
const backup=path.join(backups,'regress-before-operational-'+sha(actual).slice(0,16)+'.mjs');
if(!fs.existsSync(backup))fs.writeFileSync(backup,actual);
fs.writeFileSync(target,desired);
console.log('[BACKUP] '+path.relative(root,backup));
console.log('[WRITE] scripts/regress-tv-phase4fc1c4.mjs');
console.log('[SCOPE] Regression runner ONLY. No application, database, Gateway, publish, or revision changes.');
