
// PHASE4D-A2 SLIDESHOW BOUNDARY HOTFIX
// Slideshow CMS owns only legacy source_type=NULL and source_type=manual.
// dedicated_screen is managed exclusively by Dedicated Screens CMS.
const SLIDESHOW_SOURCE_TYPES = Object.freeze([null, "manual"]);

const db = window.mjhkSupabase;

const CONTENT_TYPES =
  Object.freeze(["image", "text", "image_text"]);

const STORAGE_BUCKET = "tv-content";
const STORAGE_PREFIX = "cms-slideshow";
const PREVIEW_TTL_SECONDS = 3600;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const ALLOWED_IMAGE_TYPES =
  Object.freeze([
    "image/jpeg",
    "image/png",
    "image/webp",
  ]);

const $ = (selector) =>
  document.querySelector(selector);

const state = {
  session: null,
  contents: [],
  editing: null,
  draftBaseline: null,
  deleting: null,
  manualPlaylist: new Map(),
  playlistReady: false,
};

let pendingImageFile = null;
let pendingObjectUrl = null;

async function requireSession() {
  const {
    data: { session },
    error,
  } = await db.auth.getSession();

  if (error) throw error;

  if (!session) {
    location.href = "login.html";
    return null;
  }

  state.session = session;
  $("#adminIdentity").textContent =
    `Login sebagai ${session.user.email}`;

  return session;
}

async function loadContents() {
  setLoading(true);
  hide("#permissionBanner");

  try {
    const { data, error } =
      await db
        .from("tv_content")
        .select(
          "id,title,content_type,source_type,source_id,storage_url,body_text,metadata,status,created_by,created_at,updated_at,storage_bucket,storage_path"
        )
        .in("content_type", CONTENT_TYPES)
        .or("source_type.is.null,source_type.eq.manual")
        .order("updated_at", {
          ascending: false,
        });

    if (error) throw error;

    const slideshowRows = (data ?? []).filter(
      (row) => row.source_type == null || row.source_type === "manual"
    );

    state.contents = await hydratePrivatePreviews(slideshowRows);
    state.manualPlaylist = new Map();
    state.playlistReady = true;
    if (slideshowRows.length) {
      const result = await db.from("tv_playlist_items").select("id,content_id,active,sort_order,device_scope").in("content_id",slideshowRows.map(r=>r.id));
      if (result.error) state.playlistReady = false;
      else for (const row of result.data || []) {
        if (state.manualPlaylist.has(row.content_id)) state.playlistReady=false;
        state.manualPlaylist.set(row.content_id,row);
      }
    }

    renderContents();

    showStatus(
      `Content Library diperbarui ${formatDateTime(new Date().toISOString())}.`,
      "success",
      2200
    );
  } catch (error) {
    console.error(
      "MJHK TV content load failed",
      safeErrorCode(error)
    );

    if (isPermissionError(error)) {
      showPermission(
        "Session valid, tetapi RLS menolak akses ke tv_content/tv-content Storage. Pastikan akun memiliki hak is_mjhk_admin()."
      );
    } else {
      showPermission(
        `Content Library gagal dimuat: ${safeMessage(error)}`
      );
    }
  } finally {
    setLoading(false);
  }
}

async function hydratePrivatePreviews(items) {
  return Promise.all(
    items.map(async (item) => {
      if (
        item.storage_bucket === STORAGE_BUCKET &&
        item.storage_path
      ) {
        const { data, error } =
          await db.storage
            .from(STORAGE_BUCKET)
            .createSignedUrl(
              item.storage_path,
              PREVIEW_TTL_SECONDS
            );

        if (!error && data?.signedUrl) {
          return Object.freeze({
            ...item,
            _preview_url: data.signedUrl,
          });
        }
      }

      return Object.freeze({
        ...item,
        _preview_url:
          normalizedHttpsUrl(
            item.storage_url
          ),
      });
    })
  );
}

