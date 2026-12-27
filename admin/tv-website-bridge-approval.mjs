// M2-B3.3B.2: upload immutable copies, then approve and queue in one RPC.
import { PILOT_CODE, TV_BUCKET, MAX_BYTES, sourceDetails, safePublicAsset,
  imageMagic, newImmutablePath, validateReview } from './tv-website-bridge-core.mjs';

function timestampKey(value) {
  if (!value) return null;
  const s=String(value), ms=Date.parse(s);
  if (!Number.isFinite(ms)) return 'invalid:'+s;
  const fraction=(s.match(/\.(\d+)(?:Z|[+-]\d\d(?::?\d\d)?)$/i)?.[1]||'').padEnd(6,'0');
  return ms+':'+fraction.slice(3,6);
}
export function candidateDate(candidate) {
  return candidate.kind==='kajian'?candidate.date:candidate.through;
}
export function isCurrentApproval(row,item,candidate,page=1) {
  const d=sourceDetails(candidate,page), mark=row?.metadata?.website_bridge;
  return Boolean(d.url && row?.status==='published' && row.storage_bucket===TV_BUCKET &&
    row.storage_path && mark?.schema===1 && mark.decision==='approved' && mark.pilot_code===PILOT_CODE &&
    mark.source_url===d.url && mark.source_date===candidateDate(candidate) &&
    timestampKey(mark.source_updated_at)===timestampKey(candidate.updatedAt) &&
    item?.active===true && item.device_scope==='selected');
}
export function candidatePages(candidate) {
  return candidate.kind==='kajian'?[sourceDetails(candidate,1)]:[sourceDetails(candidate,1),sourceDetails(candidate,2)];
}
export function approvalPage(details,existing,storagePath,duration,order) {
  const options=validateReview('approved',duration,order);
  return {page:details.page,source_url:details.url,storage_path:storagePath,
    duration_seconds:options.duration,sort_order:options.order,expected_content_id:existing?.id||null};
}

