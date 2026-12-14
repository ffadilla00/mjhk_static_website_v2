#!/usr/bin/env node
/* Synthetic UI state-machine test. No network and no Supabase writes. */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source=fs.readFileSync('admin/tv-publish-revision.js','utf8');
const PILOT='MJHK-6A1CCCFD7F842D6F';
const mockElements=new Map();
const intervals=new Map();
let intervalId=1;
function makeElement(tag='div') {
  return {
    tagName:tag, textContent:'', value:'', checked:false, disabled:false, hidden:false,
    className:'', style:{}, children:[], listeners:{},
    classList:{toggle(){},add(){},remove(){}},
    addEventListener(ev, cb){(this.listeners[ev]??=[]).push(cb);},
    dispatch(ev){for(const cb of this.listeners[ev]||[]) cb({type:ev});},
    replaceChildren(...children){this.children=[...children];},
    append(...children){this.children.push(...children);},
    focus(){}
  };
}
function el(id){ if(!mockElements.has(id))mockElements.set(id,makeElement()); return mockElements.get(id); }
const clone=x=>JSON.parse(JSON.stringify(x));
let revisions=[{id:'old7',revision_number:7,status:'draft',created_at:'2026-12-10T00:00:00Z',change_summary:{mode:'pilot'}}];
let devices=[
 {id:'p',name:'MJHK E2E TV A',device_code:PILOT,enabled:true,paired_at:'2026-09-26',network_status:'online',desired_revision_id:'old7',applied_revision_id:'old7'},
 {id:'m',name:'TV MASJID',device_code:'MJHK-634C6740AFF203D0',enabled:true,paired_at:'2026-09-26',network_status:'online',desired_revision_id:null,applied_revision_id:null},
];
let globalActive=null;
const calls=[];
function query(table){
  const q={
    select(){return q;},eq(){return q;},order(){return q;},limit(){return q;},
    maybeSingle(){return Promise.resolve({data:{active_revision_id:globalActive},error:null});},
    then(resolve,reject){
      const data=table==='tv_devices'?clone(devices):table==='tv_config_revisions'?clone(revisions):[];
      return Promise.resolve({data,error:null}).then(resolve,reject);
    }
  }; return q;
}
const db={
  auth:{getSession:async()=>({data:{session:{user:{email:'admin@mjhk.test'}}},error:null})},
  from:query,
  rpc:async(name,args)=>{
    calls.push({name,args});
    if(name==='tv_admin_pilot_preflight') {
      return {data:{ready:true,target:PILOT,mode:'PILOT_PREFLIGHT_READ_ONLY',errors:[],warnings:[],counts:{published_content:9},global_publication_state_will_change:false,other_devices_will_change:false},error:null};
    }
    if(name==='tv_admin_publish_pilot_config') {
      const newId='revision8';
      devices[0].desired_revision_id=newId;
      revisions.unshift({id:newId,revision_number:8,status:'draft',created_at:'2026-12-10T01:00:00Z',change_summary:{mode:'pilot'}});
      return {data:{devices_targeted:1,target_device_code:PILOT,global_active_revision_unchanged:true,revision_status:'draft',revision_id:newId,revision_number:8},error:null};
    }
    throw Error('Unexpected RPC '+name);
  }
};
const fakeDocument={getElementById:el,createElement:makeElement};
const fakeWindow={mjhkSupabase:db,location:{href:''},addEventListener(){}};
vm.runInNewContext(source,{window:fakeWindow,document:fakeDocument,console, setInterval:(fn)=>{const id=intervalId++;intervals.set(id,fn);return id;},clearInterval:(id)=>intervals.delete(id),setTimeout,Intl,Date,String,Boolean,Array,Object,Error,JSON,Number,Promise}, {filename:'tv-publish-revision.js'});
async function flush(){for(let i=0;i<15;i++) await new Promise(resolve=>setImmediate(resolve));}
await flush();
assert.equal(el('publishPilotBtn').disabled,true,'Publish disabled until preflight');
el('emptyPlaylistCheck').checked=true;
el('preflightBtn').dispatch('click');
await flush();
assert.equal(el('publishPilotBtn').disabled,false,'Publish unlocked after ready');
el('publishPilotBtn').dispatch('click');
assert.equal(el('pilotConfirmPanel').hidden,false,'Confirm panel open');
assert.equal(el('confirmPublishBtn').disabled,true,'Confirm disabled without phrase');
el('publishSummary').value='Test layar coba untuk berjalan';
el('publishSummary').dispatch('input');
el('publishPhrase').value='PUBLISH MJHK E2E TV A';
el('publishPhrase').dispatch('input');
assert.equal(el('confirmPublishBtn').disabled,false,'Confirm now enabled');
el('confirmPublishBtn').dispatch('click');
el('confirmPublishBtn').dispatch('click');
await flush();
assert.equal(calls.filter(x=>x.name==='tv_admin_publish_pilot_config').length,1,'No double publish');
assert.equal(devices[0].desired_revision_id,'revision8');
assert.equal(devices[1].desired_revision_id,null,'TV MASJID untouched');
assert.equal(globalActive,null,'Global untouched');
assert.equal(el('publishPilotBtn').disabled,true,'No re-publish during ACK pending');
devices[0].applied_revision_id='revision8';
for(const fn of [...intervals.values()]) fn();
await flush();
assert.ok(el('publishProgress').textContent.includes('ACK VERIFIED'),'ACK confirmed by server pointer');
assert.ok(calls.every(x=>x.name!=='tv_admin_publish_config'),'Never calls global publish');
console.log('[PASS] Initial publish disabled');
console.log('[PASS] Preflight unlocks UI');
console.log('[PASS] Typed confirmation required');
console.log('[PASS] Rapid double click creates only one revision');
console.log('[PASS] TV MASJID and global active remain unchanged');
console.log('[PASS] Pending blocks re-publish');
console.log('[PASS] Server ACK matches desired');
console.log('SUMMARY TEST PASS=7 FAIL=0 RESULT=CLEAN');
