import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
let pass=0;
const clone=x=>JSON.parse(JSON.stringify(x));
const check=async(name,fn)=>{await fn();console.log('[PASS] '+name);pass++;};
function harness(file,marker,exposure,{response,extra={},prepare}={}){
  const nodes=new Map(),calls=[],checks=new Map(),alerts=[];
  const node=id=>{
    if(!nodes.has(id)){
      let value='';
      nodes.set(id,{get value(){return value},set value(v){value= String(v??'')},checked:false,style:{},hidden:false,
        classList:{add(){},remove(){},toggle(){}},addEventListener(){},removeAttribute(){},showModal(){},close(){},replaceChildren(){},appendChild(card){for(const m of (card.innerHTML||'').matchAll(/<input\b[^>]*>/gs)){const tag=m[0],id=tag.match(/id="([^"]+)"/)?.[1];if(id){const n=node(id);n.value=tag.match(/value="([^"]*)"/)?.[1]??'';n.checked=/\bchecked\b/.test(tag);}}}});
    }return nodes.get(id);
  };
  const checkList=(name,values)=>checks.set(name,values.map(value=>({value:String(value),checked:false})));
  const db={rpc:async(name,args)=>{calls.push(clone({name,args}));return response?.(name,args)??{data:{saved:true,changed:true,queue:{generation:2}}};},...extra};
  const ctx=vm.createContext({window:{mjhkSupabase:db,setTimeout(){}},document:{
    getElementById:node,querySelector:s=>node(s.replace(/^#/,'')),createElement:()=>({style:{},dataset:{},innerHTML:''}),
    querySelectorAll:s=>{const m=s.match(/name="([^"]+)"/);const list=checks.get(m?.[1])||[];return s.endsWith(':checked')?list.filter(x=>x.checked):list;}
  },console:{error(){}},alert:x=>alerts.push(x),confirm:()=>true,crypto:{randomUUID:()=> '00000000-0000-4000-8000-000000000000'},...prepare});
  let source=fs.readFileSync(file,'utf8').replace(/^import .*\r?\n/m,'');
  assert.ok(source.includes(marker),file);
  vm.runInContext(source.slice(0,source.lastIndexOf(marker))+'\n'+exposure,ctx);
  return {api:ctx.api,node,checkList,calls,alerts,ctx};
}
const evt={preventDefault(){}};
const row={id:'r',text_content:'Info',priority:20,sort_order:100,active:true,starts_at:null,ends_at:null,weekdays:[0,1,2,3,4,5,6],state_scope:['NORMAL'],updated_at:'2026-12-27T00:00:00Z'};
function running(response){
  const h=harness('admin/tv-running-text.js','$("#refreshBtn").addEventListener',`loadItems=async()=>{};globalThis.api={state,openEditor,saveEditor};`,{response});
  h.checkList('weekday',[0,1,2,3,4,5,6]);h.checkList('stateScope',['NORMAL','ADHAN']);h.api.openEditor(row);return h;
}
await check('running text unchanged or reverted form: zero RPC',async()=>{
  const h=running();h.node('textInput').value='Changed';h.node('textInput').value=' Info ';await h.api.saveEditor(evt);assert.equal(h.calls.length,0);assert.match(h.node('statusBanner').textContent,/Tidak ada perubahan/);
});
await check('running text edit and new item still invoke RPC',async()=>{
  const h=running();h.node('textInput').value='Changed';await h.api.saveEditor(evt);assert.equal(h.calls.length,1);assert.equal(h.calls[0].args.p_id,row.id);h.api.openEditor(null);h.node('textInput').value='New';await h.api.saveEditor(evt);assert.equal(h.calls.length,2);assert.equal(h.calls[1].args.p_id,null);
});
await check('running text valid server no-op and invalid response',async()=>{
  const h=running(()=>({data:{saved:true,changed:false,queue:null}}));h.node('textInput').value='Changed';await h.api.saveEditor(evt);assert.match(h.node('statusBanner').textContent,/Tidak ada perubahan/);
  const f=running(()=>({data:{saved:true,changed:true,queue:null}}));f.node('textInput').value='Changed';await f.api.saveEditor(evt);assert.match(f.node('formError').textContent,/belum terverifikasi/);
});
function home(response){
  let current={id:'profile',home_content_id:null,home_duration_seconds:10};
  let uploads=0;
  const h=harness('admin/tv-home-screen.mjs','$("profileSelect").addEventListener',`clearPending=()=>{pending=null};load=async()=>{profile=getProfile();$("homeDuration").value=profile.home_duration_seconds??10;};globalThis.api={save,init(p){profile=p;session={user:{id:"user"}};$("homeDuration").value=p.home_duration_seconds??10},pending(f){pending=f}};`,{response:(n,a)=>{current={...current,home_duration_seconds:a.p_duration};return response?.(n,a)??{data:{saved:true,changed:true,queue:{generation:2}}}},extra:{storage:{from:()=>({upload:async()=>{uploads++;return {};}})}},prepare:{getProfile:()=>current}});
  h.api.init(current);return {...h,getUploads:()=>uploads};
}
await check('home duration unchanged and repeat save: no RPC; edit: one RPC',async()=>{
  const h=home();await h.api.save();assert.equal(h.calls.length,0);h.node('homeDuration').value='20';await h.api.save();await h.api.save();assert.equal(h.calls.length,1);assert.equal(h.getUploads(),0);
});
await check('home replacement always uploads and calls RPC',async()=>{
  const h=home();h.api.pending({type:'image/jpeg'});await h.api.save();assert.equal(h.getUploads(),1);assert.equal(h.calls[0].args.p_action,'replace');
});
await check('home accepts server no-op',async()=>{
  const h=home(()=>({data:{saved:true,changed:false,queue:null}}));h.node('homeDuration').value='25';await h.api.save();assert.match(h.node('homeStatus').textContent,/Tidak ada perubahan/);
});
const settings={id:1,updated_at:'t',timezone:'Asia/Jakarta',latitude:-6.2,longitude:106.6,prayer_calculation_config:{a:1,b:2},jumat_prayer_end_mode:'duration',jumat_prayer_duration_minutes:15};
const rules=['subuh','dzuhur','ashar','maghrib','isya','jumat'].map(prayer_code=>({prayer_code,display_name:prayer_code,updated_at:'t',time_adjustment_minutes:0,prayer_duration_minutes:10,adhan_countdown_minutes:5,adhan_pause_minutes:2,iqamah_countdown_minutes:5,iqamah_pause_seconds:30,enabled:true}));
function prayer(response){
  let r=clone(rules);
  const h=harness('admin/tv-prayer-settings.js','bootstrap().catch',`validateDraft=async()=>{};globalThis.api={state,fillSystemSettings,renderPrayerRules,saveGlobalSettings,savePrayerRules};`,{response:(n,a)=>{
    if(n.endsWith('_rules')){r=a.p_updates.map(i=>({prayer_code:i.prayerCode,updated_at:'t2',...i.payload}));return response?.(n,a)??{data:{saved:true,changed:true,queue:{generation:2}}};}
    return response?.(n,a)??{data:{saved:true,changed:true,settings:{...settings,...a.p_payload,updated_at:'t2'},queue:{generation:2}}};
  },extra:{from:()=>({select:async()=>({data:r})})}});
  h.api.fillSystemSettings(settings);h.api.renderPrayerRules(r);return h;
}
await check('global prayer same values or reordered nested JSON yield zero RPC',async()=>{
  const h=prayer();h.node('prayerCalculationConfig').value='{"b":2,"a":1}';await h.api.saveGlobalSettings();assert.equal(h.calls.length,0);assert.match(h.node('status').textContent,/Tidak ada perubahan/);
});
await check('global prayer actual change and repeat',async()=>{
  const h=prayer();h.node('beepAdhanCount').value='6';await h.api.saveGlobalSettings();await h.api.saveGlobalSettings();assert.equal(h.calls.length,1);assert.equal(h.calls[0].args.p_payload.beep_adhan_count,6);
});
await check('per-prayer no-op, real change, and repeat',async()=>{
  const h=prayer();await h.api.savePrayerRules();assert.equal(h.calls.length,0);h.node('rule_subuh_adhan_pause_minutes').value='3';await h.api.savePrayerRules();await h.api.savePrayerRules();assert.equal(h.calls.length,1);assert.equal(h.calls[0].args.p_updates.length,6);
});
await check('global prayer server no-op and failed response preserve behavior',async()=>{
  const h=prayer(()=>({data:{saved:true,changed:false,settings,queue:null}}));h.node('beepAdhanCount').value='6';await h.api.saveGlobalSettings();assert.match(h.node('status').textContent,/Tidak ada perubahan/);
  const f=prayer(()=>({error:Error('CMS_PRAYER_GLOBAL_CHANGED')}));f.node('beepAdhanCount').value='6';await f.api.saveGlobalSettings();await f.api.saveGlobalSettings();assert.equal(f.calls.length,2);
});
function dedicated(response){
  const h=harness('admin/tv-dedicated-screens.js','\nbindDedicatedUploadUi();',`loadSources=async()=>{};uploadDedicatedMedia=async()=>"mock/path";globalThis.api={state,saveEditor};`,{response});
  const a={content_id:'c',enabled:true,notes:null,updated_at:'t'};
  h.api.state.assets.set('ADHAN_PAUSE',a);h.api.state.editing={source:'ADHAN_PAUSE'};
  h.api.state.readyDedicatedContentId='c';h.node('editStateCode').value='ADHAN_PAUSE';h.node('editContentId').value='c';h.node('editEnabled').checked=true;return h;
}
await check('dedicated unchanged published mapping: zero RPC; note edit: one RPC',async()=>{
  const h=dedicated();await h.api.saveEditor(evt);assert.equal(h.calls.length,0);h.node('editNotes').value='New note';await h.api.saveEditor(evt);assert.equal(h.calls.length,1);
});
await check('dedicated draft or unresolved media never client-skips validation',async()=>{
  const h=dedicated();h.api.state.readyDedicatedContentId=undefined;await h.api.saveEditor(evt);assert.equal(h.calls.length,1);assert.equal(h.calls[0].args.p_action,'keep');
});
await check('dedicated replace/remove stay explicit and server no-op accepted',async()=>{
  const h=dedicated(()=>({data:{saved:true,changed:false,queue:null}}));h.api.state.pendingDedicatedFile={};await h.api.saveEditor(evt);assert.equal(h.calls[0].args.p_action,'replace');h.api.state.removeDedicatedMedia=true;await h.api.saveEditor(evt);assert.equal(h.calls[1].args.p_action,'remove');assert.match(h.node('loadState').textContent,/Tidak ada perubahan/);
});
const sql=fs.readFileSync('supabase/tv/m2b33b2_hf02a/01_install_no_change.sql','utf8'), rollback=fs.readFileSync('supabase/tv/m2b33b2_hf02a/99_rollback_no_change.sql','utf8');
await check('SQL replaces only five RPCs; no install-time source writes, revision publish or device assignment (static)',()=>{
  const fns=[...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\([^]*? AS (\$\w*\$)([^]*?)\2;/g)];
  assert.deepEqual(fns.map(m=>m[1].replace('tv_admin_m2b33b2_','')).sort(),['dedicated','prayer_global','prayer_rules','running_text','set_home']);
  for(const [,name,,body] of fns){
    assert.ok(body.indexOf('tv_m2b33b2_require_pilot()')<body.indexOf("'changed',false"),name);
    assert.ok(body.indexOf("'changed',false")<body.indexOf('tv_m2b33b2_enqueue()'),name);
    assert.match(body,/'changed',true/);
    const hash=crypto.createHash('md5').update(body.replace(/\r/g,'')).digest('hex');assert.ok(sql.includes(hash),name);
  }
  const outside=sql.replace(/CREATE OR REPLACE FUNCTION public\.\w+\([^]*? AS (\$\w*\$)[^]*?\1;/g,'');
  assert.doesNotMatch(outside,/\b(INSERT INTO|UPDATE public\.|DELETE FROM)\b/i);
  assert.match(sql,/generation=handled_generation/);
  assert.match(sql,/v_published_changed:=true/);
  assert.match(sql,/IF NOT v_changed THEN/);
  assert.match(sql,/IS NOT DISTINCT FROM[^]*?THEN CONTINUE/);
  assert.equal((rollback.match(/CREATE OR REPLACE FUNCTION/g)||[]).length,5);
});
console.log('SUMMARY HF02A PASS='+pass+' FAIL=0 (browser/RPC mocked; SQL static)');
