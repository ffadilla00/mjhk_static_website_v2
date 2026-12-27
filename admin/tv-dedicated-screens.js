import {createPreviewFrame,readPreviewSources,projectPreviewProfile,previewSeconds,findDedicatedDraftMedia} from "./tv-preview-source.mjs";
const db = window.mjhkSupabase;

if (!db) {
  throw new Error("mjhk_supabase_client_unavailable");
}

const LOCKED = Object.freeze([
  { runtime: "PRE_ADHAN", label: "Pre-Adhan", note: "Runtime-owned MJHK screen." },
  { runtime: "IQAMAH_COUNTDOWN", label: "Iqamah Countdown", note: "Countdown behavior is runtime-owned." },
  { runtime: "FRIDAY_PRE_ADHAN", label: "Friday Pre-Adhan", note: "Runtime-owned Friday sequence." },
]);

const EDITABLE = Object.freeze([
  { runtime: "ADHAN", source: "ADHAN_PAUSE", label: "Adhan", rule: "Beep memakai beep_adhan_count." },
  { runtime: "IQAMAH", source: "IQAMAH_PAUSE", label: "Iqamah", rule: "Beep memakai beep_iqamah_count." },
  { runtime: "SALAT", source: "SALAT", label: "Salat", rule: "Presentation-only. Timing tetap runtime-owned." },
  { runtime: "PRAYER_PROHIBITION", source: "FORBIDDEN_PRAYER", label: "Prayer Prohibition", rule: "Presentation-only." },
  { runtime: "SYURUQ", source: "SYURUQ_WAIT", label: "Syuruq", rule: "Wait duration di Prayer Settings, bukan editor ini." },
  { runtime: "ISYRAQ", source: "ISYRAQ", label: "Isyraq", rule: "Beep setiap hari setelah SYURUQ wait selesai." },
  { runtime: "IMSAK", source: "IMSAK", label: "Imsak", rule: "Screen + beep hanya efektif saat Ramadan mode aktif." },
  { runtime: "FRIDAY_KHUTBAH", source: "JUMAT_ADHAN_KHUTBAH", label: "Friday Khutbah", rule: "Presentation-only." },
  { runtime: "FRIDAY_SALAT", source: "SALAT_JUMAT", label: "Friday Salat", rule: "Presentation-only." },
]);

const $ = (id) => document.getElementById(id);
const state = { session: null, assets: new Map(), contents: [], editing: null };
let liveFrame=null,liveSources=null,liveProfile=null,liveUrl=null,liveGeneration=0,liveObjectUrl=null;
function sendLivePreview() {
  if(!liveFrame||!liveSources||!liveProfile||!state.editing)return;
  const code=state.editing.runtime;
  liveFrame.set({config:{...liveSources,display_profile:liveProfile},state:code,
    prayer:"dzuhur",remaining:previewSeconds(code,"dzuhur",liveSources),ramadan:code==="IMSAK"?"on":"auto",
    homeUrl:null,stateAssetUrl:$("editEnabled").checked?liveUrl:null});
}
async function openLivePreview() {
  const token=++liveGeneration;
  liveFrame?.destroy();liveSources=null;liveProfile=null;liveUrl=null;
  liveFrame=createPreviewFrame($("dedicatedLiveMount"));
  $("dedicatedLiveStatus").textContent="Memuat sumber CMS...";
  try {
    const [sources,profile]=await Promise.all([readPreviewSources(db),db.from("tv_display_profiles").select("*").eq("is_default",true).single()]);
    if(token!==liveGeneration)return;
    if(profile.error)throw profile.error;
    liveSources=sources;liveProfile=projectPreviewProfile(profile.data);
    $("dedicatedLiveStatus").textContent="Preview lokal • profil default";
    sendLivePreview();
  }catch {if(token===liveGeneration)$("dedicatedLiveStatus").textContent="Sumber preview tidak dapat dimuat.";}
}
function newDedicatedObjectUrl(file) {
  if(liveObjectUrl)URL.revokeObjectURL(liveObjectUrl);
  liveObjectUrl=URL.createObjectURL(file);return liveObjectUrl;
}

