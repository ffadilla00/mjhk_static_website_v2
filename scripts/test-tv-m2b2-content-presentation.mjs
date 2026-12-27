import assert from 'node:assert/strict';
import fs from 'node:fs';
import {maySignPilotMedia,PILOT_MEDIA_DEVICE_CODE as pilot} from '../worker-tv-mjhk/src/pilot-media-entitlement.mjs';
import {checkPilotPlaylistSnapshot} from '../tv-player/assets/js/pilot-playlist-scope.mjs';
import {adaptPresentationConfig} from '../tv-player/assets/js/presentation-adapter.js';
import {PresentationBinder} from '../tv-player/assets/js/presentation-binding.js';
import {runningTextLine,activePlaylistItems} from '../tv-player/assets/js/presentation-scheduler.js';
import {calculatePrayerRows} from '../tv-player/assets/js/prayer-calculation.js';
import {derivePilotReleaseState} from '../admin/tv-pilot-release-state.mjs';
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const device=uuid(1),rev=uuid(2),cid=uuid(3),item=uuid(4),home=uuid(5),owner=uuid(6),other=uuid(7);
const master={schema:1,decision:'approved',pilot_code:pilot};
const ticker=(id,text,weekdays,priority=10,sort_order=1)=>({id,text,enabled:true,weekdays,priority,sort_order,state_scope:['NORMAL'],device_scope:'all',starts_at:null,ends_at:null});
function fixture(type='image_text') {
  const m={id:cid,title:'Informasi',status:'published',content_type:type,source_type:'manual',
    storage_bucket:type==='text'?null:'tv-content',storage_path:type==='text'?null:`cms-slideshow/${owner}/media.jpg`,
    storage_url:null,metadata:{pilot_library:{...master},heading:'Judul',body:'Isi'}};
  const payload=type==='text'?{heading:'Judul',body:'Isi'}:type==='image'?{media_content_id:cid,alt_text:'Foto'}:{media_content_id:cid,heading:'Judul',body:'Isi'};
  const h={id:home,title:'Home',status:'published',content_type:'image',source_type:'dedicated_screen',source_id:'home:'+home,
    storage_bucket:'tv-content',storage_path:`cms-slideshow/${owner}/home/${home}.jpg`,storage_url:null,metadata:{role:'home_screen',pilot_code:pilot}};
  return {pilot_playlist_contract:'4F-C1C3',mixed_playlist_contract:'M2-B2',target_device_code:pilot,target_device_id:device,
    playlist_items:[{id:item,content_id:cid,type,title:'Informasi',payload,active:true,device_scope:'selected',always_show:false,fullscreen:true,duration_seconds:15,starts_at:null,ends_at:null}],
    playlist_item_devices:[{playlist_item_id:item,device_id:device}],content:[m,h],state_assets:[],
    display_profiles:[{id:uuid(8),is_default:true,home_content_id:home,home_duration_seconds:10,running_text_speed_px_per_second:40}],
    system_settings:{timezone:'Asia/Jakarta'},running_text:[ticker('friday','Jumat',[5],90),ticker('daily','Harian',[0,1,2,3,4,5,6],10,2),ticker('first','Pertama',[0,1,2,3,4,5,6],10,1)]};
}
const envelope=s=>({revision_id:rev,revision_number:14,config:s});
const auth=(s,id=cid)=>({authenticatedDeviceCode:pilot,authenticatedBootstrap:{device_id:device,desired_revision_id:rev},desiredRevision:{id:rev,status:'draft',change_summary:{mode:'pilot',device_code:pilot,is_global_publication:false},snapshot:s},publishedContent:structuredClone(s.content.find(c=>c.id===id)),requestedContentId:id});
globalThis.window={localStorage:{getItem:()=>JSON.stringify({deviceCode:pilot,deviceToken:'fixture-token'}),removeItem(){}}};
let count=0;
async function test(label,fn){await fn();count++;console.log('[PASS] '+label);}
for(const type of ['image','image_text','text']) await test('manual '+type+' maps to immutable typed playlist',()=>{
  const s=fixture(type);assert.equal(checkPilotPlaylistSnapshot(s,pilot),true);
  const cfg=adaptPresentationConfig(envelope(s));assert.equal(cfg.playlist_items[0].type,type);assert.equal(cfg.playlist_items[0].content_id,cid);
  assert.equal(Object.isFrozen(cfg.playlist_items[0]),true);assert.equal(maySignPilotMedia(auth(s)),type!=='text');
});
for(const [label,mutate] of [
  ['missing mixed marker',s=>delete s.mixed_playlist_contract],
  ['other device relation',s=>s.playlist_item_devices[0].device_id=other],
  ['multiple relations',s=>s.playlist_item_devices.push({playlist_item_id:item,device_id:other})],
  ['unapproved content',s=>s.content[0].metadata.pilot_library.decision='staged'],
  ['draft',s=>s.content[0].status='draft'],
  ['public fallback',s=>s.playlist_items[0].payload.image_url='https://example.com/public.jpg'],
  ['wrong media ID',s=>s.playlist_items[0].payload.media_content_id=home],
  ['duplicate item',s=>s.playlist_items.push(structuredClone(s.playlist_items[0]))],
  ['home path used as manual',s=>s.content[0].storage_path=s.content[1].storage_path],
]) await test('manual denies '+label,()=>{const s=fixture();mutate(s);assert.throws(()=>checkPilotPlaylistSnapshot(s,pilot));assert.equal(maySignPilotMedia(auth(s)),false);});
await test('manual denies wrong live approval, wrong live media path, other device and wrong revision',()=>{
  for(const mutate of [a=>a.publishedContent.metadata.pilot_library.decision='staged',a=>a.publishedContent.storage_path+='x',a=>a.authenticatedDeviceCode='MJHK-634C6740AFF203D0',a=>a.authenticatedBootstrap.desired_revision_id=other]){
    const a=auth(fixture());mutate(a);assert.equal(maySignPilotMedia(a),false);
  }
});
await test('Home only signs default-profile linked private image in exact pilot revision',()=>{
  const s=fixture();assert.equal(maySignPilotMedia(auth(s,home)),true);assert.equal(adaptPresentationConfig(envelope(s)).home_content_id,home);
  for(const mutate of [s=>s.display_profiles[0].home_content_id=null,s=>s.display_profiles.push({...s.display_profiles[0]}),s=>s.state_assets.push({content_id:home}),s=>s.content[1].metadata.pilot_code='TV MASJID',s=>delete s.mixed_playlist_contract]){
    const t=fixture();mutate(t);assert.equal(maySignPilotMedia(auth(t,home)),false);
  }
});
await test('ticker uses Jakarta weekday, priority and sort order, no Friday text on Sunday',()=>{
  const c=adaptPresentationConfig(envelope(fixture()));
  assert.equal(runningTextLine(c,'NORMAL',new Date('2026-12-20T07:00:00Z')),'Pertama • Harian');
  assert.equal(runningTextLine(c,'NORMAL',new Date('2026-12-17T17:01:00Z')),'Jumat • Pertama • Harian');
  assert.equal(runningTextLine(c,'NORMAL',new Date('2026-12-18T17:01:00Z')),'Pertama • Harian');
  assert.equal(runningTextLine(c,'SALAT',new Date('2026-12-18T07:00:00Z')),'');
});
await test('selected running text requires exact pilot relation and respects date window',()=>{
  const s=fixture();s.running_text.push({...ticker('private','Pilot',[0]),device_scope:'selected'});
  s.running_text_devices=[{running_text_id:'private',device_id:other}];
  assert.ok(!adaptPresentationConfig(envelope(s)).running_text.some(i=>i.id==='private'));
  s.running_text_devices[0].device_id=device;
  s.running_text[3].starts_at='2026-12-20T08:00:00Z';
  const c=adaptPresentationConfig(envelope(s));assert.ok(c.running_text.some(i=>i.id==='private'));
  assert.ok(!runningTextLine(c,'NORMAL',new Date('2026-12-20T07:00:00Z')).includes('Pilot'));
  assert.ok(runningTextLine(c,'NORMAL',new Date('2026-12-20T09:00:00Z')).includes('Pilot'));
});
class Node {
  constructor(){this.dataset={};this.style={};this.children=[];this.events={};this.hidden=false;this.textContent='';this.scrollWidth=2000;this.isConnected=true;this.classList={add(){}};}
  replaceChildren(...nodes){this.children=nodes;}
  append(...nodes){this.children.push(...nodes);}
  addEventListener(name,fn){this.events[name]=fn;}
  setAttribute(){} removeAttribute(){} closest(){return null;}
}
globalThis.document={createElement:()=>new Node()};
await test('Home -> fullscreen slide with ticker -> Home -> locked state, 40px/s; no text slide signing',async()=>{
  const root=new Node(),stage=new Node(),rt=new Node();const calls=[];
  const config=adaptPresentationConfig(envelope(fixture('text')));
  const binder=new PresentationBinder({root,stage,runningText:rt,nowProvider:()=>new Date('2026-12-20T07:00:00Z'),mediaResolver:{clear(){},async resolve(id){calls.push(id);return 'https://demo.supabase.co/storage/v1/object/sign/tv-content/home.jpg?token=fixture';}}});
  binder.setConfig(config);await Promise.resolve();stage.children[0].events.load();
  assert.equal(root.dataset.presentationHomeActive,'true');assert.deepEqual(calls,[home]);
  assert.equal(rt.textContent,'Pertama • Harian');assert.equal(rt.style.animationDuration,'50s');
  binder.next();assert.equal(root.dataset.presentationFullscreen,'true');assert.equal(root.dataset.presentationRunningText,'active');assert.equal(rt.hidden,false);
  assert.equal(binder.meta().content_id,cid);assert.deepEqual(calls,[home]);
  binder.next();await Promise.resolve();assert.equal(binder.meta().home,true);
  binder.setPresentationState('SALAT');assert.equal(root.dataset.presentationHomeActive,'false');assert.equal(rt.hidden,true);
  assert.equal(binder.meta().content_id,null);binder.stop();
});
await test('Ramadan adds Imsak without changing Syuruq; offsets come from published top-level CMS',()=>{
  const settings={latitude:-6.21959,longitude:106.6013784,timezone:'Asia/Jakarta',ramadan_mode:'off',imsak_offset_minutes:17,syuruq_adjustment_minutes:4,prayer_calculation_config:{imsak_offset_minutes:1,syuruq_adjustment_minutes:1}};
  const now=new Date('2026-12-20T00:00:00Z');
  const regular=calculatePrayerRows({system_settings:settings},now);
  const ramadan=calculatePrayerRows({system_settings:settings},now,true);
  assert.equal(regular.length,6);assert.equal(ramadan.length,7);assert.deepEqual(ramadan.slice(1),regular);
  assert.equal(ramadan[0][0],'Imsak');assert.equal(ramadan[2][0],'Syuruq');
  const min=v=>60*Number(v.slice(0,2))+Number(v.slice(3));
  assert.equal(min(ramadan[1][1])-min(ramadan[0][1]),17);
  const base=calculatePrayerRows({system_settings:{...settings,syuruq_adjustment_minutes:0}},now);
  assert.equal(min(regular[1][1])-min(base[1][1]),4);
});
await test('finance gate supports mixed snapshot but requires exact matched ACK and safe pointers',()=>{
  const gate={phase:'M2-B2',active_pages:2,finance_snapshot_count:2,published_synced:true,pilot_desired_revision_id:rev,pilot_applied_revision_id:rev,global_active_revision_id:null,tv_masjid_desired_revision_id:null,tv_masjid_applied_revision_id:null};
  assert.equal(derivePilotReleaseState(gate,{}).code,'PUBLISHED_SYNCED');
  assert.equal(derivePilotReleaseState({...gate,pilot_applied_revision_id:other},{}).code,'BLOCKED');
  assert.equal(derivePilotReleaseState({...gate,tv_masjid_desired_revision_id:other},{}).code,'BLOCKED');
  assert.equal(derivePilotReleaseState({...gate,active_pages:0,finance_snapshot_count:0,published_synced:false,ready:true},{}).code,'READY');
});
await test('expired content excluded by scheduler and full-slide ticker CSS reserves space',()=>{
  const s=fixture();s.playlist_items[0].ends_at='2026-12-19T17:00:00Z';
  assert.equal(activePlaylistItems(adaptPresentationConfig(envelope(s)),new Date('2026-12-20T07:00:00Z')).length,0);
  const css=fs.readFileSync('tv-player/assets/css/presentation-player-bridge.css','utf8');
  assert.match(css,/fullscreen="true"\] #tvBody \{ height: 1000px/);
  assert.doesNotMatch(css,/fullscreen="true"\] #runningTextBar/);
});
await test('install has audit drift locks, transactional safe DDL and no install-time publication (static)',()=>{
  const sql=fs.readFileSync('supabase/tv/m2b2/01_install_mixed_pilot_and_home.sql','utf8');
  assert.match(sql,/BEGIN;[\s\S]*M2B2_AUDIT_DRIFT[\s\S]*ALTER TABLE[\s\S]*COMMIT;/);
  assert.equal((sql.match(/\$function\$;/g)||[]).length,2);
  assert.match(sql,/M2B2_HOME_CONTENT_INVALID/);
  assert.match(sql,/M2B1_PROJECTED_PLAYLIST_GUARD/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public.tv_m2b2_require_pilot/);
  assert.doesNotMatch(sql,/UPDATE public\.tv_publication_state/i);
  assert.doesNotMatch(sql,/DELETE FROM public\.tv_content/i);
});
console.log(`SUMMARY M2-B2 PASS=${count} FAIL=0 RESULT=CLEAN`);
