#!/usr/bin/env node
/* Synthetic B3 browser+RPC state-machine test. No network and no DB writes. */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const src=fs.readFileSync('admin/tv-publish-revision.js','utf8');
const PILOT='MJHK-6A1CCCFD7F842D6F';
const elements=new Map(), intervals=new Map();let iid=1;
function makeElement(tag='div') {return {
 tagName:tag,value:'',textContent:'',checked:false,disabled:false,hidden:false,className:'',children:[],listeners:{},
 classList:{toggle(){},add(){},remove(){}},addEventListener(ev,cb){(this.listeners[ev]??=[]).push(cb);},
 dispatch(ev){for(const cb of this.listeners[ev]||[])cb({type:ev});},
 replaceChildren(...children){this.children=[...children];},append(...items){this.children.push(...items);},focus(){}
};}
function el(id){if(!elements.has(id))elements.set(id,makeElement());return elements.get(id);}
const clone=o=>JSON.parse(JSON.stringify(o));
let devices=[
 {id:'pilot',name:'MJHK E2E TV A',device_code:PILOT,enabled:true,paired_at:'2026-09-26',network_status:'online',desired_revision_id:'old8',applied_revision_id:'old8'},
 {id:'masjid',name:'TV MASJID',device_code:'MJHK-634C6740AFF203D0',enabled:true,paired_at:'2026-09-26',network_status:'online',desired_revision_id:null,applied_revision_id:null}
];
let revisions=[{id:'old8',revision_number:8,status:'draft',created_at:'2026-12-10T00:00:00Z',change_summary:{mode:'pilot'}}];
let commands=[],globalActive=null,revisionNumber=8,forceQueueError=false;
const calls=[];
function from(t){
 const filters={};const q={
  select(){return q;},eq(k,v){filters[k]=v;return q;},order(){return q;},limit(){return q;},
  maybeSingle(){return Promise.resolve({data:{active_revision_id:globalActive},error:null});},
  then(resolve,reject){
   let data=t==='tv_devices'?devices:t==='tv_config_revisions'?revisions:t==='tv_device_commands'?commands:[];
   if(t==='tv_device_commands')data=data.filter(row=>Object.entries(filters).every(([k,v])=>row[k]===v)).slice(0,1);
   return Promise.resolve({data:clone(data),error:null}).then(resolve,reject);
  }
 };return q;
}
const db={auth:{getSession:async()=>({data:{session:{user:{email:'admin@mjhk.test'}}},error:null})},from,
 rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='tv_admin_pilot_preflight')return {data:{ready:true,target:PILOT,mode:'READ_ONLY',errors:[],warnings:[],counts:{published_content:9},global_publication_state_will_change:false,other_devices_will_change:false},error:null};
  if(name==='tv_admin_publish_pilot_config'){
   revisionNumber++;const revisionId='rev'+revisionNumber;
   devices[0].desired_revision_id=revisionId;
   revisions.unshift({id:revisionId,revision_number:revisionNumber,status:'draft',created_at:'2026-12-11T01:00:00Z',change_summary:{mode:'pilot'}});
   return {data:{devices_targeted:1,target_device_code:PILOT,global_active_revision_unchanged:true,revision_status:'draft',revision_id:revisionId,revision_number:revisionNumber},error:null};
  }
  if(name==='tv_admin_queue_pilot_sync_now'){
   assert.equal(args.p_device_code,PILOT);
   assert.equal(args.p_expected_revision_id,devices[0].desired_revision_id);
   if(forceQueueError)return {data:null,error:{message:'simulated_queue_error'}};
   if(devices[0].desired_revision_id===devices[0].applied_revision_id)return {data:{target_device_code:PILOT,desired_revision_id:args.p_expected_revision_id,queue_state:'already_synced',global_active_unchanged:true,other_devices_unchanged:true},error:null};
   const active=commands.find(c=>c.command_type==='sync_now'&&c.device_id==='pilot'&&['pending','delivered'].includes(c.status)&&Date.parse(c.expires_at)>Date.now());
   if(active)return {data:{target_device_code:PILOT,desired_revision_id:args.p_expected_revision_id,queue_state:'reused',command_id:active.id,global_active_unchanged:true,other_devices_unchanged:true},error:null};
   const id='cmd'+(commands.length+1);
   commands.unshift({id,device_id:'pilot',command_type:'sync_now',status:'pending',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+15*60000).toISOString(),error_message:null});
   return {data:{target_device_code:PILOT,desired_revision_id:args.p_expected_revision_id,queue_state:'queued',command_id:id,global_active_unchanged:true,other_devices_unchanged:true},error:null};
  }
  throw Error('UNEXPECTED RPC '+name);
 }
};
const window={mjhkSupabase:db,location:{href:''},addEventListener(){}};
vm.runInNewContext(src,{window,document:{getElementById:el,createElement:makeElement},console,
 setInterval(fn){const id=iid++;intervals.set(id,fn);return id;},clearInterval(id){intervals.delete(id);},
 setTimeout,Date,String,Boolean,Array,Object,Error,JSON,Number,Promise,Intl},{filename:'tv-publish-revision.js'});