function safeText(value, fallback = "—") {
  return value === null || value === undefined || value === "" ? fallback : String(value);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function requireAdminSession() {
  const { data, error } = await db.auth.getSession();
  if (error) throw error;
  const session = data.session;
  if (!session) {
    location.href = "login.html";
    throw new Error("admin_session_required");
  }
  state.session = session;
  $("sessionLabel").textContent = `Login sebagai ${session.user.email || "admin"}`;
}

async function loadSources() {
  $("loadState").textContent = "Memuat source…";

  const { data: assets, error: assetError } =
    await db.from("tv_state_assets")
      .select("state_code,content_id,enabled,notes,updated_at")
      .in("state_code", EDITABLE.map((x) => x.source));

  if (assetError) throw assetError;
state.assets = new Map((assets || []).map((row) => [row.state_code, row]));
  render();
  $("loadState").textContent = `${state.assets.size} source state`;
}

function contentTitle(contentId) {
  return contentId ? "Media dedicated terpasang" : "Belum ada konten";
}

function renderLocked() {
  const grid = $("lockedGrid");
  grid.replaceChildren();

  for (const item of LOCKED) {
    const card = el("article", "screen-card locked");
    const top = el("div", "screen-top");
    const title = el("div");
    title.append(el("h3", "", item.label), el("div", "screen-meta", item.runtime));
    top.append(title, el("span", "status locked", "LOCKED"));
    card.append(top, el("div", "screen-meta", item.note));
    grid.append(card);
  }
}

function renderEditable() {
  const grid = $("editableGrid");
  grid.replaceChildren();

  for (const def of EDITABLE) {
    const asset = state.assets.get(def.source);
    const card = el("article", "screen-card");
    const top = el("div", "screen-top");
    const title = el("div");
    title.append(el("h3", "", def.label), el("div", "screen-meta", `${def.runtime} ← ${def.source}`));

    const enabled = asset?.enabled !== false;
    top.append(title, el("span", `status ${enabled ? "enabled" : "disabled"}`, enabled ? "AKTIF" : "NONAKTIF"));

    const meta = el("div", "screen-meta");
    meta.style.whiteSpace = "pre-line";
    meta.textContent = `Konten: ${contentTitle(asset?.content_id)}\nRule: ${def.rule}`;

    const btn = el("button", "btn", "Edit Source");
    btn.type = "button";
    btn.addEventListener("click", () => openEditor(def));

    card.append(top, meta, btn);
    grid.append(card);
  }
}

function render() {
  renderLocked();
  renderEditable();
}


const DEDICATED_SOURCE_TYPE = "dedicated_screen";
const DEDICATED_BUCKET = "tv-content";
const DEDICATED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DEDICATED_MAX_BYTES = 10 * 1024 * 1024;

function validateDedicatedFile(file) {
  if (!file) throw new Error("Pilih gambar terlebih dahulu.");
  if (!DEDICATED_IMAGE_TYPES.has(file.type)) {
    throw new Error("Format gambar harus JPG, PNG, atau WebP.");
  }
  if (file.size > DEDICATED_MAX_BYTES) {
    throw new Error("Ukuran gambar maksimal 10 MB.");
  }
}

function dedicatedStoragePath(stateCode,file) {
  const ext=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg";
  return `cms-dedicated-screen/${stateCode.toLowerCase()}/${crypto.randomUUID()}.${ext}`;
}

function setDedicatedPreview(url) {
  liveUrl=url;sendLivePreview();
  const img = $("dedicatedPreviewImage");
  const empty = $("dedicatedPreviewEmpty");
  const replaceBtn = $("replaceDedicatedImageBtn");
  const removeBtn = $("removeDedicatedImageBtn");

  if (url) {
    img.src = url;
    img.classList.remove("hidden");
    empty.classList.add("hidden");
    replaceBtn.classList.remove("hidden");
    removeBtn.classList.remove("hidden");
  } else {
    img.removeAttribute("src");
    img.classList.add("hidden");
    empty.classList.remove("hidden");
    replaceBtn.classList.add("hidden");
    removeBtn.classList.add("hidden");
  }
}

async function getDedicatedContent(contentId) {
  if (!contentId) return null;

  const { data, error } = await db.from("tv_content")
    .select("id,title,content_type,source_type,source_id,storage_bucket,storage_path,storage_url,metadata,status")
    .eq("id", contentId)
    .maybeSingle();

  if (error) throw error;
  return data || null;
}

async function hydrateDedicatedMedia(contentId) {
  const token=liveGeneration;
  const current=()=>token===liveGeneration && !state.pendingDedicatedFile && !state.removeDedicatedMedia;
  state.pendingDedicatedFile = null;
  state.removeDedicatedMedia = false;
  state.dedicatedSignedUrl = null;
  state.readyDedicatedContentId = undefined;

  $("editContentId").value = contentId || "";

  if (!contentId) {
    state.readyDedicatedContentId=null;
    setDedicatedPreview(null);
    return;
  }

  const content = await getDedicatedContent(contentId);
  if (!current())return;
  if (!content || content.source_type !== DEDICATED_SOURCE_TYPE) {
    $("editContentId").value = "";
    setDedicatedPreview(null);
    return;
  }

  // Drafts may be previewed; actual runtime still requires published media.
  const previewMapping={state_code:state.editing?.source,content_id:content.id,enabled:true};
  if (findDedicatedDraftMedia(previewMapping,content,state.editing?.runtime)) {
    const { data, error } = await db.storage
      .from(content.storage_bucket)
      .createSignedUrl(content.storage_path, 60 * 60);

    if (error) throw error;
    if (!current())return;

    state.dedicatedSignedUrl = data?.signedUrl || null;
    if(content.status==="published"&&state.dedicatedSignedUrl)state.readyDedicatedContentId=content.id;
    setDedicatedPreview(state.dedicatedSignedUrl);
  } else {
    setDedicatedPreview(null);
  }
}

async function uploadDedicatedMedia(stateCode) {
  if(!state.pendingDedicatedFile)return null;
  validateDedicatedFile(state.pendingDedicatedFile);
  const path=dedicatedStoragePath(stateCode,state.pendingDedicatedFile);
  const {error}=await db.storage.from(DEDICATED_BUCKET).upload(path,state.pendingDedicatedFile,{
    cacheControl:"31536000",upsert:false,contentType:state.pendingDedicatedFile.type
  });
  if(error)throw error;
  return path;
}

function bindDedicatedUploadUi() {
  const input = $("dedicatedImageInput");
  const zone = $("dedicatedUploadZone");
  const replaceBtn = $("replaceDedicatedImageBtn");
  const removeBtn = $("removeDedicatedImageBtn");

  const choose = () => input.click();

  zone.addEventListener("click", choose);
  zone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose();
    }
  });

  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
    zone.classList.add("dragover");
  });

  zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));

  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("dragover");

    const file = event.dataTransfer?.files?.[0];
    if (!file) return;

    try {
      validateDedicatedFile(file);
      state.pendingDedicatedFile = file;
      state.removeDedicatedMedia = false;
      setDedicatedPreview(newDedicatedObjectUrl(file));
    } catch (error) {
      alert(error.message);
    }
  });

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;

    try {
      validateDedicatedFile(file);
      state.pendingDedicatedFile = file;
      state.removeDedicatedMedia = false;
      setDedicatedPreview(newDedicatedObjectUrl(file));
    } catch (error) {
      input.value = "";
      alert(error.message);
    }
  });

  replaceBtn.addEventListener("click", choose);

  removeBtn.addEventListener("click", () => {
    state.pendingDedicatedFile = null;
    state.removeDedicatedMedia = true;
    $("editEnabled").checked=false;
    input.value = "";
    setDedicatedPreview(null);
  });
}


