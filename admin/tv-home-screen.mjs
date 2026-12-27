// Pilot-only Home configuration. Storage path is immutable; no automatic deletion.
const db=window.mjhkSupabase;
const $=id=>document.getElementById(id);
const mime={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};
let profile=null,session=null,pending=null,objectUrl=null,busy=false,savedUrl=null,visibleUrl=null;
const status=text=>{$("homeStatus").textContent=text;};
function publishPreview(){
  const detail={profileId:profile?.id||null,url:visibleUrl,duration:Number($("homeDuration").value)||10};
  window.mjhkHomePreview=detail;
  window.dispatchEvent(new CustomEvent("mjhk:tv-home-preview",{detail}));
}
function selectedDefault(){return Boolean(profile && (!$("profileSelect").value || $("profileSelect").value===profile.id));}
function update(){
  const allowed=selectedDefault();
  $("homeSave").disabled=busy||!allowed||!session;
  $("homeRemove").disabled=busy||!allowed||!profile?.home_content_id;
  $("homeReload").disabled=busy;
  $("homeFile").disabled=busy||!allowed;
  $("homeDuration").disabled=busy||!allowed;
}
function preview(url){
  visibleUrl=url;
  $("homePreview").hidden=!url;
  $("homePlaceholder").hidden=!!url;
  if(url) $("homePreview").src=url;
  else $("homePreview").removeAttribute("src");
  publishPreview();
}
function clearPending(){
  if(objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl=null;pending=null;$("homeFile").value="";
}
async function load(){
  if(busy)return;
  busy=true;profile=null;savedUrl=null;update();clearPending();preview(null);
  try{
    const auth=await db.auth.getSession();
    if(auth.error||!auth.data?.session)throw new Error("Session admin diperlukan.");
    session=auth.data.session;
    const {data,error}=await db.from("tv_display_profiles").select("id,name,home_content_id,home_duration_seconds").eq("is_default",true).single();
    if(error)throw error;
    profile=data;$("homeDuration").value=String(profile.home_duration_seconds??10);preview(null);
    if(profile.home_content_id){
      const c=await db.from("tv_content").select("id,storage_bucket,storage_path,storage_url,status,source_type,source_id,content_type,metadata").eq("id",profile.home_content_id).single();
      if(c.error)throw c.error;
      if(c.data.storage_bucket!=="tv-content" || c.data.storage_url || c.data.status!=="published" || c.data.content_type!=="image" ||
          c.data.source_type!=="dedicated_screen" || c.data.source_id!=="home:"+c.data.id || c.data.metadata?.role!=="home_screen" ||
          c.data.metadata?.pilot_code!=="MJHK-6A1CCCFD7F842D6F" ||
          !/^cms-slideshow\/[0-9a-f-]{36}\/home\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(c.data.storage_path||""))throw new Error("Media Home tidak valid.");
      const result=await db.storage.from("tv-content").createSignedUrl(c.data.storage_path,3600);
      if(result.error)throw result.error;
      savedUrl=result.data.signedUrl;preview(savedUrl);
    }
    status("Home tersimpan di CMS. Status TV dapat diperiksa di Publish & Revision.");
  }catch(error){status("Tidak dapat memuat Home: "+String(error.message||error));profile=null;}
  finally{busy=false;update();}
}
$("homeFile").addEventListener("change",()=>{
  const file=$("homeFile").files?.[0];
  if(!file)return;
  if(!mime[file.type]||file.size<1||file.size>10*1024*1024){
    clearPending();preview(savedUrl);status("Format atau ukuran gambar tidak valid.");return;
  }
  if(objectUrl)URL.revokeObjectURL(objectUrl);
  pending=file;objectUrl=URL.createObjectURL(file);preview(objectUrl);
  status("Preview lokal, belum disimpan.");
});
async function save(remove=false){
  if(busy||!selectedDefault()||!session)return;
  const duration=Number($("homeDuration").value);
  if(!Number.isInteger(duration)||duration<3||duration>120){status("Durasi Home harus 3–120 detik.");return;}
  if(!remove&&!pending&&duration===Number(profile.home_duration_seconds??10)){status("Tidak ada perubahan. Tidak ada antrean baru.");return;}
  if(remove&&!confirm("Hapus konfigurasi gambar Home khusus pilot?"))return;
  busy=true;update();
  try{
    let storagePath=null;
    const action=remove?"remove":pending?"replace":"keep";
    if(action==="replace"){
      storagePath="cms-slideshow/"+session.user.id+"/home/"+crypto.randomUUID()+"."+mime[pending.type];
      const result=await db.storage.from("tv-content").upload(storagePath,pending,{contentType:pending.type,upsert:false});
      if(result.error)throw result.error;
    }
    const {data,error}=await db.rpc("tv_admin_m2b33b2_set_home",{
      p_profile_id:profile.id,p_expected_home:profile.home_content_id,p_action:action,
      p_storage_path:storagePath,p_duration:duration,p_confirmation:"HOME PILOT MJHK E2E TV A"
    });
    if(error)throw error;
    if(data?.saved!==true||(data.changed===false?data.queue!==null:!data.queue))throw new Error("Konfirmasi RPC tidak sesuai.");
    clearPending();busy=false;await load();
    status(data.changed===false?"Tidak ada perubahan. Tidak ada antrean baru.":"Tersimpan. Pembaruan TV Pilot masuk antrean otomatis.");
  }catch(error){
    // Do not delete possibly committed or historical media if response is uncertain.
    status("Simpan gagal atau belum terverifikasi: "+String(error.message||error)+". Muat ulang sebelum mencoba lagi.");
    profile=null;
  }finally{busy=false;update();}
}
$("profileSelect").addEventListener("change",()=>{update();if(!selectedDefault())status("Home hanya dapat diubah pada profil default pilot.");else status(pending?"Preview lokal, belum disimpan.":"Home tersimpan di CMS. Status TV dapat diperiksa di Publish & Revision.");});
$("homeDuration").addEventListener("input",publishPreview);
$("homeSave").addEventListener("click",()=>void save());
$("homeRemove").addEventListener("click",()=>void save(true));
$("homeReload").addEventListener("click",()=>void load());
window.addEventListener("pagehide",()=>{if(objectUrl)URL.revokeObjectURL(objectUrl);});
void load();
