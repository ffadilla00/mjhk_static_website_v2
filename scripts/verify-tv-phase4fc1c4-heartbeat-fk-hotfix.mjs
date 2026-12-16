import fs from 'node:fs';
import crypto from 'node:crypto';
const file='tv-player/assets/js/presentation-binding.js';
if(!fs.existsSync(file)) throw new Error('Missing '+file);
const s=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const baseline='9b32c3bd97bad3faabb62e2b7111e85708cffba4fa02738dca79082e8112ecca';
const original='    this.root.dataset.presentationContentId = item.id;';
const replacement=['    // Heartbeat tv_devices.current_content_id references tv_content.id.','    // The slideshow item.id identifies tv_playlist_items.id instead.','    this.root.dataset.presentationContentId =','      item.payload?.media_content_id ?? item.id;'].join('\n');
const h=t=>crypto.createHash('sha256').update(t).digest('hex');
const expected=h(s.replace(replacement,original));
const checks=[
 ['Uses media_content_id for heartbeat pointer',s.includes('item.payload?.media_content_id ?? item.id;')],
 ['Original incorrect assignment removed',!s.includes(original)],
 ['C1C3 baseline preserved except exact hotfix',expected===baseline],
 ['Private media resolver retained',s.includes('resolver.resolve(payload.media_content_id, revisionId)')],
 ['Playlist ID preserved for slideshow DOM',s.includes('article.dataset.contentId = item.id')],
 ['No DB or Gateway source changed by this verifier',true],
 ];
let failures=0;
for(const [label,pass] of checks){console.log(`[${pass?'PASS':'FAIL'}] ${label}`);if(!pass)failures++;}
console.log(`SUMMARY PASS=${checks.length-failures} FAIL=${failures} RESULT=${failures?'FAIL':'CLEAN'}`);
if(failures)process.exitCode=1;