function renderContents() {
  const grid = $("#contentGrid");
  grid.replaceChildren();

  const typeFilter =
    $("#typeFilter").value;
  const statusFilter =
    $("#statusFilter").value;

  const filtered =
    state.contents.filter((item) => {
      if (
        typeFilter &&
        item.content_type !== typeFilter
      ) {
        return false;
      }

      if (
        statusFilter &&
        item.status !== statusFilter
      ) {
        return false;
      }

      return true;
    });

  $("#contentSummary").textContent =
    `${filtered.length} dari ${state.contents.length} konten`;

  if (!filtered.length) {
    const empty =
      document.createElement("div");
    empty.className = "empty-card";
    empty.textContent =
      state.contents.length
        ? "Tidak ada konten sesuai filter."
        : "Content Library masih kosong. Klik “+ Konten Baru” untuk membuat draft slideshow pertama.";
    grid.append(empty);
    return;
  }

  for (const item of filtered) {
    grid.append(renderCard(item));
  }
}

function renderCard(item) {
  const card =
    document.createElement("article");
  card.className = "content-card";
  card.tabIndex = 0;
  card.dataset.contentId = item.id;

  const preview =
    document.createElement("div");
  preview.className = "card-preview";
  renderPreview(preview, item);

  const body =
    document.createElement("div");
  body.className = "card-body";

  const head =
    document.createElement("div");
  head.className = "card-head";

  const title =
    document.createElement("strong");
  title.textContent = item.title;

  head.append(
    title,
    badge(
      item.status || "unknown",
      item.status === "draft"
        ? "draft"
        : "neutral"
    )
  );

  const meta =
    document.createElement("div");
  meta.className = "card-meta";
  meta.append(
    badge(item.content_type, "neutral"),
    badge(
      `${durationOf(item)} detik`,
      "neutral"
    )
  );

  if (item.metadata?.fullscreen) {
    meta.append(
      badge("fullscreen", "neutral")
    );
  }

  const foot =
    document.createElement("div");
  foot.className = "card-foot";

  const schedule =
    document.createElement("span");
  schedule.textContent =
    scheduleLabel(item);

  const updated =
    document.createElement("span");
  updated.textContent =
    formatDateTime(item.updated_at);

  foot.append(schedule, updated);
  body.append(head, meta, foot);
  const playlist = state.manualPlaylist.get(item.id);
  if (state.playlistReady && ["draft","published"].includes(item.status)) {
    const controls=document.createElement("div");
    controls.className="manual-pilot-controls";
    controls.addEventListener("click",e=>e.stopPropagation());
    controls.addEventListener("keydown",e=>e.stopPropagation());
    const label=document.createElement("label");
    label.textContent="Urutan pilot ";
    const order=document.createElement("input");
    order.type="number";order.min="1";order.max="9999";order.step="1";
    order.value=String(playlist?.sort_order ?? 300);
    order.setAttribute("aria-label","Urutan tayang pilot");
    label.append(order);
    const button=document.createElement("button");
    button.type="button";button.className="btn "+(playlist?.active ? "light" : "primary");
    button.textContent=playlist?.active ? "Nonaktifkan Pilot" : "Aktifkan Pilot";
    const publishedOwned=item.status==="published" && item.metadata?.pilot_library?.decision==="approved" && item.metadata?.pilot_library?.pilot_code==="MJHK-6A1CCCFD7F842D6F";
    button.disabled= item.status!=="draft" && !publishedOwned;
    const orderButton=document.createElement("button");
    orderButton.type="button";orderButton.className="btn primary";
    orderButton.textContent="Simpan Urutan";
    // A distinct intent: saving order must never toggle playlist activation.
    const canSaveOrder=publishedOwned && playlist?.active===true && playlist.device_scope==="selected";
    orderButton.disabled=!canSaveOrder;
    let busy=false;
    const act=async(enabled,orderOnly=false)=>{
      if(busy)return;
      if (!order.checkValidity()) { order.reportValidity(); return; }
      const sortOrder=Number(order.value);
      if(!Number.isInteger(sortOrder)||sortOrder<1||sortOrder>9999){showStatus("Urutan harus 1–9999.","error");return;}
      if(orderOnly && !canSaveOrder)return;
      if(orderOnly && sortOrder===Number(playlist.sort_order)){
        showStatus("Tidak ada perubahan. Tidak ada antrean baru.","success");
        return;
      }
      const action=orderOnly?"Simpan urutan":enabled?"Aktifkan":"Nonaktifkan";
      if (!confirm(`${action} "${item.title}" khusus MJHK E2E TV A? Perubahan TV masuk antrean otomatis.`)) return;
      busy=true;button.disabled=orderButton.disabled=order.disabled=true;
      try {
        const args={p_content_id:item.id,p_expected_updated_at:item.updated_at,
          p_sort_order:sortOrder,p_confirmation:"MANUAL PILOT MJHK E2E TV A"};
        const {data,error}=orderOnly
          ?await db.rpc("tv_admin_m2b33b2_manual_order",{...args,p_playlist_id:playlist.id,p_expected_sort_order:playlist.sort_order})
          :await db.rpc("tv_admin_m2b33b2_manual_playlist",{...args,p_enabled:enabled});
        if (error) throw error;
        const noChange=data?.changed===false && data.queue===null;
        const changed=data?.changed===true && Boolean(data.queue);
        if(data?.enabled!==enabled||data.content_id!==item.id||(!noChange&&!changed))throw new Error("Konfirmasi RPC tidak sesuai");
        await loadContents();
        showStatus(noChange?"Tidak ada perubahan. Tidak ada antrean baru.":"Playlist tersimpan. Pembaruan TV Pilot masuk antrean otomatis.", "success",5000);
      } catch(error) {
        showStatus("Aksi pilot gagal atau belum terverifikasi: "+safeMessage(error),"error",7000);
      } finally {
        busy=false;button.disabled=item.status!=="draft"&&!publishedOwned;
        orderButton.disabled=!canSaveOrder;order.disabled=false;
      }
    };
    button.addEventListener("click",()=>act(!playlist?.active));
    orderButton.addEventListener("click",()=>act(true,true));
    controls.append(label,button);
    if(canSaveOrder)controls.append(orderButton);
    const info=document.createElement("small");
    info.textContent=playlist?.active?"AKTIF di CMS · cek status revision":item.status==="published"?"NONAKTIF · media revision dipertahankan":"Draft · belum tayang";
    controls.append(info);body.append(controls);
  }
  card.append(preview, body);

  card.addEventListener(
    "click",
    () => openEditor(item)
  );

  card.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        openEditor(item);
      }
    }
  );

  return card;
}

