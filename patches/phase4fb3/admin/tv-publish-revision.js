/* MJHK TV Phase 4F-B2 / Phase 4F-B3 — Pilot publish with atomic Sync Now. Global publishing forbidden. */
(() => {
  "use strict";
  const PILOT_CODE = "MJHK-6A1CCCFD7F842D6F";
  const PILOT_NAME = "MJHK E2E TV A";
  const UI_CONFIRM_PHRASE = "PUBLISH MJHK E2E TV A";
  const SERVER_CONFIRM_PHRASE = "PILOT MJHK E2E TV A";
  const MONITOR_INTERVAL_MS = 10000;
  const MAX_MONITOR_CHECKS = 36;
  const $ = (id) => document.getElementById(id);
  const db = window.mjhkSupabase;
  const state = {
    devices: [], revisions: [], publicationState: null, busy: false,
    preflightReady: false, preflightReport: null, preflightBaseline: null,
    publishing: false, preflightBusy: false, pilotConfirmOpen: false, monitorId: null,
    monitorBusy: false, monitorChecks: 0, expectedRevisionId: null,
    monitorBaseline: null, sessionReady: false,
    syncBusy: false, commandBusy: false, latestSyncCommand: null,
    syncOperationMessage: "", syncOperationKind: ""
  };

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

  function pilotFrom(devices = state.devices) {
    return devices.find((d) => d.device_code === PILOT_CODE);
  }

  // Fingerprint only revision assignments and eligibility. Network can change
  // between reads and must not invalidate the baseline by itself.
  function revisionFingerprint(devices) {
    return JSON.stringify([...devices].map((d) => ({
      device_code: d.device_code,
      desired: d.desired_revision_id ?? null,
      applied: d.applied_revision_id ?? null,
      enabled: d.enabled === true,
      paired_at: d.paired_at ?? null
    })).sort((a,b)=>a.device_code.localeCompare(b.device_code)));
  }

  function progress(message, kind = "") {
    const node = $("publishProgress");
    node.hidden = !message;
    node.textContent = message || "";
    node.className = `pub-progress ${kind}`.trim();
  }

  function canPilotPublish() {
    const p = pilotFrom();
    return state.sessionReady && !state.busy && !state.publishing && !state.expectedRevisionId &&
      state.preflightReady && p?.enabled === true && Boolean(p?.paired_at) &&
      p?.network_status === "online" &&
      (p.desired_revision_id ?? null) === (p.applied_revision_id ?? null);
  }

  function pilotNeedsSync(p = pilotFrom()) {
    return Boolean(p?.desired_revision_id) &&
      p.desired_revision_id !== p.applied_revision_id;
  }

  function activeSyncCommand() {
    const cmd = state.latestSyncCommand;
    return Boolean(cmd && ["pending", "delivered"].includes(cmd.status) &&
      Number.isFinite(Date.parse(cmd.expires_at)) && Date.parse(cmd.expires_at) > Date.now());
  }

  function renderSyncStatus() {
    const p = pilotFrom();
    const cmd = state.latestSyncCommand;
    const pending = pilotNeedsSync(p);
    $("syncRevisionState").textContent = !p?.desired_revision_id ? "NO REV" :
      pending ? `PENDING · ${revisionText(p.desired_revision_id)}` :
      `ACK VERIFIED · ${revisionText(p.applied_revision_id)}`;
    if (!cmd) {
      $("syncCommandState").textContent = "Belum ada metadata Sync Now yang dimuat";
    } else {
      const expired = activeSyncCommand() ? "" :
        ["pending", "delivered"].includes(cmd.status) && Date.parse(cmd.expires_at) <= Date.now() ? " · EXPIRED" : "";
      $("syncCommandState").textContent =
        `Sync Now terakhir: ${safe(cmd.status).toUpperCase()}${expired} · ${fmtDate(cmd.created_at)} · ${safe(cmd.id).slice(0, 8)}…`;
    }
    $("syncOperationStatus").textContent = state.syncOperationMessage ||
      (pending ? "Revision belum ACK. Jika command tidak aktif, gunakan Retry Sync tanpa publish ulang." :
        "Revision sudah sinkron atau belum ditugaskan.");
    $("syncOperationStatus").className = `pub-progress ${state.syncOperationKind}`.trim();
  }

  async function refreshSyncCommand() {
    if (state.commandBusy) return;
    const pilot = pilotFrom();
    if (!pilot?.id) {state.latestSyncCommand = null;renderSyncStatus();setControlState();return;}
    state.commandBusy = true;
    try {
      const {data,error} = await db.from("tv_device_commands")
        .select("id,command_type,status,created_at,expires_at,error_message")
        .eq("device_id",pilot.id).eq("command_type","sync_now")
        .order("created_at",{ascending:false}).limit(1);
      if (error) throw error;
      state.latestSyncCommand = Array.isArray(data) && data.length ? data[0] : null;
    } catch(error) {
      // Command monitoring failures must never be mistaken for ACK failures.
      state.syncOperationMessage = `Status command belum terbaca: ${safe(error?.message)}. ACK tetap diverifikasi melalui revision pointer.`;
      state.syncOperationKind = "warn";
    } finally {state.commandBusy = false;renderSyncStatus();setControlState();}
  }

  async function queuePilotSync(expectedRevisionId, origin) {
    // Independent guard: two rapid clicks in the same page cannot enqueue twice.
    if (state.syncBusy) return null;
    state.syncBusy = true;
    setControlState();
    try {
      if (typeof expectedRevisionId !== "string" || !expectedRevisionId) throw new Error("EXPECTED_REVISION_REQUIRED");
      const current = await readSafetyState();
      const p = pilotFrom(current.devices);
      if (!p || p.name !== PILOT_NAME || p.enabled !== true || !p.paired_at ||
          p.desired_revision_id !== expectedRevisionId) throw new Error("PILOT_REVISION_CHANGED");
      if (p.applied_revision_id === expectedRevisionId) {
        state.syncOperationMessage = "ACK sudah tercatat. Tidak perlu mengirim Sync Now.";
        state.syncOperationKind = "";
        return {queue_state:"already_synced"};
      }
      if (origin === "retry" &&
          current.global !== (state.publicationState?.active_revision_id ?? null)) {
        throw new Error("GLOBAL_ACTIVE_CHANGED_RELOAD_REQUIRED");
      }
      const {data,error} = await db.rpc("tv_admin_queue_pilot_sync_now",{
        p_device_code:PILOT_CODE,
        p_expected_revision_id:expectedRevisionId
      });
      if (error) throw error;
      if (data?.target_device_code !== PILOT_CODE ||
          data?.desired_revision_id !== expectedRevisionId ||
          !["queued","reused","already_synced"].includes(data?.queue_state) ||
          data?.global_active_unchanged !== true ||
          data?.other_devices_unchanged !== true) {
        throw new Error("SYNC_QUEUE_RESPONSE_UNEXPECTED_CHECK_DB");
      }
      state.syncOperationMessage = data.queue_state === "queued" ?
        `Sync Now otomatis diantrekan untuk ${revisionText(expectedRevisionId)}. Menunggu player dan ACK.` :
        data.queue_state === "reused" ?
          `Command Sync Now aktif sudah ada dan dipakai ulang untuk ${revisionText(expectedRevisionId)}.` :
          "Revision sudah ACK. Tidak perlu command baru.";
      state.syncOperationKind = data.queue_state === "already_synced" ? "" : "warn";
      await refreshSyncCommand();
      return data;
    } catch (error) {
      // Publishing may have succeeded. Never publish again as a recovery for queue failures.
      state.syncOperationMessage = `Sync Now belum terkonfirmasi: ${safe(error?.message)}. Revision tetap ada. Retry Sync untuk revision yang sama.`;
      state.syncOperationKind = "bad";
      renderSyncStatus();
      return null;
    } finally {state.syncBusy = false;setControlState();renderSyncStatus();}
  }

  async function retrySync() {
    if (state.syncBusy || state.publishing || state.busy) return;
    const current = pilotFrom();
    if (!pilotNeedsSync(current) || activeSyncCommand()) return;
    const expected = current.desired_revision_id;
    await queuePilotSync(expected,"retry");
    await loadReadOnlyData({keepPreflight:true});
    // Retry changes no revision pointer. Continue existing monitor or resume after timeout/page reload.
    if (!state.expectedRevisionId && pilotNeedsSync() && pilotFrom()?.desired_revision_id === expected) {
      const current = await readSafetyState();
      beginMonitoring({revision_id: expected,revision_number: revisionText(expected)},current);
    }
  }

  function setControlState() {
    $("publishPilotBtn").disabled = !canPilotPublish();
    $("preflightBtn").disabled = state.busy || state.preflightBusy || state.publishing || Boolean(state.expectedRevisionId);
    $("refreshBtn").disabled = state.busy || state.publishing;
    const summary = $("publishSummary").value.trim();
    $("confirmPublishBtn").disabled = !state.pilotConfirmOpen || !canPilotPublish() ||
      summary.length < 12 || summary.length > 180 ||
      $("publishPhrase").value !== UI_CONFIRM_PHRASE;
    $("cancelPublishBtn").disabled = state.publishing;
    const current = pilotFrom();
    $("retrySyncBtn").disabled = !state.sessionReady || state.busy ||
      state.publishing || state.syncBusy || state.commandBusy ||
      current?.enabled !== true || !current?.paired_at ||
      !pilotNeedsSync(current) || activeSyncCommand();
    $("refreshSyncBtn").disabled = !state.sessionReady || state.busy || state.commandBusy;
    renderSyncStatus();
  }

  function closeConfirm() {
    state.pilotConfirmOpen = false;
    $("pilotConfirmPanel").hidden = true;
    $("publishPhrase").value = "";
    $("publishSummary").value = "";
    setControlState();
  }

  function invalidatePreflight() {
    state.preflightReady = false;
    state.preflightReport = null;
    state.preflightBaseline = null;
    closeConfirm();
    $("preflightPanel").hidden = true;
    setControlState();
  }

  async function requireSession() {
    if (!db) throw new Error("supabase_client_unavailable");
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (!data.session) { window.location.href = "login.html";throw new Error("admin_session_required"); }
    $("sessionLabel").textContent = `Login sebagai ${safe(data.session.user.email,"admin")}`;
    state.sessionReady = true;
    setControlState();
  }

  async function loadReadOnlyData(options = {}) {
    if (options.keepPreflight !== true) invalidatePreflight();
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
      await refreshSyncCommand();
      setControlState();
      if (responses[2].error) showStatus("Device dan revision berhasil dimuat, tetapi global publication state tidak dapat dibaca: " + safe(responses[2].error.message),true);
    } catch (error) {
      showStatus(`Gagal membaca data Supabase: ${safe(error?.message,"unknown_error")}`,true);
    } finally {
      state.busy = false;
      $("refreshBtn").disabled = false;
      setControlState();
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
    if (state.publishing || state.preflightBusy || state.expectedRevisionId || state.busy) return;
    invalidatePreflight();
    state.preflightBusy = true;
    const btn = $("preflightBtn");btn.disabled = true;
    showStatus("");
    try {
      // Preflight remains read-only; the publish operation requires a separate action.
      const {data,error} = await db.rpc("tv_admin_pilot_preflight",{
        p_device_code: PILOT_CODE,
        p_allow_empty_playlist: $("emptyPlaylistCheck").checked
      });
      if (error) throw error;
      renderPreflight(data);
      // Never trust cached preflight alone. Server publisher repeats its own checks.
      const eligible = data?.ready === true && data?.target === PILOT_CODE &&
        data?.other_devices_will_change === false &&
        data?.global_publication_state_will_change === false;
      state.preflightReady = eligible;
      state.preflightReport = data;
      if (eligible) {
        state.preflightBaseline = {
          fingerprint: revisionFingerprint(state.devices),
          global: state.publicationState?.active_revision_id ?? null
        };
      }
      showStatus(eligible
        ? "Preflight READY. Publish Pilot dapat dibuka setelah pemeriksaan target dan konfirmasi."
        : "Preflight selesai. Ada blocker atau kondisi perangkat belum memenuhi syarat.",false);
    } catch(error) {
      showStatus(`Preflight gagal: ${safe(error?.message,"unknown_error")}`,true);
    } finally {state.preflightBusy = false;btn.disabled = false;setControlState();}
  }

  async function readSafetyState() {
    const [devices, global] = await Promise.all([
      db.from("tv_devices")
        .select("id,name,device_code,enabled,paired_at,network_status,desired_revision_id,applied_revision_id")
        .order("name",{ascending:true}),
      db.from("tv_publication_state")
        .select("active_revision_id").eq("id",1).maybeSingle()
    ]);
    if (devices.error) throw devices.error;
    if (global.error) throw global.error;
    return {devices: devices.data || [], global: global.data?.active_revision_id ?? null};
  }

  function stopMonitor() {
    if (state.monitorId !== null) clearInterval(state.monitorId);
    state.monitorId = null;
    state.expectedRevisionId = null;
    state.monitorChecks = 0;
    state.monitorBaseline = null;
    setControlState();
  }

  async function checkPilotAck() {
    if (!state.expectedRevisionId || state.monitorBusy) return;
    state.monitorBusy = true;
    try {
      const current = await readSafetyState();
      await refreshSyncCommand();
      const pilot = pilotFrom(current.devices);
      const baseline = state.monitorBaseline;
      if (!pilot || pilot.desired_revision_id !== state.expectedRevisionId) {
        progress("Revision target berubah selama monitoring. Pemeriksaan dihentikan. Periksa Supabase sebelum publish ulang.","bad");
        stopMonitor(); return;
      }
      if (current.global !== baseline.global) {
        progress("Global active revision berubah selama monitoring. Periksa sebelum operasi berikutnya.","bad");
        stopMonitor(); return;
      }
      const others = current.devices.filter((d)=>d.device_code !== PILOT_CODE);
      if (revisionFingerprint(others) !== baseline.others) {
        progress("Revision pada device lain berubah selama monitoring. Verifikasi perubahan di Supabase.","bad");
        stopMonitor();return;
      }
      if (pilot.applied_revision_id === state.expectedRevisionId) {
        const id = state.expectedRevisionId;
        state.syncOperationMessage = `ACK VERIFIED: ${revisionText(id)} sudah diterapkan. Command Sync Now tidak digunakan sebagai bukti ACK.`;
        state.syncOperationKind = "";
        stopMonitor();
        await loadReadOnlyData();
        progress(`ACK VERIFIED: Revision ${id.slice(0,8)}… sudah APPLIED oleh MJHK E2E TV A.`,"");
        showStatus("Pilot publish sukses dan ACK tercatat pada server.");
        return;
      }
      state.monitorChecks += 1;
      if (state.monitorChecks >= MAX_MONITOR_CHECKS) {
        progress("Revision masih PENDING setelah periode monitoring. Jangan publish ulang. Periksa Sync Now atau gunakan Retry Sync untuk revision yang sama.","warn");
        stopMonitor();
        await loadReadOnlyData();
        return;
      }
      progress(`Revision sudah dibuat. Menunggu ACK server (cek ${state.monitorChecks}/${MAX_MONITOR_CHECKS}). Jika player offline, revision tetap PENDING.`,"warn");
    } catch (error) {
      state.monitorChecks += 1;
      progress(`Gagal membaca status ACK: ${safe(error?.message)}. Monitoring mencoba kembali.`,"warn");
      if (state.monitorChecks >= MAX_MONITOR_CHECKS) stopMonitor();
    } finally {
      state.monitorBusy = false;
    }
  }

  function beginMonitoring(result, baseline) {
    state.expectedRevisionId = result.revision_id;
    state.monitorBaseline = {
      global: baseline.global,
      others: revisionFingerprint(baseline.devices.filter((d)=>d.device_code !== PILOT_CODE))
    };
    state.monitorChecks = 0;
    progress(`Revision ${safe(result.revision_number)} dibuat dan ditugaskan. Menunggu konfirmasi ACK server.`,"warn");
    state.monitorId = setInterval(() => { void checkPilotAck(); }, MONITOR_INTERVAL_MS);
    setControlState();
  }

  async function confirmPilotPublish() {
    if (!canPilotPublish() || !state.pilotConfirmOpen ||
        $("publishPhrase").value !== UI_CONFIRM_PHRASE) return;
    const summary = $("publishSummary").value.trim();
    if (summary.length < 12 || summary.length > 180) return;
    // Synchronous guard before the first await prevents double-click duplicates.
    if (state.publishing) return;
    state.publishing = true;
    setControlState();
    showStatus("");
    progress("Memeriksa ulang preflight dan revision pointer...", "warn");
    try {
      const baseline = await verifyBeforePublishForOperation();
      const {data,error} = await db.rpc("tv_admin_publish_pilot_config",{
        p_device_code:PILOT_CODE,
        p_confirmation:SERVER_CONFIRM_PHRASE,
        p_allow_empty_playlist:$("emptyPlaylistCheck").checked,
        p_change_summary: {description:summary,origin:"4F-B2_CMS_PILOT"}
      });
      if (error) throw error;
      if (data?.devices_targeted !== 1 || data?.target_device_code !== PILOT_CODE ||
          data?.global_active_revision_unchanged !== true ||
          data?.revision_status !== "draft" || typeof data?.revision_id !== "string") {
        // Server write may already have happened. Do not automatically retry.
        throw new Error("UNEXPECTED_PUBLISH_RESPONSE_VERIFY_DB_NO_RETRY");
      }
      state.preflightReady = false;
      closeConfirm();
      await loadReadOnlyData();
      beginMonitoring(data, baseline);
      // Auto Sync is a separate operation AFTER a successful publish.
      // A queue failure must not cause a second publish, and cannot change desired revision.
      await queuePilotSync(data.revision_id,"auto");
      showStatus(`Revision ${data.revision_number} sudah diterbitkan untuk pilot. Status ACK diverifikasi terpisah dari status Sync Now.`);
    } catch(error) {
      state.preflightReady = false;
      closeConfirm();
      progress(`Publish belum terverifikasi: ${safe(error?.message)}. Jangan ulang otomatis. Refresh dan cek desired/applied.`,"bad");
      showStatus(`Pilot publish gagal/hasil tidak pasti: ${safe(error?.message)}`,true);
    } finally {
      state.publishing = false;
      setControlState();
    }
  }

  async function verifyBeforePublishForOperation() {
    // After publishing=true, ordinary canPilotPublish() is intentionally false.
    // Validate a clone of the UI state and then verify source-of-truth remotely.
    if (!state.preflightReady || !state.preflightBaseline) throw new Error("PREFLIGHT_REQUIRED");
    const baseline = state.preflightBaseline;
    const current = await readSafetyState();
    const p = pilotFrom(current.devices);
    if (!p || p.name !== PILOT_NAME || p.enabled !== true || !p.paired_at ||
        p.network_status !== "online" ||
        (p.desired_revision_id ?? null) !== (p.applied_revision_id ?? null)) {
      throw new Error("PILOT_DEVICE_NOT_SYNCED_OR_ONLINE");
    }
    if (revisionFingerprint(current.devices) !== baseline.fingerprint || current.global !== baseline.global) {
      throw new Error("REVISION_POINTERS_CHANGED_RERUN_PREFLIGHT");
    }
    const pf = await db.rpc("tv_admin_pilot_preflight",{
      p_device_code:PILOT_CODE,
      p_allow_empty_playlist:$("emptyPlaylistCheck").checked
    });
    if (pf.error) throw pf.error;
    if (pf.data?.ready !== true || pf.data?.target !== PILOT_CODE ||
      pf.data?.other_devices_will_change !== false ||
      pf.data?.global_publication_state_will_change !== false) {
      throw new Error("SERVER_PREFLIGHT_NOT_READY");
    }
    return current;
  }

  $("publishPilotBtn").addEventListener("click",()=>{
    if (!canPilotPublish()) return;
    state.pilotConfirmOpen = true;
    $("pilotConfirmPanel").hidden = false;
    setControlState();
    $("publishSummary").focus();
  });
  $("publishSummary").addEventListener("input",setControlState);
  $("publishPhrase").addEventListener("input",setControlState);
  $("emptyPlaylistCheck").addEventListener("change",()=>{
    if (!state.publishing) invalidatePreflight();
  });
  $("cancelPublishBtn").addEventListener("click",closeConfirm);
  $("confirmPublishBtn").addEventListener("click",()=>{void confirmPilotPublish();});
  window.addEventListener("pagehide",()=>{
    if (state.monitorId !== null) clearInterval(state.monitorId);
  });

  $("retrySyncBtn").addEventListener("click",()=>{void retrySync();});
  $("refreshSyncBtn").addEventListener("click",()=>{void refreshSyncCommand();});
  $("refreshBtn").addEventListener("click",loadReadOnlyData);
  $("preflightBtn").addEventListener("click",runPreflight);

  (async()=>{
    try {await requireSession();await loadReadOnlyData();}
    catch(error) {showStatus(`Gagal memuat halaman: ${safe(error?.message,"unknown_error")}`,true);}
  })();
})();
