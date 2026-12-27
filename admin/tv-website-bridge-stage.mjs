// Phase 4F-C1B: website JPG -> private TV Storage -> staged DRAFT + INACTIVE pilot playlist.
// Explicit agenda activation uses a separate pilot-only RPC; no revision publish or sync here.
import {
  PILOT_CODE, TV_BUCKET, MAX_BYTES, websiteSourceKey,
  sourceDetails, safePublicAsset, imageMagic, newImmutablePath,
  validateReview, isCurrentCopy, reviewState,
} from './tv-website-bridge-core.mjs';

export function createWebsiteBridgeStage({db,root, onChanged, announce}) {
  const staged = new Map();
  const playlists = new Map();
  let busy=false;
  const text = (tag,value,className='')=>{
    const el=document.createElement(tag);
    if(className)el.className=className;
    el.textContent=String(value);
    return el;
  };
  const notify = (message,error=false)=>announce(message,error);
  async function refreshStaged() {
    const {data,error}=await db.from('tv_content')
      .select('id,source_type,source_id,title,status,metadata,storage_bucket,storage_path')
      .in('source_type',['agenda','finance']).limit(300);
    if(error) throw error;
    staged.clear();playlists.clear();
    (data||[]).forEach(row=>staged.set(`${row.source_type}:${row.source_id}`,row));
    const ids=(data||[]).map(row=>row.id);
    if(ids.length) {
      const {data:items,error:itemError}=await db.from('tv_playlist_items')
        .select('id,content_id,sort_order,duration_seconds,active,device_scope')
        .in('content_id',ids).limit(300);
      if(itemError) throw itemError;
      (items||[]).forEach(item=>playlists.set(item.content_id,item));
    }
  }
  function button(label,handler,disabled=false) {
    const node=text('button',label,'btn light website-stage-btn');
    node.type='button';node.disabled=disabled || busy;
    node.addEventListener('click',()=>void run(handler));
    return node;
  }
  async function run(handler) {
    if(busy) return;
    busy=true;
    try { await handler(); }
    catch(error) { notify(`C1B: ${String(error?.message||error).slice(0,240)}`,true); }
    finally { busy=false; }
    try { await onChanged(); } catch(error) { notify(`Refresh C1B gagal: ${String(error?.message||error).slice(0,180)}`,true); }
  }
  async function fetchAndUpload(details,adminId) {
    const sourceBucket=details.kind==='agenda'?'poster-kajian':'laporan-keuangan';
    const url=safePublicAsset(details.url,sourceBucket,db.supabaseUrl);
    if(!url) throw new Error('Poster sumber tidak aman, tidak tersedia, atau bukan dari Storage MJHK.');
    const response=await fetch(url,{mode:'cors',credentials:'omit',cache:'no-store',redirect:'error'});
    if(!response.ok) throw new Error(`Download poster gagal (HTTP ${response.status}).`);
    const size=Number(response.headers.get('content-length')||0);
    if(size>MAX_BYTES) throw new Error('Poster website melebihi 10 MB.');
    const bytes=await response.arrayBuffer();
    const recognized=imageMagic(bytes);
    if(!recognized) throw new Error('File bukan JPG/PNG valid atau melebihi batas 10 MB.');
    const path=newImmutablePath(details,recognized.ext,crypto.randomUUID(),adminId);
    const blob=new Blob([bytes],{type:recognized.mime});
    const {error}=await db.storage.from(TV_BUCKET).upload(path,blob,{
      cacheControl:'31536000',upsert:false,contentType:recognized.mime,
    });
    if(error) throw error;
    return path;
  }
  async function stage(candidate,page=1) {
    const details=sourceDetails(candidate,page);
    const current=staged.get(details.key);
    if(isCurrentCopy(current,details)) {
      notify(`Salinan TV untuk ${details.key} sudah tersedia. Gunakan tombol review.`);
      return;
    }
    const session=await db.auth.getSession();
    if(session.error || !session.data?.session?.user?.id) throw new Error('Session admin tidak valid.');
    const path=await fetchAndUpload(details,session.data.session.user.id);
    let linked=false;
    try {
      const {data,error}=await db.rpc('tv_admin_bridge_stage_draft',{
        p_kind:details.kind,p_source_id:details.id,p_page:details.page,
        p_storage_path:path,p_source_url:details.url,
      });
      if(error) throw error;
      if(!data?.staged || data?.target_device_code!==PILOT_CODE ||
         data?.playlist_active!==false || data?.content_status!=='draft') {
        throw new Error('Respons staging tidak memenuhi batas pilot. Periksa Supabase sebelum melanjutkan.');
      }
      linked=true;
      if(data.reused===true && data.storage_path!==path) {
        // Duplicate upload was not referenced by DB; cleanup only this new path.
        await db.storage.from(TV_BUCKET).remove([path]).catch(()=>null);
      }
      notify(`Draft ${details.key} tersedia di Storage TV. Playlist tetap NONAKTIF.`);
    } finally {
      // No deletion after a successful DB transaction, even if UI response is unusual.
      if(!linked) {
        // A transient error can occur after a committed RPC. Leave asset for audit,
        // never delete a file which might now be referenced.
        console.warn('MJHK C1B: orphan candidate may require manual audit:',path);
      }
    }
  }
  async function saveReview(details,decision,duration,order) {
    const row=staged.get(details.key);
    if(!row || row.status!=='draft') throw new Error('Konten staging tidak tersedia atau bukan draft.');
    const options=validateReview(decision,duration,order);
    const {data,error}=await db.rpc('tv_admin_bridge_review_draft',{
      p_content_id:row.id,p_decision:options.decision,
      p_duration_seconds:options.duration,p_sort_order:options.order,
    });
    if(error)throw error;
    if(data?.review_saved!==true || data.playlist_active!==false ||
       data.target_device_code!==PILOT_CODE)throw new Error('Respons review tidak memenuhi batas keamanan C1B.');
    notify(`Review ${details.key}: ${options.decision.toUpperCase()}. Playlist tetap NONAKTIF.`);
  }
  async function activateAgenda(details) {
    const row=staged.get(details.key);
    const item=row && playlists.get(row.id);
    if (details.kind!=='agenda' || !isCurrentCopy(row,details) || reviewState(row)!=='approved' ||
        item?.active!==false || item.device_scope!=='selected') {
      throw new Error('Agenda belum memenuhi syarat aktivasi pilot.');
    }
    if (!window.confirm('Aktifkan agenda ini hanya untuk MJHK E2E TV A? Revision belum dipublish.')) return;
    const {data,error}=await db.rpc('tv_admin_bridge_pilot_activate_agenda',{
      p_content_id:row.id,p_confirmation:'ACTIVATE MJHK E2E TV A AGENDA',
    });
    if(error) throw error;
    if(data?.activated!==true || data.content_id!==row.id ||
       data.target_device_code!==PILOT_CODE || data.playlist_active!==true) {
      throw new Error('Respons aktivasi pilot tidak valid. Refresh dan periksa status.');
    }
    notify('Agenda aktif untuk TV Pilot. Jalankan Preflight dan Publish Pilot untuk membuat revision.');
  }
  function appendControls(parent,candidate,page=1) {
    const details=sourceDetails(candidate,page);
    const row=staged.get(details.key);
    const list=text('div','','website-bridge-controls');
    if(!row) {
      list.append(text('span','Belum diimpor ke draft TV.','website-bridge-hint'));
      list.append(button(`Siapkan Draft TV${candidate.kind==='keuangan' ? ` (hal. ${page})` : ''}`,()=>stage(candidate,page),!details.url));
      parent.append(list);return;
    }
    if(row.status!=='draft') {
      const publishedItem=playlists.get(row.id);
      list.append(text('span', row.status==='published' && publishedItem?.active===true &&
        publishedItem.device_scope==='selected'
        ? 'Konten PUBLISHED · playlist AKTIF (pilot). Publish Pilot untuk sinkronisasi.'
        : 'Konten sudah non-draft. Review draft tidak tersedia.','website-bridge-hint'));
      parent.append(list);return;
    }
    const item=playlists.get(row.id);
    if(!item || item.active!==false || item.device_scope!=='selected') {
      list.append(text('span','Playlist tidak memenuhi batas staging. Review diblokir.','website-bridge-warning'));
      parent.append(list);return;
    }
    const current=isCurrentCopy(row,details);
    list.append(text('span',`Draft TV · ${reviewState(row).toUpperCase()} · playlist NONAKTIF`,'website-bridge-hint'));
    if(!current) {
      list.append(text('span','Poster sumber berubah. Impor ulang untuk memperbarui salinan TV.','website-bridge-warning'));
      list.append(button('Perbarui Salinan TV',()=>stage(candidate,page),!details.url));
      parent.append(list);return;
    }
    const fields=text('div','','website-stage-fields');
    const duration=text('label','Durasi (detik)');
    const durationInput=document.createElement('input');
    durationInput.type='number';durationInput.min='3';durationInput.max='300';
    durationInput.value=String(item.duration_seconds || row.metadata?.duration_seconds || 15);
    duration.append(durationInput);
    const order=text('label','Urutan');
    const orderInput=document.createElement('input');
    orderInput.type='number';orderInput.min='1';orderInput.max='9999';
    orderInput.value=String(item.sort_order ?? 100);
    order.append(orderInput);fields.append(duration,order);list.append(fields);
    const actions=text('div','','website-stage-actions');
    const save=(decision)=>saveReview(details,decision,durationInput.value,orderInput.value);
    actions.append(
      button('Simpan Pengaturan',()=>save(reviewState(row))),
      button('Setujui Draft',()=>save('approved'),reviewState(row)==='approved'),
      button('Kecualikan',()=>save('excluded'),reviewState(row)==='excluded')
    );
    if (details.kind==='agenda' && reviewState(row)==='approved') {
      actions.append(button('Aktifkan untuk Pilot',()=>activateAgenda(details)));
    }
    list.append(actions);
    parent.append(list);
  }
  return { refreshStaged,appendControls,stage,saveReview,activateAgenda,staged,playlists };
}