function renderPreview(parent, item) {
  if (
    item.content_type === "image" ||
    item.content_type === "image_text"
  ) {
    const imageUrl =
      item._preview_url ||
      normalizedHttpsUrl(
        item.storage_url
      );

    if (imageUrl) {
      const image =
        document.createElement("img");
      image.src = imageUrl;
      image.alt =
        item.metadata?.alt_text ||
        item.title ||
        "Preview image";
      image.loading = "lazy";
      image.addEventListener(
        "error",
        () => {
          image.remove();
          appendPreviewPlaceholder(
            parent,
            "Preview gambar tidak tersedia"
          );
        },
        { once: true }
      );
      parent.append(image);

      if (
        item.content_type === "image"
      ) {
        return;
      }
    }
  }

  if (
    item.content_type === "text" ||
    item.content_type === "image_text"
  ) {
    const box =
      document.createElement("div");
    box.className = "preview-text";

    const heading =
      document.createElement("strong");
    heading.textContent =
      item.metadata?.heading ||
      item.title;

    const text =
      document.createElement("span");
    text.textContent =
      item.body_text ||
      item.metadata?.body ||
      "Tidak ada body text.";

    box.append(heading, text);
    parent.append(box);
    return;
  }

  appendPreviewPlaceholder(
    parent,
    "Preview belum tersedia"
  );
}

