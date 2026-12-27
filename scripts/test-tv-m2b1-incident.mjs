import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {findDedicatedScreenMedia, DEDICATED_STATE_CODES} from '../tv-player/assets/js/dedicated-screen-media.mjs';
import {createWebsiteBridgeStage} from '../admin/tv-website-bridge-stage.mjs';
import {PILOT_CODE} from '../admin/tv-website-bridge-core.mjs';
const id='8aa9f6d4-0abe-4f45-a8ac-09d2c97d7df4';
for (const [state,code] of Object.entries(DEDICATED_STATE_CODES)) {
  const cfg={state_assets:[{state_code:code,enabled:true,content_id:id}],content:[{
    id,status:'published',content_type:'image',source_type:'dedicated_screen',source_id:code,
    metadata:{role:'dedicated_screen',state_code:code},storage_bucket:'tv-content',storage_path:'test.jpg',
  }]};
  assert.equal(findDedicatedScreenMedia(cfg,state),id);
  assert.equal(findDedicatedScreenMedia(cfg,'NORMAL'),null);
  assert.equal(findDedicatedScreenMedia(cfg,'PRE_ADHAN'),null);
  cfg.state_assets[0].enabled=false;
  assert.equal(findDedicatedScreenMedia(cfg,state),null);
  cfg.state_assets[0].enabled=true;
  cfg.content[0].status='draft';
  assert.equal(findDedicatedScreenMedia(cfg,state),null);
}
console.log('[PASS] nine runtime states map to correct enabled dedicated assets; Home and locked screens never request media');
const url='https://example.supabase.co/storage/v1/object/public/poster-kajian/agenda.jpg';
const row={id,status:'draft',source_type:'agenda',source_id:'19',storage_bucket:'tv-content',
  storage_path:'test.jpg',metadata:{website_bridge:{decision:'approved',source_url:url}}};
const item={id:'playlist',content_id:id,active:false,device_scope:'selected'};
const calls=[];
const db={
  from(table){return {select(){return {in(){return {limit:async()=>({data:table==='tv_content'?[row]:[item],error:null})}}}}}},
  async rpc(method,args){
    calls.push({method,args});
    return {data:{activated:true,content_id:id,target_device_code:PILOT_CODE,playlist_active:true},error:null};
  }
};
const stage=createWebsiteBridgeStage({db,onChanged:async()=>{},announce:()=>{}});
await stage.refreshStaged();
const details={kind:'agenda',key:'agenda:19',url};
globalThis.window={confirm:()=>false};
await stage.activateAgenda(details);
assert.equal(calls.length,0);
globalThis.window.confirm=()=>true;
row.metadata.website_bridge.decision='staged';
await assert.rejects(()=>stage.activateAgenda(details));
assert.equal(calls.length,0);
row.metadata.website_bridge.decision='approved';
await stage.activateAgenda(details);
assert.deepEqual(calls,[{method:'tv_admin_bridge_pilot_activate_agenda',
 args:{p_content_id:id,p_confirmation:'ACTIVATE MJHK E2E TV A AGENDA'}}]);
console.log('[PASS] explicit approved agenda activation, confirmation and pilot-only RPC');
const sql=readFileSync(new URL('../supabase/tv/m2b1-incident/01_install_pilot_agenda_and_empty_guard.sql',import.meta.url),'utf8');
assert.match(sql,/auth\.uid\(\) IS NULL OR NOT COALESCE\(public\.is_mjhk_admin\(\),false\)/);
assert.match(sql,/PILOT_PROJECTED_PLAYLIST_EMPTY/);
assert.match(sql,/M2B1_PUBLISHER_CHANGED_SINCE_AUDIT/);
assert.match(sql,/p_allow_empty_playlist IS DISTINCT FROM true/);
assert.doesNotMatch(sql,/UPDATE public\.tv_devices|INSERT INTO public\.tv_config_revisions/);
console.log('[PASS] install script guard markers and no device/revision mutations (static check only)');
