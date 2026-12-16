import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const root=process.cwd();
const load=name=>import(pathToFileURL(path.join(root,'tv-player/assets/js',name)).href);
const {checkPilotPlaylistSnapshot,PILOT_CODE}=await load('pilot-playlist-scope.mjs');
const {PrivateMediaResolver,assertSignedPrivateUrl}=await load('private-media-resolver.mjs');
const {adaptPresentationConfig}=await load('presentation-adapter.js');
const {isScheduleActive}=await load('presentation-scheduler.js');
const pId='f6cf4616-8e65-4edb-8bc4-c01e0b01ff27',
  cId='2f91bb95-7002-448d-9ea4-2d96c3e0256b',
  iId='f474513-4bb4-4f4e-85af-0aceefaefaaa'.padStart(36,'0');
// Valid format for item UUID; exact bytes are irrelevant for policy.
const itemId='0f474513-4bb4-4f4e-85af-0aceefaefaaa';
const revisionId='1289b98a-7322-4ad7-a36c-51d7c65d731e';
function fixture(){return {
 pilot_playlist_contract:'4F-C1C3',target_device_code:PILOT_CODE,target_device_id:pId,
 playlist_items:[{id:itemId,type:'image',title:'Laporan Keuangan',duration_seconds:20,
  fullscreen:true,always_show:false,starts_at:null,ends_at:null,
  payload:{media_content_id:cId,alt_text:'Laporan'},content_id:cId,active:true,device_scope:'selected'}],
 playlist_item_devices:[{playlist_item_id:itemId,device_id:pId}],
 content:[{id:cId,status:'published',source_type:'finance',storage_bucket:'tv-content',
   metadata:{website_bridge:{decision:'approved',pilot_code:PILOT_CODE}}}],running_text:[]};}
let pass=0;
const test=async (name,fn)=>{try{await fn();pass++;console.log(`[PASS] ${name}`);}catch(e){console.error(`[FAIL] ${name}: ${e.message}`);process.exitCode=1;}};
await test('valid pilot scope accepted',()=>assert.equal(checkPilotPlaylistSnapshot(fixture(),PILOT_CODE),true));
await test('TV MASJID rejected',()=>assert.throws(()=>checkPilotPlaylistSnapshot(fixture(),'MJHK-634C6740AFF203D0')));
await test('missing device identity rejected',()=>assert.throws(()=>checkPilotPlaylistSnapshot(fixture(),null)));
await test('missing device relation rejected',()=>{const s=fixture();s.playlist_item_devices=[];assert.throws(()=>checkPilotPlaylistSnapshot(s,PILOT_CODE));});
await test('multi-device relation rejected',()=>{const s=fixture();s.playlist_item_devices.push({playlist_item_id:itemId,device_id:cId});assert.throws(()=>checkPilotPlaylistSnapshot(s,PILOT_CODE));});
await test('scope all rejected',()=>{const s=fixture();s.playlist_items[0].device_scope='all';assert.throws(()=>checkPilotPlaylistSnapshot(s,PILOT_CODE));});
await test('unapproved source rejected',()=>{const s=fixture();s.content[0].metadata.website_bridge.decision='staged';assert.throws(()=>checkPilotPlaylistSnapshot(s,PILOT_CODE));});
await test('draft content rejected',()=>{const s=fixture();s.content[0].status='draft';assert.throws(()=>checkPilotPlaylistSnapshot(s,PILOT_CODE));});
await test('injected raw public fallback rejected',()=>{const s=fixture();s.playlist_items[0].payload.image_url='https://example.com/fake.jpg';assert.throws(()=>checkPilotPlaylistSnapshot(s,PILOT_CODE));});
await test('raw bridge descriptor without contract denied',()=>{const s=fixture();delete s.pilot_playlist_contract;assert.throws(()=>checkPilotPlaylistSnapshot(s,PILOT_CODE));});
await test('typed adapter accepts projected private item',()=>{
 globalThis.window={localStorage:{getItem:()=>JSON.stringify({deviceCode:PILOT_CODE,deviceToken:'test'}),removeItem:()=>{}}};
 const cfg=adaptPresentationConfig({revision_id:revisionId,revision_number:11,config:fixture()});
 assert.equal(cfg.playlist_items[0].payload.media_content_id,cId);
 assert.equal(cfg.playlist_items[0].payload.image_url,undefined);
 delete globalThis.window;
});
await test('scheduler excludes expired always_show',()=>assert.equal(isScheduleActive({always_show:true,starts_at:null,ends_at:'2025-01-01T00:00:00Z'},new Date('2026-01-01')),false));
await test('scheduler keeps active schedule',()=>assert.equal(isScheduleActive({always_show:false,starts_at:null,ends_at:null}),true));
await test('signed URL rejects foreign host',()=>assert.throws(()=>assertSignedPrivateUrl('https://evil.example/storage/v1/object/sign/tv-content/a.jpg?token=t')));
await test('signed URL rejects public bucket',()=>assert.throws(()=>assertSignedPrivateUrl('https://demo.supabase.co/storage/v1/object/public/tv-content/a.jpg?token=t')));
await test('signed URL accepts Supabase private sign',()=>assert.equal(assertSignedPrivateUrl('https://demo.supabase.co/storage/v1/object/sign/tv-content/a.jpg?token=abc').startsWith('https:'),true));
await test('resolver obtains signed url with device auth',async()=>{
 let calls=0,clock=0;const gateway={request:async(path,opts)=>{calls++;assert.equal(path,`/v1/device/media/${cId}`);assert.equal(opts.auth,true);return {data:{content_id:cId,source:'signed_storage',expires_in:600,url:'https://demo.supabase.co/storage/v1/object/sign/tv-content/img.jpg?token=abc'}};}};
 const resolver=new PrivateMediaResolver({gatewayClient:gateway,sessionStore:{load:()=>({deviceCode:PILOT_CODE,deviceToken:'token'})},now:()=>clock});
 await resolver.resolve(cId,revisionId);await resolver.resolve(cId,revisionId);
 assert.equal(calls,1);clock=520000;await resolver.resolve(cId,revisionId);assert.equal(calls,2);
 resolver.clear();await resolver.resolve(cId,revisionId);assert.equal(calls,3);
});
await test('resolver refuses wrong device before Gateway',async()=>{
 const resolver=new PrivateMediaResolver({gatewayClient:{request:()=>{throw Error('should not be called');}},sessionStore:{load:()=>({deviceCode:'TV MASJID',deviceToken:'x'})}});
 await assert.rejects(()=>resolver.resolve(cId,revisionId));
});
await test('resolver rejects unsigned response',async()=>{
 const resolver=new PrivateMediaResolver({gatewayClient:{request:async()=>({data:{content_id:cId,source:'signed_storage',expires_in:600,url:'https://evil.com/a.jpg'}})},sessionStore:{load:()=>({deviceCode:PILOT_CODE,deviceToken:'x'})}});
 await assert.rejects(()=>resolver.resolve(cId,revisionId));
});
console.log(`SUMMARY TEST PASS=${pass} FAIL=${process.exitCode?1:0} RESULT=${process.exitCode?'REVIEW':'CLEAN'}`);