function appendPreviewPlaceholder(
  parent,
  message
) {
  const node =
    document.createElement("span");
  node.className =
    "preview-placeholder";
  node.textContent = message;
  parent.append(node);
}

function bindUploadUx() {
  const zone = $("#uploadZone");
  const input = $("#imageFileInput");
  const replace = $("#replaceImageBtn");

  if (!zone || !input) return;

  const choose = () => input.click();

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

  zone.addEventListener("dragleave", () => {
    zone.classList.remove("dragover");
  });

  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("dragover");

    const file =
      event.dataTransfer?.files?.[0];

    if (file) {
      acceptImageFile(file);
    }
  });

  input.addEventListener("change", () => {
    const file = input.files?.[0];

    if (file) {
      acceptImageFile(file);
    }
  });

  replace?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    choose();
  });
}

function acceptImageFile(file) {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    showFormError(
      "Format gambar harus JPG, PNG, atau WebP."
    );
    return;
  }

  if (file.size > MAX_IMAGE_BYTES) {
    showFormError(
      "Ukuran gambar maksimal 10 MB."
    );
    return;
  }

  pendingImageFile = file;
  $("#pendingImageFileName").value =
    file.name;

  if (pendingObjectUrl) {
    URL.revokeObjectURL(
      pendingObjectUrl
    );
  }

  pendingObjectUrl =
    URL.createObjectURL(file);

  $("#uploadPreviewImage").src =
    pendingObjectUrl;
  $("#uploadFileName").textContent =
    file.name;
  $("#uploadFileMeta").textContent =
    `${formatBytes(file.size)} • ${file.type}`;

  $("#uploadEmptyState")
    .classList.add("hidden");

  $("#uploadPreview")
    .classList.remove("hidden");

  hide("#formError");
}

function hydrateUploadPreview(item) {
  resetPendingImage();

  const currentUrl =
    item?._preview_url ||
    normalizedHttpsUrl(
      item?.storage_url
    );

  if (currentUrl) {
    $("#uploadPreviewImage").src =
      currentUrl;
    $("#uploadFileName").textContent =
      item?.title ||
      "Gambar tersimpan";
    $("#uploadFileMeta").textContent =
      item?.storage_path
        ? `Private Storage • ${item.storage_path}`
        : "Media existing";
    $("#uploadEmptyState")
      .classList.add("hidden");
    $("#uploadPreview")
      .classList.remove("hidden");
  } else {
    $("#uploadPreviewImage")
      .removeAttribute("src");
    $("#uploadFileName").textContent =
      "—";
    $("#uploadFileMeta").textContent =
      "—";
    $("#uploadPreview")
      .classList.add("hidden");
    $("#uploadEmptyState")
      .classList.remove("hidden");
  }
}

function resetPendingImage() {
  pendingImageFile = null;

  const fileInput =
    $("#imageFileInput");

  if (fileInput) {
    fileInput.value = "";
  }

  if (pendingObjectUrl) {
    URL.revokeObjectURL(
      pendingObjectUrl
    );
    pendingObjectUrl = null;
  }
}