export function createWebsiteApproval({db,onChanged,announce}) {
  const staged=new Map(), playlists=new Map();
  let busy=false;
  const text=(tag,value,className='')=>{
    const node=document.createElement(tag);if(className)node.className=className;
    node.textContent=String(value);return node;
  };
  // Query only candidate keys, not the growing historical media library.
  async function refreshStaged(candidates) {
    const keys=candidates.flatMap(c=>candidatePages(c).map(d=>d.key.slice(d.key.indexOf(':')+1)));
    staged.clear();playlists.clear();
    if(!keys.length)return;
    const {data,error}=await db.from('tv_content')
      .select('id,source_type,source_id,title,status,metadata,storage_bucket,storage_path')
      .in('source_type',['agenda','finance']).in('source_id',keys);
    if(error)throw error;
    for(const row of data||[])staged.set(row.source_type+':'+row.source_id,row);
    const ids=(data||[]).map(r=>r.id);
    if(ids.length){
      const result=await db.from('tv_playlist_items')
        .select('id,content_id,sort_order,duration_seconds,active,device_scope').in('content_id',ids);
      if(result.error)throw result.error;
      for(const row of result.data||[]){
        if(playlists.has(row.content_id))throw Error('Playlist kandidat ganda. Periksa database.');
        playlists.set(row.content_id,row);
      }
    }
  }
  async function fetchAndUpload(details,adminId) {
    const bucket=details.kind==='agenda'?'poster-kajian':'laporan-keuangan';
    const url=safePublicAsset(details.url,bucket,db.supabaseUrl);
    if(!url)throw Error('Poster sumber tidak valid atau belum tersedia.');
    const response=await fetch(url,{mode:'cors',credentials:'omit',cache:'no-store',redirect:'error'});
    if(!response.ok)throw Error('Download poster gagal (HTTP '+response.status+').');
    if(Number(response.headers.get('content-length')||0)>MAX_BYTES)throw Error('Poster melebihi 10 MB.');
    const bytes=await response.arrayBuffer(), type=imageMagic(bytes);
    if(!type)throw Error('Poster harus JPG/PNG valid, maksimal 10 MB.');
    const path=newImmutablePath(details,type.ext,crypto.randomUUID(),adminId);
    const {error}=await db.storage.from(TV_BUCKET).upload(path,new Blob([bytes],{type:type.mime}),
      {cacheControl:'31536000',upsert:false,contentType:type.mime});
    if(error)throw error;
    return path;
  }
  async function approve(candidate,fields) {
    if(busy)return;
    const pages=candidatePages(candidate);
    if(pages.some(d=>!safePublicAsset(d.url,d.kind==='agenda'?'poster-kajian':'laporan-keuangan',db.supabaseUrl)))
      throw Error('Poster belum lengkap.');
    const options=fields.map(f=>validateReview('approved',f.duration.value,f.order.value));
    if(options.length===2&&options[1].order<=options[0].order)throw Error('Urutan halaman 2 harus setelah halaman 1.');
    busy=true;
    try{
      const session=await db.auth.getSession();
      const adminId=session.data?.session?.user?.id;
      if(session.error||!adminId)throw Error('Login admin diperlukan.');
      const payload=[];
      for(let i=0;i<pages.length;i++){
        const details=pages[i], existing=staged.get(details.key);
        const path=await fetchAndUpload(details,adminId);
        payload.push(approvalPage(details,existing,path,options[i].duration,options[i].order));
      }
      const {data,error}=await db.rpc('tv_admin_m2b33b2_website_approve',{
        p_kind:pages[0].kind,p_source_id:pages[0].id,p_source_date:candidateDate(candidate),
        p_source_updated_at:candidate.updatedAt,p_pages:payload,
      });
      if(error)throw error;
      if(data?.saved!==true||data.target_device_code!==PILOT_CODE||
         data.content_ids?.length!==pages.length||!Number.isSafeInteger(data.queue?.generation))
        throw Error('Respons simpan belum terverifikasi. Refresh status sebelum mengulangi.');
      return 'Setujui & Simpan berhasil. Antrean '+data.queue.handled_generation+'/'+data.queue.generation+
        '. TV Pilot diperbarui otomatis setelah revision sebelumnya diterima.';
    }finally{busy=false;}
  }
  function appendControls(parent,candidate) {
    const pages=candidatePages(candidate);
    const rows=pages.map(d=>staged.get(d.key));
    const items=rows.map(r=>r&&playlists.get(r.id));
    const list=text('div','','website-bridge-controls');
    const approved=pages.every((d,i)=>isCurrentApproval(rows[i],items[i],candidate,d.page));
    const incomplete=pages.some(d=>!d.url);
    if(incomplete){
      list.append(text('span','Poster belum lengkap. Approval belum tersedia.','website-bridge-warning'));
      parent.append(list);return;
    }
    list.append(text('span',approved?'Sudah disetujui · playlist AKTIF (pilot). Cek ACK di Publish & Revision.':
      rows.some(r=>r?.status==='published')?'Sumber berubah atau playlist belum aktif. Setujui ulang agar poster dan periode aktual digunakan.':
      'Belum disetujui untuk TV Pilot.','website-bridge-hint'));
    if(approved){parent.append(list);return;}
    const fields=pages.map((d,i)=>{
      const wrap=text('div','','website-stage-fields');
      const make=(label,min,max,value)=>{
        const l=text('label',label), input=document.createElement('input');
        input.type='number';input.min=String(min);input.max=String(max);input.value=String(value);
        l.append(input);wrap.append(l);return input;
      };
      const duration=make(pages.length===2?'Durasi hal. '+d.page+' (detik)':'Durasi (detik)',3,300,
        items[i]?.duration_seconds??(d.kind==='finance'?(i===0?20:15):15));
      const order=make(pages.length===2?'Urutan hal. '+d.page:'Urutan',1,9999,
        items[i]?.sort_order??(d.kind==='finance'?(i===0?600:602):200));
      list.append(wrap);return {duration,order};
    });
    const button=text('button','Setujui & Simpan','btn primary website-stage-btn');
    button.type='button';button.disabled=busy;
    button.addEventListener('click',async()=>{
      if(busy)return;
      button.disabled=true;
      let message,failed=false;
      try{message=await approve(candidate,fields);}
      catch(error){failed=true;message='Simpan gagal atau belum terverifikasi: '+String(error?.message||error).slice(0,240)+'. Periksa status sebelum mencoba lagi.';}
      try{await onChanged();}catch(error){failed=true;message+=' Refresh gagal.';}
      announce(message,failed);button.disabled=false;
    });
    list.append(button);parent.append(list);
  }
  return {refreshStaged,appendControls,approve,staged,playlists};
}