function openEditor(def) {
  const asset = state.assets.get(def.source) || {
    state_code: def.source, content_id: null, enabled: true, notes: "",
  };

  state.editing = def;
  $("dialogTitle").textContent = def.label;
  $("editStateCode").value = def.source;
  $("editRuntimeState").value = `${def.runtime} ← ${def.source}`;
  $("editEnabled").checked = asset.enabled !== false;
  $("editNotes").value = asset.notes || "";
  $("specialRule").textContent = def.rule;
  $("editorDialog").showModal();
  void openLivePreview();
  setDedicatedPreview(null);
  void hydrateDedicatedMedia(asset.content_id).catch((error) => {
    console.error("[MJHK TV 4D-A2 media hydrate]", error);
    alert(`Gagal memuat media Dedicated Screen: ${safeText(error?.message, "unknown_error")}`);
  });
}

async function saveEditor(event) {
  event.preventDefault();
  if (!state.editing) return;

  const payload = {
    state_code: $("editStateCode").value,
    content_id: $("editContentId").value || null,
    enabled: $("editEnabled").checked,
    notes: $("editNotes").value.trim() || null,
  };

  if (!EDITABLE.some((item) => item.source === payload.state_code)) {
    throw new Error("state_code_not_editable");
  }

  $("saveBtn").disabled = true;
  $("saveBtn").textContent = "Menyimpan…";

  try {
    const previous=state.assets.get(payload.state_code);
    if(!previous)throw Error("Mapping belum tersedia. Refresh source.");
    const action=state.removeDedicatedMedia?"remove":state.pendingDedicatedFile?"replace":"keep";
    if(action==="keep"&&state.readyDedicatedContentId===previous.content_id
      &&payload.content_id===previous.content_id&&(!payload.enabled||previous.content_id)
      &&payload.enabled===previous.enabled&&payload.notes===(String(previous.notes??"").trim()||null)){
      $("editorDialog").close();$("loadState").textContent="Tidak ada perubahan. Tidak ada antrean baru.";return;
    }
    const path=action==="replace"?await uploadDedicatedMedia(payload.state_code):null;
    const {data,error}=await db.rpc("tv_admin_m2b33b2_dedicated",{
      p_state_code:payload.state_code,p_expected_updated_at:previous.updated_at,
      p_expected_content_id:previous.content_id,p_action:action,p_storage_path:path,
      p_enabled:payload.enabled,p_notes:payload.notes
    });
    if(error)throw error;
    if(data?.saved!==true||(data.changed===false?data.queue!==null:!data.queue))throw Error("Simpan belum terverifikasi. Refresh source terlebih dahulu.");

    state.pendingDedicatedFile = null;
    state.removeDedicatedMedia = false;
    $("dedicatedImageInput").value = "";

    $("editorDialog").close();
    await loadSources();
    $("loadState").textContent=data.changed===false?"Tidak ada perubahan. Tidak ada antrean baru.":"Tersimpan. Pembaruan TV Pilot masuk antrean otomatis.";
  } catch (error) {
    alert(`Gagal menyimpan Dedicated Screen: ${safeText(error?.message, "unknown_error")}`);
  } finally {
    $("saveBtn").disabled = false;
    $("saveBtn").textContent = "Simpan Source";
  }
}

async function boot() {
  try {
    await requireAdminSession();
    renderLocked();
    await loadSources();
  } catch (error) {
    console.error("[MJHK TV 4D-A2]", error);
    $("loadState").textContent = safeText(error?.message, "Gagal memuat Dedicated Screens");
  }
}

bindDedicatedUploadUi();
$("editEnabled").addEventListener("change",sendLivePreview);
document.querySelectorAll("[data-close-editor]").forEach(button=>button.addEventListener("click",()=>$("editorDialog").close()));
$("editorDialog").addEventListener("close",()=>{
  ++liveGeneration;liveFrame?.destroy();liveFrame=null;liveSources=null;liveProfile=null;liveUrl=null;
  if(liveObjectUrl)URL.revokeObjectURL(liveObjectUrl);
  liveObjectUrl=null;state.editing=null;state.pendingDedicatedFile=null;state.removeDedicatedMedia=false;
  $("dedicatedImageInput").value="";
});

$("refreshBtn").addEventListener("click", loadSources);
$("editorForm").addEventListener("submit", saveEditor);
void boot();
