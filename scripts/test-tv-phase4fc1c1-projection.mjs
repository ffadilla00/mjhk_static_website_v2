import assert from 'node:assert/strict';
import { projectPilotPlaylist, eligibleForDevice, jakartaDateEndExclusive } from './tv-phase4fc1c1-projection-core.mjs';

const D1='11111111-1111-4111-8111-111111111111';
const D2='22222222-2222-4222-8222-222222222222';
const PI1='33333333-3333-4333-8333-333333333333';
const PI2='44444444-4444-4444-8444-444444444444';
const C1='55555555-5555-4555-8555-555555555555';
const C2='66666666-6666-4666-8666-666666666666';
const CODE='MJHK-6A1CCCFD7F842D6F';
const content = (id,page) => ({id,status:'published',content_type:'image',source_type:'finance',source_id:`81:p${page}`,
  title:`Laporan Halaman ${page}`,storage_bucket:'tv-content',storage_path:`cms-slideshow/example/p${page}.jpg`,
  metadata:{fullscreen:true,alt_text:`Halaman ${page}`,website_bridge:{schema:1,decision:'approved',pilot_code:CODE}}});
const playlist=(id,cid,n,s) => ({id,content_id:cid,sort_order:n,duration_seconds:s,priority:40,active:true,device_scope:'selected',starts_at:null,ends_at:null});
const base=()=>({playlist_items:[playlist(PI2,C2,602,15),playlist(PI1,C1,600,20)],
  playlist_item_devices:[{playlist_item_id:PI1,device_id:D1},{playlist_item_id:PI2,device_id:D1}],
  content:[content(C1,1),content(C2,2)]});
const cfg=()=>({verifiedDeviceId:D1,verifiedDeviceCode:CODE,latestFinanceId:'81',now:new Date('2026-12-14T08:00:00Z'),
  resolveMedia:c=>`https://gateway.example.org/media/${c.id}?sig=test`});
let count=0;
function ok(name,fn){fn();count++;console.log('[PASS]',name)}
function rejects(fn,code){assert.throws(fn,err=>err.code===code)}
ok('two approved pages in numeric order',()=>assert.deepEqual(projectPilotPlaylist(base(),cfg()).map(x=>x.title),['Laporan Halaman 1','Laporan Halaman 2']));
ok('preserves duration 20/15',()=>assert.deepEqual(projectPilotPlaylist(base(),cfg()).map(x=>x.duration_seconds),[20,15]));
ok('denies missing verified identity',()=>rejects(()=>projectPilotPlaylist(base(),{...cfg(),verifiedDeviceId:null}),'verified_pilot_identity_required'));
ok('denies TV MASJID token identity',()=>rejects(()=>projectPilotPlaylist(base(),{...cfg(),verifiedDeviceCode:'MJHK-634C6740AFF203D0'}),'verified_pilot_identity_required'));
ok('selected denies unrelated device',()=>assert.equal(eligibleForDevice(playlist(PI1,C1,600,20),[D1],D2,{pilotOnly:false}),false));
ok('selected fails without relations',()=>rejects(()=>eligibleForDevice(playlist(PI1,C1,600,20),[],D1),'selected_without_device_relations'));
ok('rejects multi-device scope in pilot mode',()=>rejects(()=>eligibleForDevice(playlist(PI1,C1,600,20),[D1,D2],D1),'not_exclusive_pilot_scope'));
ok('rejects all-scope while in pilot mode',()=>assert.equal(eligibleForDevice({...playlist(PI1,C1,600,20),device_scope:'all'},[],D1),false));
ok('unknown device scope fails closed',()=>rejects(()=>eligibleForDevice({...playlist(PI1,C1,600,20),device_scope:'unknown'},[D1],D1),'device_scope_unrecognized'));
ok('inactive items excluded',()=>{const x=base();x.playlist_items[0].active=false;assert.equal(projectPilotPlaylist(x,cfg()).length,1)});
ok('draft content rejected when active',()=>{const x=base();x.content[0].status='draft';rejects(()=>projectPilotPlaylist(x,cfg()),'active_content_not_published')});
ok('bridge not approved rejected',()=>{const x=base();x.content[0].metadata.website_bridge.decision='staged';rejects(()=>projectPilotPlaylist(x,cfg()),'bridge_not_approved_or_wrong_pilot')});
ok('finance latest must be verified',()=>rejects(()=>projectPilotPlaylist(base(),{...cfg(),latestFinanceId:null}),'finance_latest_not_verified'));
ok('old finance denied',()=>rejects(()=>projectPilotPlaylist(base(),{...cfg(),latestFinanceId:'80'}),'finance_latest_not_verified'));
ok('private resolver required',()=>rejects(()=>projectPilotPlaylist(base(),{...cfg(),resolveMedia:null}),'private_media_resolver_required'));
ok('rejects http media',()=>rejects(()=>projectPilotPlaylist(base(),{...cfg(),resolveMedia:()=> 'http://example.com/x.jpg'}),'private_media_url_unsafe'));
ok('rejects website fallback',()=>rejects(()=>projectPilotPlaylist(base(),{...cfg(),resolveMedia:()=>null}),'private_media_url_unresolved'));
ok('agenda expires at Jakarta next midnight',()=>assert.equal(jakartaDateEndExclusive('2026-12-14'),'2026-12-14T17:00:00.000Z'));
ok('agenda expired even if always show',()=>{const x=base();x.content[0].source_type='agenda';x.content[0].metadata.website_bridge.source_date='2026-12-13';x.playlist_items[0].always_show=true;x.playlist_items[0].content_id=C1;x.playlist_items[1].active=false;assert.equal(projectPilotPlaylist(x,cfg()).length,0)});
ok('adapter-compatible output shape',()=>{const x=projectPilotPlaylist(base(),cfg())[0];for(const k of ['id','type','title','duration_seconds','fullscreen','always_show','starts_at','ends_at','payload'])assert.ok(Object.hasOwn(x,k));assert.equal(x.type,'image')});
console.log(`SUMMARY PASS=${count} FAIL=0 RESULT=CLEAN`);