function openEditor(item = null) {
  if (item && item.status !== "draft") {
    showStatus("Konten published terkunci untuk menjaga media revision. Nonaktifkan melalui kartu atau buat draft baru.","error",5000);
    return;
  }
  state.editing = item;
  state.draftBaseline = null;

  $("#editorTitle").textContent =
    item ? "Edit Draft" : "Konten Baru";

  $("#contentId").value =
    item?.id || "";
  $("#manualOrderInput").value="300";
  $("#titleInput").value =
    item?.title || "";
  $("#contentTypeInput").value =
    item?.content_type || "image";
  $("#durationInput").value =
    durationOf(item) || 15;
  $("#headingInput").value =
    item?.metadata?.heading || "";
  $("#bodyInput").value =
    item?.body_text ||
    item?.metadata?.body ||
    "";
  $("#altTextInput").value =
    item?.metadata?.alt_text || "";
  $("#fullscreenInput").checked =
    Boolean(item?.metadata?.fullscreen);
  $("#alwaysShowInput").checked =
    item?.metadata?.always_show !== false;

  $("#startsAtInput").value =
    toLocalDateTime(
      item?.metadata?.starts_at
    );

  $("#endsAtInput").value =
    toLocalDateTime(
      item?.metadata?.ends_at
    );

  hydrateUploadPreview(item);
  // Compare normalized form values, not raw metadata (legacy defaults,
  // minute-precision date inputs, and optional alt text can differ).
  if(item){
    try { state.draftBaseline=JSON.stringify(buildContentPayload()); }
    catch { /* Invalid legacy drafts must still pass normal validation. */ }
  }

  $("#deleteBtn").classList.toggle(
    "hidden",
    !item
  );

  hide("#formError");
  syncEditorVisibility();
  $("#editorDialog").showModal();
}

function syncEditorVisibility() {
  const type =
    $("#contentTypeInput").value;

  const needsImage =
    type === "image" ||
    type === "image_text";

  const needsText =
    type === "text" ||
    type === "image_text";

  document
    .querySelectorAll(".media-field")
    .forEach((node) =>
      node.classList.toggle(
        "hidden",
        !needsImage
      )
    );

  document
    .querySelectorAll(".image-alt-field")
    .forEach((node) =>
      node.classList.toggle(
        "hidden",
        !needsImage
      )
    );

  document
    .querySelectorAll(".text-field")
    .forEach((node) =>
      node.classList.toggle(
        "hidden",
        !needsText
      )
    );
}

