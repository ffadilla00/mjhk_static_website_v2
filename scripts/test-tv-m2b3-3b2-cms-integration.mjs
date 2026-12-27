import assert from 'node:assert/strict';
import fs from 'node:fs';
import {candidatePages,isCurrentApproval,createWebsiteApproval} from '../admin/tv-website-bridge-approval.mjs';
import {selectLatestWeeklyFinance} from '../admin/tv-website-candidates-core.mjs';
import {maySignPilotMedia,PILOT_MEDIA_DEVICE_CODE as code} from '../worker-tv-mjhk/src/pilot-media-entitlement.mjs';
const host='https://test.supabase.co', url=(b,n)=>host+'/storage/v1/object/public/'+b+'/'+n+'.jpg';
const agenda={kind:'kajian',id:'12',date:'2026-12-26',updatedAt:'2026-12-21T07:03:02.123456+00:00',url:url('poster-kajian','agenda')};
const finance={kind:'keuangan',id:'14',through:'2026-12-17',updatedAt:'2026-12-18T01:00:00Z',pages:[url('laporan-keuangan','p1'),url('laporan-keuangan','p2')]};
const cid='11111111-1111-4111-8111-111111111111', did='22222222-2222-4222-8222-222222222222', rid='33333333-3333-4333-8333-333333333333';
const row={id:cid,status:'published',storage_bucket:'tv-content',storage_path:'example.jpg',metadata:{website_bridge:{
  schema:1,pilot_code:code,decision:'approved',source_date:agenda.date,source_url:agenda.url,source_updated_at:agenda.updatedAt}}};