async function flush(){for(let k=0;k<30;k++)await new Promise(r=>setImmediate(r));}
async function runPreflight(){el('emptyPlaylistCheck').checked=true;el('preflightBtn').dispatch('click');await flush();assert.equal(el('publishPilotBtn').disabled,false);}
async function publish(){
 el('publishPilotBtn').dispatch('click');el('publishSummary').value='Phase 4F-B3 automated sync test';el('publishSummary').dispatch('input');
 el('publishPhrase').value='PUBLISH MJHK E2E TV A';el('publishPhrase').dispatch('input');
 assert.equal(el('confirmPublishBtn').disabled,false);
 el('confirmPublishBtn').dispatch('click');el('confirmPublishBtn').dispatch('click');await flush();
}
await flush();
assert.equal(el('publishPilotBtn').disabled,true);
await runPreflight();await publish();
assert.equal(revisionNumber,9);
assert.equal(calls.filter(x=>x.name==='tv_admin_publish_pilot_config').length,1);
assert.equal(calls.filter(x=>x.name==='tv_admin_queue_pilot_sync_now').length,1);
assert.equal(commands.length,1);
assert.equal(commands[0].command_type,'sync_now');
assert.equal(devices[1].desired_revision_id,null);assert.equal(globalActive,null);
assert.equal(el('retrySyncBtn').disabled,true,'Pending command must block retry duplicates');
assert.ok(el('syncRevisionState').textContent.includes('PENDING'),'Ack not assumed from command');
console.log('[PASS] One pilot publish automatically queues exactly one sync_now');
console.log('[PASS] Duplicate click blocked and TV MASJID/global untouched');
console.log('[PASS] Active pending sync command blocks duplicate Retry Sync');
// Simulate command DONE, but revision not yet acknowledged.
commands[0].status='done';
for(const fn of [...intervals.values()])fn();await flush();
assert.equal(devices[0].applied_revision_id,'old8');
assert.ok(el('syncRevisionState').textContent.includes('PENDING'));
console.log('[PASS] Command DONE is not treated as revision ACK');
// Simulate actual ACK by player.
devices[0].applied_revision_id='rev9';
for(const fn of [...intervals.values()])fn();await flush();
assert.ok(el('publishProgress').textContent.includes('ACK VERIFIED'));
console.log('[PASS] Only server desired=applied produces ACK VERIFIED');
// Publish again but simulate queue failure after revision creation.
forceQueueError=true;await runPreflight();await publish();
assert.equal(revisionNumber,10);
assert.equal(devices[0].desired_revision_id,'rev10');
assert.equal(devices[0].applied_revision_id,'rev9');
assert.ok(el('syncOperationStatus').textContent.includes('Retry Sync'));
console.log('[PASS] Queue failure does not rollback or re-publish revision');
// Recover: no publish, only retry for current desired rev10.
forceQueueError=false;
assert.equal(el('retrySyncBtn').disabled,false);
const published=calls.filter(x=>x.name==='tv_admin_publish_pilot_config').length;
el('retrySyncBtn').dispatch('click');await flush();
assert.equal(calls.filter(x=>x.name==='tv_admin_publish_pilot_config').length,published);
assert.equal(commands.length,2);
assert.equal(calls.at(-1)?.name==='tv_admin_queue_pilot_sync_now' || calls.at(-1)?.name==='tv_admin_pilot_preflight',true);
console.log('[PASS] Retry Sync recovers same desired revision without new publish');
// Offline device must accept queue when no live command remains.
commands[0].expires_at=new Date(Date.now()-5000).toISOString();
devices[0].network_status='offline';
el('refreshBtn').dispatch('click');await flush();
assert.equal(el('retrySyncBtn').disabled,false);
el('retrySyncBtn').dispatch('click');await flush();
assert.equal(commands.length,3);
console.log('[PASS] Offline retry queues command after prior command expired');
assert.ok(calls.every(c=>c.name!=='tv_admin_publish_config'));
console.log('[PASS] Global publisher is never invoked');
console.log('SUMMARY TEST PASS=9 FAIL=0 RESULT=CLEAN');