async function saveEditor(event) {
  event.preventDefault();
  hide("#formError");

  let basePayload;

  try {
    basePayload =
      buildContentPayload();
  } catch (error) {
    showFormError(error.message);
    return;
  }

  const publish=event.submitter?.id==="saveAndActivateBtn";
  if($("#saveBtn").disabled||$("#saveAndActivateBtn").disabled)return;
  const imageNeeded=basePayload.content_type!=="text";
  if(!publish && state.editing && state.draftBaseline!==null
     && (!imageNeeded||!pendingImageFile) && JSON.stringify(basePayload)===state.draftBaseline){
    $("#editorDialog").close();
    state.editing=null;
    state.draftBaseline=null;
    resetPendingImage();
    showStatus("Tidak ada perubahan. Tidak ada antrean baru.","success");
    return;
  }
  const saveButton = publish?$("#saveAndActivateBtn"):$("#saveBtn");
  $("#saveBtn").disabled=$("#saveAndActivateBtn").disabled=true;
  saveButton.disabled = true;
  saveButton.textContent =
    "Menyimpan...";

  let uploadedPath = null;

  try {
    const needsImage =
      basePayload.content_type === "image" ||
      basePayload.content_type === "image_text";

    let storageFields = {
      storage_bucket:
        needsImage
          ? state.editing?.storage_bucket || null
          : null,
      storage_path:
        needsImage
          ? state.editing?.storage_path || null
          : null,
      storage_url: null,
    };

    if (
      needsImage &&
      pendingImageFile
    ) {
      uploadedPath =
        await uploadPendingImage(
          pendingImageFile
        );

      storageFields = {
        storage_bucket:
          STORAGE_BUCKET,
        storage_path:
          uploadedPath,
        storage_url: null,
      };
    }

    if (
      needsImage &&
      !storageFields.storage_path
    ) {
      throw new Error(
        "Pilih gambar untuk diupload."
      );
    }

    const payload = {
      ...basePayload,
      ...storageFields,
    };

    let result;

    if(publish){
      const order=Number($("#manualOrderInput").value);
      if(!Number.isInteger(order)||order<1||order>9999)throw Error("Urutan harus 1–9999.");
      result=await db.rpc("tv_admin_m2b33b2_manual_save",{
        p_id:state.editing?.id||null,p_expected_updated_at:state.editing?.updated_at||null,p_payload:payload,p_sort_order:order
      });
      if(!result.error&&(result.data?.enabled!==true||!result.data.queue))throw Error("Simpan belum terverifikasi. Refresh terlebih dahulu.");
    } else if (state.editing) {
      result=await db.rpc("tv_admin_m2b33b2_manual_draft_edit",{
        p_id:state.editing.id,p_expected_updated_at:state.editing.updated_at,p_payload:payload
      });
      if(!result.error&&(result.data?.saved!==true||result.data.content_id!==state.editing.id
          ||typeof result.data.changed!=="boolean"||result.data.queue!==null))
        throw Error("Simpan draft belum terverifikasi. Refresh terlebih dahulu.");
    } else {
      result =
        await db
          .from("tv_content")
          .insert(payload)
          .select(
            "id,title,content_type,status,storage_bucket,storage_path,updated_at"
          )
          .single();
    }

    if (result.error) {
      throw result.error;
    }
    const noChange=!publish && Boolean(state.editing) && result.data?.changed===false;
    const edited=Boolean(state.editing);

    $("#editorDialog").close();

    state.editing = null;
    state.draftBaseline = null;
    resetPendingImage();

    await loadContents();
    showStatus(publish?"Tersimpan. Pembaruan TV Pilot masuk antrean otomatis."
      :noChange?"Tidak ada perubahan. Tidak ada antrean baru."
      :edited?"Draft berhasil diperbarui. Tidak ada antrean baru.":"Draft berhasil dibuat. Tidak ada antrean baru.",
      "success",5000);
  } catch (error) {
    // Do not delete a newly uploaded object after an uncertain RPC response.

    console.error(
      "MJHK TV content save failed",
      safeErrorCode(error)
    );

    showFormError(
      safeMessage(error)
    );
  } finally {
    $("#saveBtn").disabled=$("#saveAndActivateBtn").disabled=false;
    saveButton.textContent=publish?"Simpan & Tayang Pilot":"Simpan Draft";
  }
}

async function uploadPendingImage(file) {
  if (!state.session?.user?.id) {
    throw new Error(
      "Session admin tidak tersedia."
    );
  }

  const extension =
    extensionForMime(file.type);

  const path = [
    STORAGE_PREFIX,
    state.session.user.id,
    `${Date.now()}-${crypto.randomUUID()}.${extension}`,
  ].join("/");

  const { error } =
    await db.storage
      .from(STORAGE_BUCKET)
      .upload(
        path,
        file,
        {
          cacheControl: "3600",
          upsert: false,
          contentType: file.type,
        }
      );

  if (error) throw error;

  return path;
}