const item={active:true,device_scope:'selected'};
let count=0;
async function test(name,run){await run();console.log('[PASS] '+name);count++;}
await test('unchanged agenda is recognized, date-only edit with same ID and URL requires reapproval',()=>{
  assert.equal(isCurrentApproval(row,item,agenda),true);
  assert.equal(isCurrentApproval(row,item,{...agenda,date:'2027-01-02'}),false);
});
await test('updated_at only or poster edit requires reapproval, even if already marked published',()=>{
  assert.equal(isCurrentApproval(row,item,{...agenda,updatedAt:'2026-12-21T07:03:02.123457+00:00'}),false);
  assert.equal(isCurrentApproval(row,item,{...agenda,url:url('poster-kajian','new')}),false);
  assert.equal(isCurrentApproval(row,item,{...agenda,updatedAt:'2026-12-21T07:03:02.123456Z'}),true);
  assert.equal(isCurrentApproval(row,{...item,active:false},agenda),false);
});
await test('missing first or second finance page does not masquerade as complete pair',()=>{
  const base={id:14,periode_awal:'2026-12-11',periode_akhir:'2026-12-17',tanggal_publish:'2026-12-17',status:'publish',image_url:null,image_url_page_2:finance.pages[1]};
  const c=selectLatestWeeklyFinance([base],'2026-12-21');
  assert.deepEqual(candidatePages(c).map(p=>p.url),[null,finance.pages[1]]);
  assert.equal(candidatePages({...finance,pages:[finance.pages[0]]})[1].url,null);
});
function harness(failSecond=false,rpcError=false){
  const calls=[],uploads=[];
  globalThis.fetch=async(u)=>{
    calls.push(['fetch',u]);
    if(failSecond&&calls.filter(x=>x[0]==='fetch').length===2)return new Response('',{status:404});
    return new Response(new Uint8Array([255,216,255,3,4,5,6,7]),{status:200});
  };
  const db={supabaseUrl:host,auth:{getSession:async()=>({data:{session:{user:{id:did}}}})},
    storage:{from:b=>({upload:async(path,blob,opts)=>{uploads.push({b,path,opts});return {error:null};},
      remove:async()=>{throw Error('no cleanup of uncertain assets');}})},
    rpc:async(name,args)=>{calls.push(['rpc',name,args]);return rpcError?{error:Error('stale')}:
      {data:{saved:true,target_device_code:code,content_ids:args.p_pages.map(()=>cid),queue:{generation:11,handled_generation:10}}};}};
  return {calls,uploads,ui:createWebsiteApproval({db,onChanged:()=>{},announce:()=>{}})};
}
const fields=(d,o)=>({duration:{value:d},order:{value:o}});
await test('two finance uploads, one RPC, one complete payload, one enqueue response',async()=>{
  const h=harness();
  const msg=await h.ui.approve(finance,[fields(20,600),fields(15,602)]);
  assert.match(msg,/10\/11/);assert.equal(h.uploads.length,2);
  assert.ok(h.uploads.every(x=>x.b==='tv-content'&&x.opts.upsert===false));
  const rpc=h.calls.filter(x=>x[0]==='rpc');assert.equal(rpc.length,1);
  assert.equal(rpc[0][1],'tv_admin_m2b33b2_website_approve');
  assert.equal(rpc[0][2].p_pages.length,2);
  assert.deepEqual(rpc[0][2].p_pages.map(x=>[x.page,x.sort_order,x.duration_seconds]),[[1,600,20],[2,602,15]]);
  assert.notEqual(h.uploads[0].path,h.uploads[1].path);
});
await test('finance page 2 download failure produces zero RPC and no delete',async()=>{
  const h=harness(true);
  await assert.rejects(h.ui.approve(finance,[fields(20,600),fields(15,602)]));
  assert.equal(h.calls.filter(x=>x[0]==='rpc').length,0);
  assert.equal(h.uploads.length,1);
});
await test('incomplete or wrongly ordered pair never uploads',async()=>{
  const h=harness();
  await assert.rejects(h.ui.approve({...finance,pages:[finance.pages[0]]},[fields(20,600),fields(15,602)]));
  await assert.rejects(h.ui.approve(finance,[fields(20,602),fields(15,600)]));
  assert.equal(h.uploads.length,0);
});
await test('date-only agenda repair supplies previous content id, new date and expected source timestamp',async()=>{
  const h=harness();
  h.ui.staged.set('agenda:12',row);
  await h.ui.approve({...agenda,date:'2027-01-02'},[fields(15,200)]);
  const r=h.calls.find(x=>x[0]==='rpc')[2];
  assert.equal(r.p_source_date,'2027-01-02');assert.equal(r.p_source_updated_at,agenda.updatedAt);
  assert.equal(r.p_pages[0].expected_content_id,cid);assert.equal(r.p_pages[0].page,1);
});
await test('response failure preserves uploads; no blind retry',async()=>{
  const h=harness(false,true);
  await assert.rejects(h.ui.approve(agenda,[fields(15,200)]));
  assert.equal(h.calls.filter(x=>x[0]==='rpc').length,1);
  assert.equal(h.uploads.length,1);
});
function dedicated(){
  const entry={id:cid,status:'published',source_type:'dedicated_screen',source_id:'SALAT',
    content_type:'image',storage_bucket:'tv-content',storage_path:'cms-dedicated-screen/salat/old.jpg',metadata:{role:'dedicated_screen',state_code:'SALAT'}};
  return {authenticatedDeviceCode:code,authenticatedBootstrap:{device_id:did,desired_revision_id:rid},
    desiredRevision:{id:rid,status:'draft',change_summary:{mode:'pilot',device_code:code,is_global_publication:false},
      snapshot:{target_device_code:code,target_device_id:did,content:[entry],playlist_items:[],playlist_item_devices:[],
        state_assets:[{state_code:'SALAT',content_id:cid,enabled:true}]}},
    publishedContent:{...entry,source_id:'SALAT:retired:'+cid},requestedContentId:cid};
}
await test('retired dedicated media allowed only when old desired snapshot references same UUID/path/state',()=>{
  const a=dedicated();assert.equal(maySignPilotMedia(a),true);
  a.publishedContent.source_id='SALAT:retired:'+did;assert.equal(maySignPilotMedia(a),false);
  const b=dedicated();b.publishedContent.storage_path='new.jpg';assert.equal(maySignPilotMedia(b),false);
  const c=dedicated();c.authenticatedDeviceCode='MJHK-634C6740AFF203D0';assert.equal(maySignPilotMedia(c),false);
  const d=dedicated();d.publishedContent.metadata={role:'dedicated_screen',state_code:'ISYRAQ'};assert.equal(maySignPilotMedia(d),false);
});
const read=p=>fs.readFileSync(p,'utf8');
const sql=read('supabase/tv/m2b33b2/01_install_cms_integration.sql');
await test('migration install only: no revision insert or pointer assignment, no storage deletion',()=>{
  assert.match(sql,/BEGIN;[\s\S]*COMMIT;/);
  assert.doesNotMatch(sql,/INSERT INTO public\.tv_config_revisions|UPDATE public\.tv_devices SET|DELETE FROM storage\.objects|DELETE FROM public\.tv_content/i);
  assert.doesNotMatch(sql,/CREATE (?:OR REPLACE )?FUNCTION public\.tv_(?:admin_publish_pilot_config|m2b33b_auto_prepare|m2b33b_auto_commit)\(/i);
  assert.match(sql,/CMS_SNAPSHOT_BASELINE_DRIFT/);
});
await test('all new save RPCs use fixed pilot lock and transactional queue, permissions restricted (static)',()=>{
  assert.match(sql,/pg_advisory_xact_lock\(41462,1\)/);
  assert.match(sql,/public\.tv_admin_auto_publication_request\('manual_pilot_request'\)/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.tv_m2b33b2_require_pilot\(\),public\.tv_m2b33b2_enqueue\(\)/);
  assert.match(sql,/FROM PUBLIC,anon,authenticated,service_role;[\s\S]*GRANT EXECUTE ON FUNCTION public\.tv_admin_m2b33b2_manual_playlist/);
  assert.match(sql,/FOR v_page IN 1\.\.jsonb_array_length\(p_pages\) LOOP[\s\S]*END LOOP;[\s\S]*'queue',public\.tv_m2b33b2_enqueue\(\)/);
});
await test('active CMS integrations call new RPCs, no legacy delete of uncertain files',()=>{
  const pairs=[['tv-content.js','manual_save'],['tv-content.js','manual_playlist'],['tv-running-text.js','running_text'],
    ['tv-theme-layout.js','theme'],['tv-home-screen.mjs','set_home'],['tv-prayer-settings.js','prayer_global'],
    ['tv-prayer-settings.js','prayer_rules'],['tv-dedicated-screens.js','dedicated'],['tv-website-bridge-approval.mjs','website_approve']];
  for(const [f,rpc] of pairs)assert.ok(read('admin/'+f).includes('tv_admin_m2b33b2_'+rpc),f);
  assert.doesNotMatch(read('admin/tv-dedicated-screens.js'),/\.remove\(\[|\.upsert\(/);
  assert.doesNotMatch(read('admin/tv-content.js'),/\.remove\(\[/);
  assert.match(read('admin/tv-pilot-release.mjs'),/AUTO_CMS_READ_ONLY = true/);
});
console.log('SUMMARY M2-B3.3B.2 PASS='+count+' FAIL=0 (RPC mocked; database migration not executed locally)');
