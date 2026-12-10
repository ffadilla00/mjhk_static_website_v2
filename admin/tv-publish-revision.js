/* MJHK TV Phase 4F-B1 — READ ONLY. No data mutations or publish calls. */
(() => {
  "use strict";
  const PILOT_CODE = "MJHK-6A1CCCFD7F842D6F";
  const $ = (id) => document.getElementById(id);
  const db = window.mjhkSupabase;
  const state = { devices: [], revisions: [], publicationState: null, busy: false };

  function showStatus(message, error = false) {
    const node = $("status");
    node.hidden = !message;
    node.textContent = message || "";
    node.classList.toggle("error", error);
  }

  function safe(value, fallback = "—") {
    if (value === null || value === undefined || value === "") return fallback;
    return String(value);
  }

  function fmtDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "—";
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function makeCell(value, smallValue = null) {
    const td = document.createElement("td");
    td.textContent = safe(value);
    if (smallValue !== null) {
      const el = document.createElement("small");
      el.textContent = safe(smallValue);
      td.append(el);
    }
    return td;
  }

  function badge(label, category = "") {
    const td = document.createElement("td");
    const node = document.createElement("span");
    node.className = `pub-flag ${category}`;
    node.textContent = label;
    td.append(node);
    return td;
  }

  function revisionText(id) {
    if (!id) return "—";
    const revision = state.revisions.find((r) => r.id === id);
    return revision ? `rev ${revision.revision_number}` : `ID ${id.slice(0, 8)}…`;
  }

  function renderSummary() {
    const active = state.publicationState?.active_revision_id ?? null;
    $("globalRevision").textContent = revisionText(active);
    $("globalNote").textContent = active ? "Global revision tersedia" : "Belum ada global active";
    const pilot = state.devices.find((item) => item.device_code === PILOT_CODE);
    $("pilotDesired").textContent = revisionText(pilot?.desired_revision_id);
    $("pilotApplied").textContent = revisionText(pilot?.applied_revision_id);
    const hasDesired = Boolean(pilot?.desired_revision_id);
    const inSync = hasDesired && pilot.desired_revision_id === pilot.applied_revision_id;
    $("pilotSync").textContent = inSync ? "SYNCED" : hasDesired ? "PENDING" : "NO REV";
    $("pilotSyncNote").textContent = pilot ? safe(pilot.network_status, "unknown").toUpperCase() : "Pilot tidak ditemukan";
  }

  function renderDevices() {
    const body = $("deviceRows");
    body.replaceChildren();
    const sorted = [...state.devices].sort((a, b) => {
      if (a.device_code === PILOT_CODE) return -1;
      if (b.device_code === PILOT_CODE) return 1;
      return safe(a.name).localeCompare(safe(b.name), "id");
    });
    $("devicesCount").textContent = `${sorted.length} perangkat`;
    if (!sorted.length) {
      const row = document.createElement("tr");
      const cell = makeCell("Belum ada device yang dapat ditampilkan.");
      cell.colSpan = 5;row.append(cell);body.append(row);return;
    }
    for (const d of sorted) {
      const row = document.createElement("tr");
      const name = d.device_code === PILOT_CODE ? `${safe(d.name)} · PILOT` : safe(d.name);
      row.append(makeCell(name,d.device_code),
        badge(d.enabled === false ? "DISABLED" : safe(d.network_status, "UNKNOWN").toUpperCase(), d.enabled === false ? "bad" : d.network_status === "online" ? "ok" : "warn"),
        makeCell(revisionText(d.desired_revision_id)),
        makeCell(revisionText(d.applied_revision_id)));
      const synced = d.desired_revision_id && d.desired_revision_id === d.applied_revision_id;
      const pending = d.desired_revision_id && d.desired_revision_id !== d.applied_revision_id;
      row.append(badge(synced ? "SYNCED" : pending ? "PENDING" : "NO REV", synced ? "ok" : pending ? "warn" : ""));
      body.append(row);
    }
  }

  function renderHistory() {
    const body = $("revisionRows");body.replaceChildren();
    if (!state.revisions.length) {
      const row = document.createElement("tr");const td=makeCell("Belum ada revision.");td.colSpan=5;row.append(td);body.append(row);return;
    }
    for (const r of state.revisions) {
      const summary = r.change_summary && typeof r.change_summary === "object" && !Array.isArray(r.change_summary) ? r.change_summary : {};
      const mode = summary.mode === "pilot" ? "Pilot" : summary.is_global_publication === true ? "Global" : "Legacy / Unknown";
      const row = document.createElement("tr");
      row.append(makeCell(`rev ${r.revision_number}`),badge(safe(r.status).toUpperCase(),r.status==="published"?"ok":""),makeCell(mode),makeCell(fmtDate(r.created_at)),makeCell(safe(r.id).slice(0, 8)+"…"));
      body.append(row);
    }
  }

  async function requireSession() {
    if (!db) throw new Error("supabase_client_unavailable");
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (!data.session) { window.location.href = "login.html";throw new Error("admin_session_required"); }
    $("sessionLabel").textContent = `Login sebagai ${safe(data.session.user.email,"admin")}`;
  }

  async function loadReadOnlyData() {
    if (state.busy) return;
    state.busy = true;
    $("refreshBtn").disabled = true;
    showStatus("");
    try {
      const responses = await Promise.all([
        db.from("tv_devices")
          .select("id,name,device_code,enabled,paired_at,network_status,desired_revision_id,applied_revision_id")
          .order("name", { ascending: true }),
        db.from("tv_config_revisions")
          .select("id,revision_number,status,created_at,change_summary")
          .order("revision_number", { ascending: false }).limit(20),
        db.from("tv_publication_state")
          .select("active_revision_id").eq("id", 1).maybeSingle(),
      ]);
      if (responses[0].error) throw responses[0].error;
      if (responses[1].error) throw responses[1].error;
      state.devices = responses[0].data || [];
      state.revisions = responses[1].data || [];
      state.publicationState = responses[2].error ? null : responses[2].data;
      renderDevices();renderHistory();renderSummary();
      if (responses[2].error) showStatus("Device dan revision berhasil dimuat, tetapi global publication state tidak dapat dibaca: " + safe(responses[2].error.message),true);
    } catch (error) {
      showStatus(`Gagal membaca data Supabase: ${safe(error?.message,"unknown_error")}`,true);
    } finally {
      state.busy = false;
      $("refreshBtn").disabled = false;
    }
  }

  function renderList(element, items, emptyText) {
    element.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    for (const value of values.length ? values : [emptyText]) {
      const li = document.createElement("li");li.textContent = String(value);element.append(li);
    }
  }

  function renderPreflight(report) {
    $("preflightPanel").hidden = false;
    const ready = report?.ready === true;
    const status = $("preflightStatus");
    status.textContent = ready ? "READY TO PILOT" : "PREFLIGHT BLOCKED";
    status.className = ready ? "good" : "bad";
    $("preflightMode").textContent = safe(report?.mode);
    renderList($("preflightErrors"),report?.errors,"Tidak ada error");
    renderList($("preflightWarnings"),report?.warnings,"Tidak ada warning");
    const counts = $("preflightCounts");counts.replaceChildren();
    for (const [key, value] of Object.entries(report?.counts || {})) {
      const span=document.createElement("span");span.textContent=`${key}: ${safe(value)}`;counts.append(span);
    }
  }

  async function runPreflight() {
    const btn = $("preflightBtn");btn.disabled = true;
    showStatus("");
    try {
      // Only existing read-only RPC is invoked here. 4F-B2 will add publish controls.
      const {data,error} = await db.rpc("tv_admin_pilot_preflight",{
        p_device_code: PILOT_CODE,
        p_allow_empty_playlist: $("emptyPlaylistCheck").checked
      });
      if (error) throw error;
      renderPreflight(data);
      showStatus(data?.ready ? "Preflight selesai: READY. Publish masih dinonaktifkan pada 4F-B1." : "Preflight selesai. Ada blocker yang perlu diselesaikan.",false);
    } catch(error) {
      showStatus(`Preflight gagal: ${safe(error?.message,"unknown_error")}`,true);
    } finally {btn.disabled = false;}
  }

  $("refreshBtn").addEventListener("click",loadReadOnlyData);
  $("preflightBtn").addEventListener("click",runPreflight);

  (async()=>{
    try {await requireSession();await loadReadOnlyData();}
    catch(error) {showStatus(`Gagal memuat halaman: ${safe(error?.message,"unknown_error")}`,true);}
  })();
})();