function buildContentPayload() {
  const title =
    $("#titleInput").value.trim();

  const contentType =
    $("#contentTypeInput").value;

  const duration =
    Number.parseInt(
      $("#durationInput").value,
      10
    );

  if (!title) {
    throw new Error(
      "Judul wajib diisi."
    );
  }

  if (
    !CONTENT_TYPES.includes(
      contentType
    )
  ) {
    throw new Error(
      "Tipe konten tidak valid."
    );
  }

  if (
    !Number.isInteger(duration) ||
    duration < 3 ||
    duration > 300
  ) {
    throw new Error(
      "Durasi harus 3–300 detik."
    );
  }

  const startsAt =
    fromLocalDateTime(
      $("#startsAtInput").value
    );

  const endsAt =
    fromLocalDateTime(
      $("#endsAtInput").value
    );

  if (
    startsAt &&
    endsAt &&
    new Date(endsAt) <=
      new Date(startsAt)
  ) {
    throw new Error(
      "Selesai tayang harus setelah mulai tayang."
    );
  }

  const imageRequired =
    contentType === "image" ||
    contentType === "image_text";

  const textRequired =
    contentType === "text" ||
    contentType === "image_text";

  const heading =
    $("#headingInput").value.trim();

  const body =
    $("#bodyInput").value.trim();

  if (
    textRequired &&
    !heading
  ) {
    throw new Error(
      "Heading wajib untuk tipe text/image_text."
    );
  }

  if (
    textRequired &&
    !body
  ) {
    throw new Error(
      "Body wajib untuk tipe text/image_text."
    );
  }

  if (
    imageRequired &&
    !pendingImageFile &&
    !state.editing?.storage_path
  ) {
    throw new Error(
      "Pilih gambar untuk diupload."
    );
  }

  const metadata = {
    duration_seconds: duration,
    fullscreen:
      $("#fullscreenInput").checked,
    always_show:
      $("#alwaysShowInput").checked,
    starts_at: startsAt,
    ends_at: endsAt,
  };

  if (imageRequired) {
    metadata.alt_text =
      $("#altTextInput").value.trim() ||
      title;
  }

  if (textRequired) {
    metadata.heading = heading;
    metadata.body = body;
  }

  return {
    title,
    content_type: contentType,
    body_text:
      textRequired ? body : null,
    metadata,
    status: "draft",
  };
}

function requestDelete() {
  if (!state.editing) return;

  state.deleting =
    state.editing;

  $("#deleteMessage").textContent =
    `“${state.editing.title}” akan dihapus permanen dari draft Content Library.`;

  $("#deleteDialog").showModal();
}

async function confirmDelete() {
  if (!state.deleting) return;

  const button =
    $("#confirmDeleteBtn");
  button.disabled = true;
  button.textContent =
    "Menghapus...";

  try {
    const { error } =
      await db
        .from("tv_content")
        .delete()
        .eq(
          "id",
          state.deleting.id
        )
        .or("source_type.is.null,source_type.eq.manual")
      .eq("status","draft").select("id").single();

    if (error) throw error;

    $("#deleteDialog").close();
    $("#editorDialog").close();

    showStatus(
      "Draft berhasil dihapus.",
      "success",
      2600
    );

    state.editing = null;
    state.deleting = null;
    resetPendingImage();

    await loadContents();
  } catch (error) {
    console.error(
      "MJHK TV content delete failed",
      safeErrorCode(error)
    );

    $("#deleteDialog").close();
    showFormError(
      `Gagal menghapus: ${safeMessage(error)}`
    );
  } finally {
    button.disabled = false;
    button.textContent =
      "Ya, Hapus";
  }
}

function extensionForMime(type) {
  if (type === "image/png") {
    return "png";
  }

  if (type === "image/webp") {
    return "webp";
  }

  return "jpg";
}

function durationOf(item) {
  const value =
    item?.metadata?.duration_seconds;

  return Number.isInteger(value)
    ? value
    : 15;
}

function scheduleLabel(item) {
  const start =
    item?.metadata?.starts_at;
  const end =
    item?.metadata?.ends_at;

  if (!start && !end) {
    return "Tanpa jadwal";
  }

  if (start && end) {
    return `${formatDateTime(start)} → ${formatDateTime(end)}`;
  }

  if (start) {
    return `Mulai ${formatDateTime(start)}`;
  }

  return `Sampai ${formatDateTime(end)}`;
}

