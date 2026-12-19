import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const { PresentationBinder } = await import(pathToFileURL(path.resolve('tv-player/assets/js/presentation-binding.js')).href);
class FakeNode {
  constructor(tag='div') { this.tag=tag;this.dataset={};this.textContent='';this.hidden=false;this.isConnected=false;this.classList={add(){}};this.children=[]; }
  replaceChildren(...nodes) { this.children=nodes; }
  append(...nodes){this.children.push(...nodes);}
  addEventListener(){}
  setAttribute(){}
  removeAttribute(){}
  closest(){return null;}
}
globalThis.document = {createElement(tag){return new FakeNode(tag);}};
const pId = '4f0aebd1-98a9-453e-8645-1d01a1223344';
const cId = 'a4371a92-4d49-4c44-991b-a10b22334455';
const root = new FakeNode('section');
const mediaResolver = {clear(){},async resolve(){return 'https://example.invalid/signed.jpg';}};
const binder = new PresentationBinder({root,stage:new FakeNode(),runningText:new FakeNode(),mediaResolver});
binder.setConfig(Object.freeze({revision_id:'ee2052ae-292c-465d-a109-922c491bb7b8',playlist_items:[{id:pId,type:'image',title:'Laporan',duration_seconds:20,fullscreen:true,always_show:false,starts_at:null,ends_at:null,payload:{media_content_id:cId,alt_text:'Laporan'}}],running_text:[]}));
binder.next();
assert.equal(root.dataset.presentationContentId,cId);
console.log('[PASS] Private slide reports tv_content.id in heartbeat DOM');
assert.notEqual(root.dataset.presentationContentId,pId);
console.log('[PASS] Playlist item UUID does not leak into current_content_id');
const root2=new FakeNode('section');
const binder2=new PresentationBinder({root:root2,stage:new FakeNode(),runningText:new FakeNode(),mediaResolver});
binder2.setConfig(Object.freeze({revision_id:'ee2052ae-292c-465d-a109-922c491bb7b8',playlist_items:[{id:pId,type:'text',title:'Legacy',duration_seconds:20,fullscreen:false,always_show:false,starts_at:null,ends_at:null,payload:{heading:'Hello',body:'World'}}],running_text:[]}));
binder2.next();
assert.equal(root2.dataset.presentationContentId,pId);
console.log('[PASS] Legacy slide identity remains unchanged');
console.log('SUMMARY TEST PASS=3 FAIL=0 RESULT=CLEAN');
