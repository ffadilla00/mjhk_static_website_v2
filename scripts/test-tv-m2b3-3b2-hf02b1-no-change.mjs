import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
const read=p=>fs.readFileSync(p,'utf8').replace(/\r/g,'');
const js=read('admin/tv-content.js');
const clone=x=>JSON.parse(JSON.stringify(x));
let pass=0;
const test=async(name,fn)=>{await fn();console.log('[PASS] '+name);pass++;};
const id='11111111-1111-4111-8111-111111111111',pi='22222222-2222-4222-8222-222222222222';
const code='MJHK-6A1CCCFD7F842D6F';
const draft={id,title:'Info Uji',content_type:'text',body_text:'Isi',status:'draft',source_type:null,
  metadata:{heading:'Judul',body:'Isi'},storage_bucket:null,storage_path:null,storage_url:null,updated_at:'2026-12-27T05:00:00Z'};
const image={...draft,content_type:'image',body_text:null,metadata:{duration_seconds:15},
  storage_bucket:'tv-content',storage_path:'cms-slideshow/user/old.jpg'};
const pub={...draft,status:'published',source_type:'manual',metadata:{...draft.metadata,duration_seconds:15,
  always_show:true,pilot_library:{decision:'approved',pilot_code:code}}};
const playlist={id:pi,content_id:id,active:true,device_scope:'selected',sort_order:300};
function harness({response,confirmResult=true}={}){
  const nodes=new Map(),calls=[],uploads=[],inserts=[],confirms=[];
  function el(tag='div'){
    let value='';
    const events={};
    return {tagName:tag,dataset:{},children:[],events,style:{},checked:false,disabled:false,closed:false,
      get value(){return value},set value(v){value=String(v??'')},
      classList:{add(){},remove(){},toggle(){}},addEventListener(k,f){events[k]=f},
      setAttribute(){},removeAttribute(){},append(...v){this.children.push(...v)},showModal(){this.closed=false},close(){this.closed=true},
      checkValidity(){return true},reportValidity(){},textContent:''};
  }
  const node=id=>{if(!nodes.has(id))nodes.set(id,el());return nodes.get(id);};
  const db={rpc:async(name,args)=>{
    calls.push(clone({name,args}));
    if(response)return response(name,args);
    return name.endsWith('_draft_edit')?{data:{saved:true,changed:true,content_id:id,queue:null}}:
      {data:{enabled:args.p_enabled??true,changed:true,content_id:id,queue:{generation:33}}};
  },from:table=>({insert:payload=>{inserts.push(clone({table,payload}));return{select:()=>({single:async()=>({data:{id}})})};}}),
    storage:{from:bucket=>({upload:async(path,file,opts)=>{uploads.push({bucket,path,file,opts});return{};},
      remove:()=>{throw Error('unexpected storage deletion')}})}};
  const context=vm.createContext({window:{mjhkSupabase:db,setTimeout(){}},document:{querySelector:s=>node(s.slice(1)),querySelectorAll:()=>[],createElement:el},
    confirm:q=>{confirms.push(q);return confirmResult},console:{error(){}},crypto:{randomUUID:()=>id},URL});
  vm.runInContext(js.slice(0,js.lastIndexOf('$("#refreshBtn").addEventListener'))+
    '\nloadContents=async()=>{};state.session={user:{id:"user"}};globalThis.api={state,openEditor,saveEditor,renderCard,pending(f){pendingImageFile=f}};',context);
  const api=context.api;
  const card=(content=pub,row=playlist)=>{
    api.state.playlistReady=true;api.state.manualPlaylist=new Map(row?[[content.id,row]]:[]);
    const flatten=n=>[n,...n.children.flatMap(flatten)];
    const all=flatten(api.renderCard(content));
    return {order:all.find(n=>n.tagName==='input'),save:all.find(n=>n.textContent==='Simpan Urutan'),
      toggle:all.find(n=>['Aktifkan Pilot','Nonaktifkan Pilot'].includes(n.textContent))};
  };
  const save=(id='saveBtn')=>api.saveEditor({preventDefault(){},submitter:{id}});
  return {api,node,calls,uploads,inserts,confirms,card,save};
}
await test('legacy draft defaults + unchanged or reverted form: no RPC, insert or upload',async()=>{
  const h=harness();h.api.openEditor(draft);
  h.node('titleInput').value='changed';h.node('titleInput').value=' Info Uji ';
  await h.save();assert.equal(h.calls.length+h.inserts.length+h.uploads.length,0);
  assert.match(h.node('statusBanner').textContent,/Tidak ada perubahan/);
});
await test('unchanged image draft and minute-precision source schedule: no write',async()=>{
  const h=harness();h.api.openEditor({...image,metadata:{...image.metadata,starts_at:'2026-12-27T01:02:57Z'}});
  await h.save();assert.equal(h.calls.length+h.uploads.length,0);
});
await test('real draft edit calls optimistic RPC; repeat after reload is no-op',async()=>{
  const h=harness();h.api.openEditor(draft);h.node('durationInput').value=25;await h.save();
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].name,'tv_admin_m2b33b2_manual_draft_edit');
  assert.equal(h.calls[0].args.p_expected_updated_at,draft.updated_at);
  assert.equal(h.calls[0].args.p_payload.metadata.duration_seconds,25);
  assert.match(h.node('statusBanner').textContent,/Draft berhasil diperbarui.*Tidak ada antrean baru/);
  h.api.openEditor({...draft,metadata:{...draft.metadata,duration_seconds:25}});await h.save();
  assert.equal(h.calls.length,1);
});
await test('new draft is still inserted even when equivalent to another item',async()=>{
  const h=harness();h.api.openEditor();h.node('contentTypeInput').value='text';h.node('titleInput').value='Info Uji';
  h.node('headingInput').value='Judul';h.node('bodyInput').value='Isi';await h.save();
  assert.equal(h.inserts.length,1);assert.equal(h.calls.length,0);
});
await test('unchanged draft promotion is explicit, not suppressed',async()=>{
  const h=harness();h.api.openEditor(draft);await h.save('saveAndActivateBtn');
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].name,'tv_admin_m2b33b2_manual_save');
  assert.equal(h.calls[0].args.p_id,id);
});
await test('new image upload remains explicit; preserves previous media',async()=>{
  const h=harness();h.api.openEditor(image);h.api.pending({type:'image/jpeg'});await h.save();
  assert.equal(h.uploads.length,1);assert.equal(h.uploads[0].opts.upsert,false);
  assert.equal(h.calls.length,1);assert.notEqual(h.calls[0].args.p_payload.storage_path,image.storage_path);
});
await test('invalid draft edit cannot be skipped or sent',async()=>{
  const h=harness();h.api.openEditor(draft);h.node('titleInput').value='';await h.save();
  assert.equal(h.calls.length,0);assert.match(h.node('formError').textContent,/Judul wajib/);
});
await test('server draft no-op has accurate helper and stale error preserves baseline',async()=>{
  const h=harness({response:()=>({data:{saved:true,changed:false,content_id:id,queue:null}})});
  h.api.openEditor(draft);h.node('titleInput').value='Edit';await h.save();
  assert.match(h.node('statusBanner').textContent,/Tidak ada perubahan/);
  const f=harness({response:()=>({error:Error('CMS_MANUAL_DRAFT_CHANGED_OR_UNSAFE')})});
  f.api.openEditor(draft);const baseline=f.api.state.draftBaseline;f.node('titleInput').value='Edit';await f.save();
  assert.equal(f.api.state.draftBaseline,baseline);assert.equal(f.api.state.editing.id,id);
  assert.match(f.node('formError').textContent,/CHANGED_OR_UNSAFE/);
});
await test('invalid draft no-op response is not accepted',async()=>{
  const h=harness({response:()=>({data:{saved:true,changed:false,content_id:id,queue:{generation:33}}})});
  h.api.openEditor(draft);h.node('titleInput').value='Edit';await h.save();
  assert.match(h.node('formError').textContent,/belum terverifikasi/);assert.equal(h.api.state.editing.id,id);
});
await test('active playlist order unchanged/reverted: no RPC or confirmation',async()=>{
  const h=harness();const c=h.card();c.order.value=301;c.order.value=300;await c.save.events.click();
  assert.equal(h.calls.length+h.confirms.length,0);assert.match(h.node('statusBanner').textContent,/Tidak ada perubahan/);
});
await test('order edit uses dedicated optimistic RPC, never disable/activate intent',async()=>{
  const h=harness(),c=h.card();c.order.value=301;await c.save.events.click();
  assert.equal(h.calls.length,1);const x=h.calls[0];assert.equal(x.name,'tv_admin_m2b33b2_manual_order');
  assert.equal(x.args.p_expected_sort_order,300);assert.equal(x.args.p_sort_order,301);
  assert.equal(x.args.p_playlist_id,pi);assert.equal(x.args.p_enabled,undefined);
  assert.match(h.node('statusBanner').textContent,/masuk antrean/);
});
await test('toggle remains explicit; disabled playlist cannot edit order; activation still works',async()=>{
  const h=harness(),c=h.card();await c.toggle.events.click();assert.equal(h.calls[0].args.p_enabled,false);
  const d=h.card(pub,{...playlist,active:false});assert.equal(d.save,undefined);await d.toggle.events.click();
  assert.equal(h.calls[1].args.p_enabled,true);
});
await test('server no-op accepted, malformed response rejected, stale order error visible',async()=>{
  const h=harness({response:()=>({data:{enabled:true,changed:false,content_id:id,queue:null}})});
  let c=h.card();c.order.value=301;await c.save.events.click();assert.match(h.node('statusBanner').textContent,/Tidak ada perubahan/);
  const f=harness({response:()=>({data:{enabled:true,changed:true,content_id:id,queue:null}})});
  c=f.card();c.order.value=301;await c.save.events.click();assert.match(f.node('statusBanner').textContent,/Konfirmasi RPC tidak sesuai/);
  const g=harness({response:()=>({error:Error('CMS_MANUAL_PLAYLIST_CHANGED')})});
  c=g.card();c.order.value=301;await c.save.events.click();assert.match(g.node('statusBanner').textContent,/CMS_MANUAL_PLAYLIST_CHANGED/);
});
await test('double click while waiting sends exactly one RPC',async()=>{
  let resolve;
  const h=harness({response:()=>new Promise(r=>resolve=r)}),c=h.card();c.order.value=301;
  const first=c.save.events.click();await c.toggle.events.click();await c.save.events.click();
  assert.equal(h.calls.length,1);resolve({data:{enabled:true,changed:true,content_id:id,queue:{generation:33}}});await first;
});
await test('wrong-scope playlist or unapproved published content has no order control',()=>{
  const h=harness();assert.equal(h.card(pub,{...playlist,device_scope:'all'}).save,undefined);
  assert.equal(h.card({...pub,metadata:{...pub.metadata,pilot_library:{decision:'approved',pilot_code:'other'}}}).save,undefined);
});
const dir='supabase/tv/m2b33b2_hf02b1/';
const sql=read(dir+'01_install_no_change.sql'),rollback=read(dir+'99_rollback_no_change.sql');
const functions=[...sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)\([\s\S]*?AS \$fn\$([\s\S]*?)\$fn\$;/g)];
const bodies=Object.fromEntries(functions.map(x=>[x[1],x[2]]));
await test('install and rollback are definition-only, exact hashes and ACL (static)',()=>{
  assert.deepEqual(Object.keys(bodies),['tv_admin_m2b33b2_manual_playlist','tv_admin_m2b33b2_manual_draft_edit','tv_admin_m2b33b2_manual_order']);
  const outer=sql.replace(/AS \$fn\$[\s\S]*?\$fn\$;/g,'');
  assert.doesNotMatch(outer,/\b(?:UPDATE|INSERT INTO|DELETE FROM|TRUNCATE)\s+(?:public|storage)\./i);
  assert.doesNotMatch(sql,/UPDATE public\.tv_devices|INSERT INTO public\.tv_config_revisions|DELETE FROM (?:public\.tv_content|storage\.objects)/i);
  for(const b of Object.values(bodies)){
    const hash=crypto.createHash('md5').update(b).digest('hex');
    assert.ok(sql.includes(hash));assert.ok(rollback.includes(hash));assert.ok(read(dir+'02_verify_readonly.sql').includes(hash));
  }
  assert.match(sql,/FROM PUBLIC,anon,authenticated,service_role;[\s\S]*TO authenticated;/);
  assert.match(rollback,/DROP FUNCTION public\.tv_admin_m2b33b2_manual_order/);
});
await test('playlist no-op follows authorization/content/scope checks and precedes mutation (static)',()=>{
  const b=bodies.tv_admin_m2b33b2_manual_playlist;
  assert.ok(b.indexOf('M2B2_MANUAL_WRONG_SCOPE')<b.indexOf("'changed',false"));
  assert.ok(b.indexOf("'changed',false")<b.indexOf('UPDATE public.tv_playlist_items'));
  assert.ok(b.indexOf('M2B2_MANUAL_SCHEDULE_EXPIRED_OR_INVALID')<b.lastIndexOf("'changed',false"));
  for(const field of ['sort_order','duration_seconds','priority','starts_at','ends_at'])assert.match(b,new RegExp('pi\\.'+field+' IS NOT DISTINCT FROM'));
  assert.equal((b.match(/public\.tv_m2b33b2_enqueue\(\)/g)||[]).length,2);
  assert.match(b,/IF c.status='draft' THEN\s+UPDATE public.tv_content/);
});
await test('draft edit guards role, status, timestamp, references and storage before no-op, never enqueues (static)',()=>{
  const b=bodies.tv_admin_m2b33b2_manual_draft_edit;
  for(const marker of ['ADMIN_REQUIRED','pg_advisory_xact_lock','c.updated_at IS DISTINCT FROM p_expected_updated_at','CMS_MANUAL_DRAFT_CHANGED_OR_UNSAFE','CMS_MANUAL_DRAFT_DATA_OR_STORAGE_INVALID','CMS_MANUAL_NEW_OBJECT_INVALID'])assert.ok(b.indexOf(marker)>=0&&b.indexOf(marker)<b.indexOf("'changed',false"),marker);
  assert.ok(b.indexOf("'changed',false")<b.indexOf('UPDATE public.tv_content'));
  assert.doesNotMatch(b,/tv_m2b33b2_enqueue|tv_admin_auto_publication_request|tv_m2b33b2_require_pilot|DELETE FROM/);
});
await test('order-only server guard rejects stale or inactive playlist before delegating (static)',()=>{
  const b=bodies.tv_admin_m2b33b2_manual_order;
  assert.match(b,/tv_m2b33b2_require_pilot\(\)/);
  assert.match(b,/pi.active IS DISTINCT FROM true/);
  assert.match(b,/pi.sort_order IS DISTINCT FROM p_expected_sort_order/);
  assert.ok(b.indexOf('CMS_MANUAL_PLAYLIST_CHANGED')<b.indexOf('RETURN public.tv_admin_m2b33b2_manual_playlist'));
});
console.log('SUMMARY HF02B1 PASS='+pass+' FAIL=0 (browser/RPC mocked; SQL static)');