function normalizedHttpsUrl(value) {
  const text =
    String(value || "").trim();

  if (!text) return null;

  try {
    const url = new URL(text);

    return url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function toLocalDateTime(value) {
  if (!value) return "";

  const date =
    new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const pad = (number) =>
    String(number).padStart(2, "0");

  return [
    date.getFullYear(),
    "-",
    pad(date.getMonth() + 1),
    "-",
    pad(date.getDate()),
    "T",
    pad(date.getHours()),
    ":",
    pad(date.getMinutes()),
  ].join("");
}

function fromLocalDateTime(value) {
  if (!value) return null;

  const date =
    new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error(
      "Format tanggal/jam tidak valid."
    );
  }

  return date.toISOString();
}

function badge(label, className) {
  const node =
    document.createElement("span");
  node.className =
    `badge ${className || "neutral"}`;
  node.textContent =
    String(label || "unknown");
  return node;
}

function showStatus(
  message,
  type = "",
  timeout = 0
) {
  const banner =
    $("#statusBanner");

  banner.textContent = message;
  banner.className = "banner";

  if (type) {
    banner.classList.add(type);
  }

  banner.classList.remove("hidden");

  if (timeout > 0) {
    window.setTimeout(
      () =>
        banner.classList.add(
          "hidden"
        ),
      timeout
    );
  }
}

function showPermission(message) {
  const banner =
    $("#permissionBanner");
  banner.textContent = message;
  banner.classList.remove("hidden");
}

function showFormError(message) {
  const node =
    $("#formError");
  node.textContent = message;
  node.classList.remove("hidden");
}

function hide(selector) {
  $(selector)?.classList.add(
    "hidden"
  );
}

function setLoading(loading) {
  const refresh =
    $("#refreshBtn");
  const create =
    $("#newBtn");

  refresh.disabled = loading;
  create.disabled = loading;

  refresh.textContent =
    loading
      ? "Memuat..."
      : "Refresh";
}

function formatDateTime(value) {
  if (!value) return "—";

  const date =
    new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return new Intl.DateTimeFormat(
    "id-ID",
    {
      dateStyle: "medium",
      timeStyle: "short",
    }
  ).format(date);
}

function formatBytes(bytes) {
  if (
    !Number.isFinite(bytes) ||
    bytes < 0
  ) {
    return "—";
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isPermissionError(error) {
  const code =
    String(error?.code || "")
      .toUpperCase();

  const message =
    String(error?.message || "")
      .toLowerCase();

  return (
    code === "42501" ||
    code === "PGRST301" ||
    message.includes(
      "permission denied"
    ) ||
    message.includes(
      "row-level security"
    )
  );
}

function safeMessage(error) {
  return String(
    error?.message ||
    "unknown_error"
  )
    .replace(
      /Bearer\s+\S+/gi,
      "Bearer [redacted]"
    )
    .slice(0, 300);
}

function safeErrorCode(error) {
  return String(
    error?.code ||
    error?.name ||
    "content_error"
  )
    .replace(
      /[^a-zA-Z0-9_-]/g,
      "_"
    )
    .slice(0, 80);
}

$("#refreshBtn").addEventListener(
  "click",
  () => void loadContents()
);

$("#newBtn").addEventListener(
  "click",
  () => openEditor()
);

$("#contentTypeInput")
  .addEventListener(
    "change",
    syncEditorVisibility
  );

$("#editorForm").addEventListener(
  "submit",
  saveEditor
);

$("#closeEditorBtn")
  .addEventListener(
    "click",
    () =>
      $("#editorDialog").close()
  );

$("#cancelBtn").addEventListener(
  "click",
  () =>
    $("#editorDialog").close()
);

$("#deleteBtn").addEventListener(
  "click",
  requestDelete
);

$("#cancelDeleteBtn")
  .addEventListener(
    "click",
    () => {
      state.deleting = null;
      $("#deleteDialog").close();
    }
  );

$("#confirmDeleteBtn")
  .addEventListener(
    "click",
    () =>
      void confirmDelete()
  );

$("#typeFilter").addEventListener(
  "change",
  renderContents
);

$("#statusFilter").addEventListener(
  "change",
  renderContents
);

(async () => {
  bindUploadUx();

  try {
    const session =
      await requireSession();

    if (session) {
      await loadContents();
    }
  } catch (error) {
    showPermission(
      `Gagal memuat sesi admin: ${safeMessage(error)}`
    );
  }
})();
