import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {maySignPilotMedia,PILOT_MEDIA_DEVICE_CODE} from '../worker-tv-mjhk/src/pilot-media-entitlement.mjs';
const worker=(await import(pathToFileURL(path.resolve('worker-tv-mjhk/src/index.js')).href)).default;
const REV='2f91bb95-7002-448d-9ea4-2d96c3e0256b';
const CID='2f91bb95-7002-448d-9ea4-2d96c3e0256a';
const PID='2f91bb95-7002-448d-9ea4-2d96c3e0256c';
const DID='f6cf4616-8e65-4edb-8bc4-c01e0b01ff27';
const OTHER='31c2dcb7-c119-4e9f-b8c0-1e07827a43f3';
const make =()=>({
  authenticatedDeviceCode:PILOT_MEDIA_DEVICE_CODE,
  authenticatedBootstrap:{device_id:DID,desired_revision_id:REV},
  desiredRevision:{id:REV,status:'draft',change_summary:{mode:'pilot',device_code:PILOT_MEDIA_DEVICE_CODE,is_global_publication:false},snapshot:{
    content:[{id:CID,status:'published',content_type:'image',storage_bucket:'tv-content',storage_path:'cms-slideshow/unique.jpg',source_type:'finance',metadata:{website_bridge:{schema:1,decision:'approved',pilot_code:PILOT_MEDIA_DEVICE_CODE}}}],
    playlist_items:[{id:PID,content_id:CID,active:true,device_scope:'selected'}],
    playlist_item_devices:[{playlist_item_id:PID,device_id:DID}]
  }},
  publishedContent:{id:CID,storage_bucket:'tv-content',storage_path:'cms-slideshow/unique.jpg',storage_url:null},
  requestedContentId:CID
});
const dedicated = () => {
  const a=make();
  const snapshot=a.desiredRevision.snapshot;
  snapshot.target_device_code=PILOT_MEDIA_DEVICE_CODE;
  snapshot.target_device_id=DID;
  snapshot.content[0]={...snapshot.content[0],source_type:'dedicated_screen',source_id:'ADHAN_PAUSE',
    metadata:{role:'dedicated_screen',state_code:'ADHAN_PAUSE'}};
  snapshot.playlist_items=[];
  snapshot.playlist_item_devices=[];
  snapshot.state_assets=[{content_id:CID,state_code:'ADHAN_PAUSE',enabled:true}];
  Object.assign(a.publishedContent,{status:'published',content_type:'image',
    source_type:'dedicated_screen',source_id:'ADHAN_PAUSE'});
  return a;
};
const tests=[];
function test(name,fn){tests.push([name,fn]);}
test('pilot with exact desired revision and exclusive relation allowed',()=>assert.equal(maySignPilotMedia(make()),true));
test('TV MASJID denied',()=>{const a=make();a.authenticatedDeviceCode='MJHK-634C6740AFF203D0';assert.equal(maySignPilotMedia(a),false)});
test('other authenticated device identity denied',()=>{const a=make();a.authenticatedBootstrap.device_id=OTHER;assert.equal(maySignPilotMedia(a),false)});
test('unknown desired revision denied',()=>{const a=make();a.authenticatedBootstrap.desired_revision_id=OTHER;assert.equal(maySignPilotMedia(a),false)});
test('global mode denied',()=>{const a=make();a.desiredRevision.change_summary.mode='global';assert.equal(maySignPilotMedia(a),false)});
test('not pilot-only revision denied',()=>{const a=make();a.desiredRevision.change_summary.is_global_publication=true;assert.equal(maySignPilotMedia(a),false)});
test('unpublished draft denied',()=>{const a=make();a.desiredRevision.snapshot.content[0].status='draft';assert.equal(maySignPilotMedia(a),false)});
test('unapproved bridge denied',()=>{const a=make();a.desiredRevision.snapshot.content[0].metadata.website_bridge.decision='staged';assert.equal(maySignPilotMedia(a),false)});
test('global scope denied',()=>{const a=make();a.desiredRevision.snapshot.playlist_items[0].device_scope='all';assert.equal(maySignPilotMedia(a),false)});
test('inactive playlist denied',()=>{const a=make();a.desiredRevision.snapshot.playlist_items[0].active=false;assert.equal(maySignPilotMedia(a),false)});
test('no pilot relation denied',()=>{const a=make();a.desiredRevision.snapshot.playlist_item_devices=[];assert.equal(maySignPilotMedia(a),false)});
test('multi-device relation denied',()=>{const a=make();a.desiredRevision.snapshot.playlist_item_devices.push({playlist_item_id:PID,device_id:OTHER});assert.equal(maySignPilotMedia(a),false)});
test('different media path denied',()=>{const a=make();a.publishedContent.storage_path='cms-slideshow/other.jpg';assert.equal(maySignPilotMedia(a),false)});
test('foreign storage bucket denied',()=>{const a=make();a.publishedContent.storage_bucket='poster-kajian';assert.equal(maySignPilotMedia(a),false)});
test('external public url denied',()=>{const a=make();a.publishedContent.storage_url='https://example.com/x.jpg';assert.equal(maySignPilotMedia(a),false)});
test('unexpected duplicate content denied',()=>{const a=make();a.desiredRevision.snapshot.content.push(a.desiredRevision.snapshot.content[0]);assert.equal(maySignPilotMedia(a),false)});
test('unexpected duplicate playlist denied',()=>{const a=make();a.desiredRevision.snapshot.playlist_items.push(a.desiredRevision.snapshot.playlist_items[0]);assert.equal(maySignPilotMedia(a),false)});
test('dedicated screen allowed without any playlist when explicitly enabled in assigned pilot snapshot',()=>assert.equal(maySignPilotMedia(dedicated()),true));
for (const [label,mutate] of [
 ['disabled asset',a=>a.desiredRevision.snapshot.state_assets[0].enabled=false],
 ['unreferenced asset',a=>a.desiredRevision.snapshot.state_assets=[]],
 ['wrong state',a=>a.desiredRevision.snapshot.state_assets[0].state_code='SALAT'],
 ['wrong source type',a=>a.publishedContent.source_type='agenda'],
 ['wrong live state',a=>a.publishedContent.source_id='SALAT'],
 ['draft live content',a=>a.publishedContent.status='draft'],
 ['nonimage live content',a=>a.publishedContent.content_type='video'],
 ['mismatched revision target',a=>a.desiredRevision.snapshot.target_device_id=OTHER],
 ['other device',a=>a.authenticatedBootstrap.device_id=OTHER],
 ['other revision',a=>a.authenticatedBootstrap.desired_revision_id=OTHER],
 ['global revision',a=>a.desiredRevision.change_summary.is_global_publication=true],
 ['duplicate state',a=>a.desiredRevision.snapshot.state_assets.push({...a.desiredRevision.snapshot.state_assets[0]})],
]) test('dedicated screen denies '+label,()=>{const a=dedicated();mutate(a);assert.equal(maySignPilotMedia(a),false)});
const env={SUPABASE_URL:'https://unit-test.supabase.co', SUPABASE_SERVICE_ROLE_KEY:'sb_secret_'+ 'x'.repeat(40)};
let signCount=0, lookupCount=0;
let scene=make();
const realFetch=globalThis.fetch;
globalThis.fetch=async(url,opt={})=>{
 const u=new URL(url);
 if(u.pathname.endsWith('/rpc/tv_device_bootstrap'))return Response.json(scene.authenticatedBootstrap);
 if(u.pathname.endsWith('/rest/v1/tv_content')) {lookupCount++;return Response.json([scene.publishedContent]);}
 if(u.pathname.endsWith('/rest/v1/tv_config_revisions'))return Response.json([scene.desiredRevision]);
 if(u.pathname.includes('/storage/v1/object/sign/')) {signCount++;return Response.json({signedURL:'/storage/v1/object/sign/tv-content/cms-slideshow/unique.jpg?token=unit'});}
 throw new Error(`unexpected fetch ${url}`);
};
async function request(code=PILOT_MEDIA_DEVICE_CODE) {const req=new Request(`https://gateway.example/v1/device/media/${CID}`,{headers:{'x-mjhk-device-code':code,'authorization':'Bearer '+ 'a'.repeat(50)}});return worker.fetch(req,env)}
test('Worker authorizes pilot media and signs once',async()=>{scene=make();signCount=0;const r=await request();assert.equal(r.status,200);const j=await r.json();assert.equal(j.expires_in,600);assert.equal(j.source,'signed_storage');assert.equal(signCount,1)});
test('Worker denies TV MASJID even with bootstrap session',async()=>{scene=make();signCount=0;const r=await request('MJHK-634C6740AFF203D0');assert.equal(r.status,403);assert.equal(signCount,0)});
test('Worker denies inactive playlist before signing',async()=>{scene=make();scene.desiredRevision.snapshot.playlist_items[0].active=false;signCount=0;const r=await request();assert.equal(r.status,403);assert.equal(signCount,0)});
test('Worker denies multi-device relation before signing',async()=>{scene=make();scene.desiredRevision.snapshot.playlist_item_devices.push({playlist_item_id:PID,device_id:OTHER});signCount=0;const r=await request();assert.equal(r.status,403);assert.equal(signCount,0)});
test('Worker keeps draft unpublished media unavailable',async()=>{scene=make();signCount=0;const save=globalThis.fetch;globalThis.fetch=async(url,opts)=>{if(new URL(url).pathname.endsWith('/rest/v1/tv_content'))return Response.json([]);return save(url,opts)};try{const r=await request();assert.equal(r.status,404);assert.equal(signCount,0)}finally{globalThis.fetch=save}});
test('Worker requires device token',async()=>{scene=make();const req=new Request(`https://gateway.example/v1/device/media/${CID}`,{headers:{'x-mjhk-device-code':PILOT_MEDIA_DEVICE_CODE}});const r=await worker.fetch(req,env);assert.equal(r.status,401)});
test('Worker signs dedicated screen from exact pilot snapshot',async()=>{scene=dedicated();signCount=0;const r=await request();assert.equal(r.status,200);assert.equal(signCount,1)});
test('Worker denies a dedicated screen missing from state_assets',async()=>{scene=dedicated();scene.desiredRevision.snapshot.state_assets=[];signCount=0;const r=await request();assert.equal(r.status,403);assert.equal(signCount,0)});
let pass=0,fail=0;
try {for(const [name,fn] of tests){try {await fn();pass++;console.log(`[PASS] ${name}`)}catch(e){fail++;console.error(`[FAIL] ${name}: ${e.stack}`)}}}finally{globalThis.fetch=realFetch}
console.log(`SUMMARY TEST PASS=${pass} FAIL=${fail} RESULT=${fail?'REVIEW':'CLEAN'}`);
if(fail)process.exitCode=1;
