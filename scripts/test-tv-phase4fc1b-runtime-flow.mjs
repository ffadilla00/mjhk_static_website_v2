// In-memory API simulation; no Supabase network access or database writes.
import assert from 'node:assert/strict';
import {createWebsiteBridgeStage} from '../admin/tv-website-bridge-stage.mjs';
import {PILOT_CODE} from '../admin/tv-website-bridge-core.mjs';
let pass=0,fail=0;
async function check(name,func){try{await func();console.log(`[PASS] ${name}`);pass++}catch(error){console.error(`[FAIL] ${name}: ${error.message}`);fail++}}
const origin='https://example.supabase.co';
const jpegBytes=new Uint8Array([255,216,255,224,1,2,3,4,255,217]);
let uploads=[],rpcCalls=[],content=[],playlists=[],notifications=[],revision=10,globallyActive=null;
const adminId='12345678-1234-1234-1234-123456789abc';
const savedFetch=globalThis.fetch;
globalThis.fetch=async()=>new Response(jpegBytes,{status:200,headers:{'content-length':String(jpegBytes.length),'content-type':'image/jpeg'}});
const storage={from(bucket){assert.equal(bucket,'tv-content');return {
 async upload(path,blob,options){assert.equal(options.upsert,false);assert.equal(blob.type,'image/jpeg');uploads.push({path,blob});return {error:null}},
 async remove(paths){uploads=uploads.filter(x=>!paths.includes(x.path));return {error:null}}
}}};
const db={supabaseUrl:origin,auth:{getSession:async()=>({data:{session:{user:{id:adminId}}},error:null})},storage,
 from(table){return {select(){return {in(){return {limit:async()=>({data:table==='tv_content'?content:playlists,error:null})}}}}}},
 async rpc(method,args){rpcCalls.push({method,args});
  if(method==='tv_admin_bridge_stage_draft'){
    const sourceType=args.p_kind,sourceId=sourceType==='agenda'?String(args.p_source_id):`${args.p_source_id}:p${args.p_page}`;
    const existing=content.find(x=>x.source_type===sourceType&&x.source_id===sourceId);
    const contentId=existing?.id||`item-${content.length+1}`;
    const body={id:contentId,source_type:sourceType,source_id:sourceId,status:'draft',storage_bucket:'tv-content',storage_path:args.p_storage_path,metadata:{website_bridge:{source_url:args.p_source_url,decision:'staged'},duration_seconds:15}};
    if(existing)Object.assign(existing,body);else content.push(body);
    if(!playlists.find(p=>p.content_id===contentId))playlists.push({id:`playlist-${playlists.length+1}`,content_id:contentId,active:false,device_scope:'selected',sort_order:600+args.p_page,duration_seconds:15});
    return {data:{staged:true,reused:false,target_device_code:PILOT_CODE,playlist_active:false,content_status:'draft'},error:null};
  }
  if(method==='tv_admin_bridge_review_draft'){
    const row=content.find(x=>x.id===args.p_content_id);
    row.metadata.website_bridge.decision=args.p_decision;
    const p=playlists.find(x=>x.content_id===row.id);
    p.duration_seconds=args.p_duration_seconds;p.sort_order=args.p_sort_order;
    return {data:{review_saved:true,playlist_active:false,target_device_code:PILOT_CODE},error:null};
  }
  return {data:null,error:{message:`Unauthorized mock method: ${method}`}};
 }};
const controller=createWebsiteBridgeStage({db,root:null,onChanged:async()=>{},announce:(message,error)=>notifications.push({message,error})});
const candidate={kind:'keuangan',id:'42',pages:[`${origin}/storage/v1/object/public/laporan-keuangan/finance-1.jpg`,`${origin}/storage/v1/object/public/laporan-keuangan/finance-2.jpg`]};
await check('Stage finance page 1 through uploaded private copy + RPC',async()=>{
 await controller.stage(candidate,1);assert.equal(uploads.length,1);assert.equal(content.length,1);assert.equal(playlists.length,1);assert.equal(playlists[0].active,false);
 assert.ok(uploads[0].path.startsWith(`cms-slideshow/${adminId}/website-bridge/finance/42/p1/`));
});
await check('Stage finance page 2 independently',async()=>{
 await controller.stage(candidate,2);assert.equal(uploads.length,2);assert.equal(content.length,2);assert.equal(playlists.length,2);assert.notEqual(content[0].source_id,content[1].source_id);
});
await check('Review both pages remains draft and inactive',async()=>{
 await controller.refreshStaged();await controller.saveReview({key:'finance:42:p1'},'approved',20,600);
 await controller.saveReview({key:'finance:42:p2'},'approved',20,601);
 assert.equal(content[0].status,'draft');assert.equal(content[1].status,'draft');
 assert.ok(playlists.every(x=>x.active===false && x.device_scope==='selected'));
 assert.deepEqual(playlists.map(x=>x.sort_order),[600,601]);
});
await check('Re-staging unchanged source is idempotent',async()=>{
 const previous=uploads.length;
 await controller.stage(candidate,1);assert.equal(uploads.length,previous);
});
await check('Changed website poster gets new immutable copy',async()=>{
 const changed={...candidate,pages:[`${origin}/storage/v1/object/public/laporan-keuangan/new.jpg`,candidate.pages[1]]};
 await controller.stage(changed,1);
 assert.equal(uploads.length,3);assert.equal(content[0].metadata.website_bridge.decision,'staged');
 assert.notEqual(uploads[0].path,uploads[2].path);
});
await check('Disallowed foreign URL cannot be imported',async()=>{
 const previous=uploads.length;
 await assert.rejects(()=>controller.stage({...candidate,pages:['https://evil.example/1.jpg',candidate.pages[1]]},1));
 assert.equal(uploads.length,previous);
});
await check('No publish, sync, revision, or global mutation from staging',async()=>{
 assert.ok(rpcCalls.every(x=>['tv_admin_bridge_stage_draft','tv_admin_bridge_review_draft'].includes(x.method)));
 assert.equal(revision,10);assert.equal(globallyActive,null);
});
globalThis.fetch=savedFetch;
console.log(`SUMMARY FLOW PASS=${pass} FAIL=${fail} RESULT=${fail?'REVIEW':'CLEAN'}`);
if(fail)process.exitCode=1;
