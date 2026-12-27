import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source=fs.readFileSync('admin/tv-theme-layout.js','utf8');
const sql=fs.readFileSync('supabase/tv/m2b33b2_hf01/01_install_theme_no_change.sql','utf8');
const verify=fs.readFileSync('supabase/tv/m2b33b2_hf01/02_verify_theme_no_change_readonly.sql','utf8');
const runtime=fs.readFileSync('tv-player/assets/js/ui.js','utf8');
const clone=v=>JSON.parse(JSON.stringify(v));
let count=0;
function check(name,fn){return Promise.resolve().then(fn).then(()=>{count++;console.log('[PASS] '+name);});}
function harness({font,themeExtra={},rpcResponse}={}) {
  const fields=new Map(), calls=[];
  const el=id=>{if(!fields.has(id))fields.set(id,{value:'',checked:false,style:{},hidden:false,textContent:''});return fields.get(id);};
  const db={rpc:async(name,args)=>{
    calls.push(clone({name,args}));
    if(rpcResponse)return rpcResponse(args);
    return {data:{saved:true,changed:true,profile:{...profile,...args.p_payload},queue:{generation:2}}};
  }};
  const ctx=vm.createContext({window:{mjhkSupabase:db},document:{getElementById:el},console:{error(){}}});
  // Exercise the actual editor functions without bootstrapping authenticated browser UI.
  const marker='bootstrap().catch((error) => {';
  assert.ok(source.includes(marker));
  vm.runInContext(source.slice(0,source.lastIndexOf(marker))+'\nglobalThis.api={state,fillForm,saveProfile};\n',ctx);
  let profile={id:'profile1',prayer_panel_side:'left',header_show_clock:true,header_show_mosque:true,
    header_show_gregorian_date:true,header_show_hijri_date:false,default_slide_duration_seconds:15,
    running_text_speed_px_per_second:40,theme:{header_bg:'#000000',...themeExtra}};
  if(font!==undefined)profile.theme.running_text_font_size_px=font;
  ctx.api.state.profiles=[profile];
  ctx.api.fillForm(profile);
  return {el,calls,profile,...ctx.api};
}
await check('legacy profile missing font displays 30, unchanged save invokes zero RPCs',async()=>{
  const h=harness();assert.equal(Number(h.el('runningFontSize').value),30);await h.saveProfile();
  assert.equal(h.calls.length,0);assert.match(h.el('status').textContent,/Tidak ada perubahan/);
  assert.equal(h.el('saveBtn').disabled,false);
  assert.equal(h.state.currentProfile.theme.running_text_font_size_px,undefined);
});
await check('explicit font 30 and unchanged save invoke zero RPCs',async()=>{
  const h=harness({font:30});await h.saveProfile();assert.equal(h.calls.length,0);
});
await check('color case or number formatting do not trigger publication',async()=>{
  const h=harness({themeExtra:{accent:'#c5a764'},font:30});
  h.el('theme_accent').value='#C5A764';h.el('runningFontSize').value='030';
  await h.saveProfile();assert.equal(h.calls.length,0);
});
await check('real font size edit invokes one RPC and repeat save invokes none',async()=>{
  const h=harness({font:30});h.el('runningFontSize').value='32';await h.saveProfile();
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].name,'tv_admin_m2b33b2_theme');
  assert.equal(h.calls[0].args.p_payload.theme.running_text_font_size_px,32);
  assert.equal(h.calls[0].args.p_expected.theme.running_text_font_size_px,30);
  assert.match(h.el('status').textContent,/antrean otomatis/);
  await h.saveProfile();assert.equal(h.calls.length,1);
});
await check('real layout edit retains existing custom theme and expected raw source',async()=>{
  const h=harness({themeExtra:{custom_key:'retain'}});h.el('prayerPanelSide').value='right';
  await h.saveProfile();assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].args.p_payload.prayer_panel_side,'right');
  assert.equal(h.calls[0].args.p_payload.theme.custom_key,'retain');
  assert.equal(h.calls[0].args.p_expected.theme.running_text_font_size_px,undefined);
});
await check('change then revert before save invokes zero RPCs',async()=>{
  const h=harness();h.el('prayerPanelSide').value='right';h.el('prayerPanelSide').value='left';
  await h.saveProfile();assert.equal(h.calls.length,0);
});
await check('server no-op response needs no queue and shows accurate status',async()=>{
  const h=harness({font:30,rpcResponse:args=>({data:{saved:true,changed:false,profile:{id:'profile1',...args.p_expected},queue:null}})});
  h.el('runningFontSize').value='31';await h.saveProfile();
  assert.equal(h.calls.length,1);assert.match(h.el('status').textContent,/Tidak ada perubahan konfigurasi/);
  assert.equal(Number(h.el('runningFontSize').value),30);
});
await check('RPC failure does not advance baseline; retry sends expected payload',async()=>{
  const h=harness({font:30,rpcResponse:()=>({error:Error('CMS_PROFILE_CHANGED')})});
  h.el('runningFontSize').value='31';await h.saveProfile();await h.saveProfile();
  assert.equal(h.calls.length,2);assert.match(h.el('status').textContent,/CMS_PROFILE_CHANGED/);
});
await check('invalid actual edit never invokes RPC',async()=>{
  const h=harness({font:30});h.el('runningFontSize').value='49';await h.saveProfile();assert.equal(h.calls.length,0);
});
await check('reloading or switching profiles resets baseline',async()=>{
  const h=harness({font:30});h.el('runningFontSize').value='31';h.fillForm({...h.profile,id:'profile2'});
  await h.saveProfile();assert.equal(h.calls.length,0);
});
await check('server no-op guard follows authorization + optimistic validation and precedes UPDATE and enqueue (static)',()=>{
  const auth=sql.indexOf('PERFORM public.tv_m2b33b2_require_pilot()');
  const stale=sql.indexOf('CMS_PROFILE_CHANGED');
  const payload=sql.indexOf('CMS_PAYLOAD_INVALID');
  const noop=sql.indexOf("'changed',false");
  const update=sql.indexOf('UPDATE public.tv_display_profiles SET');
  const queue=sql.indexOf('public.tv_m2b33b2_enqueue()');
  assert.ok(auth<stale&&stale<payload&&payload<noop&&noop<update&&update<queue);
  assert.match(sql,/old\.theme->'running_text_font_size_px' IS NULL/);
  assert.match(sql,/p_payload->'theme'->'running_text_font_size_px'='30'::jsonb/);
  assert.match(sql,/\(\(p_payload->'theme'\)-'running_text_font_size_px'\)/);
  assert.match(runtime,/fontSize >= 20 && fontSize <= 48 \? fontSize : 30/);
});
await check('install replaces only theme RPC, retains privileges/pilot guards and no revision or queue writes on install (static)',()=>{
  assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g)||[]).length,1);
  assert.match(sql,/HF01_THEME_RPC_BASELINE_DRIFT/);
  assert.match(sql,/generation=handled_generation/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.tv_admin_m2b33b2_theme\(uuid,jsonb,jsonb\) TO authenticated/);
  assert.doesNotMatch(sql,/CREATE OR REPLACE FUNCTION public\.tv_m2b33b_fingerprint|INSERT INTO public\.tv_config_revisions|UPDATE public\.tv_devices SET|UPDATE public\.tv_auto_publication_pilot SET/);
  assert.match(verify,/hf01_installed/);
});
console.log('SUMMARY M2-B3.3B.2-HF01 PASS='+count+' FAIL=0 (browser form mocked; SQL static)');
