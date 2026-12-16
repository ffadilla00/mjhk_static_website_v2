// Phase 4F-C1C.4: admin-authenticated release gate and controlled two-slide activation.
// No direct table mutations, publish RPC, or device command calls from this page.
const db = window.mjhkSupabase;
const CONFIRM = 'ACTIVATE MJHK E2E TV A FINANCE 2 PAGES';
const CANCEL = 'CANCEL MJHK E2E TV A FINANCE BEFORE PUBLISH';
const $ = id => document.getElementById(id);
let report = null;
let busy = false;
let sessionReady = false;
const safe = (value, fallback='—') => value === null || value === undefined ? fallback : String(value);
function announce(message, isError=false) {
  $('message').textContent = message;
  $('message').classList.toggle('error', isError);
}
function updateControls() {
  $('refreshGate').disabled = busy;
  const confirmed = $('typedConfirmation').value.trim() === CONFIRM;
  const checked = $('workerVerified').checked && $('simulatorReady').checked && $('pilotOnly').checked;
  $('activate').disabled = busy || !sessionReady || report?.ready !== true || !confirmed || !checked;
  $('cancel').disabled = busy || !sessionReady || report?.activated !== true || $('cancelPhrase').value.trim() !== CANCEL;
}
function render(reportValue) {
  report = reportValue;
  $('gateStatus').textContent = report?.activated ? 'ACTIVATED · PRE-PUBLISH' : report?.ready ? 'READY' : 'BLOCKED';
  const desired = report?.pilot_desired_revision_id;
  const applied = report?.pilot_applied_revision_id;
  $('revisionStatus').textContent = desired && desired === applied ? `SYNCED · ${desired.slice(0,8)}…` : 'NOT SYNCED';
  $('itemStatus').textContent = `${safe(report?.active_pages,0)} / 2`;
  $('safetyStatus').textContent = !report?.global_active_revision_id &&
    !report?.tv_masjid_desired_revision_id && !report?.tv_masjid_applied_revision_id ? 'UNCHANGED' : 'REVIEW';
  $('items').replaceChildren();
  for (const item of report?.items || []) {
    const el = document.createElement('div');
    el.className = 'release-item';
    el.textContent = `${safe(item.source_id)} · ${safe(item.sort_order)} · ${safe(item.duration_seconds)} detik · ${safe(item.content_status)} · Playlist ${item.active ? 'AKTIF' : 'NONAKTIF'} · Storage ${item.private_object_exists ? 'ADA' : 'HILANG'}`;
    $('items').append(el);
  }
  $('gateDetail').textContent = JSON.stringify({errors:report?.errors,items:report?.items,phase:report?.phase},null,2);
  if (report?.activated) announce('Dua playlist sudah aktif di database, tetapi BELUM dipublikasikan. Jalankan Publish Pilot melalui halaman Publish & Revision.');
  else if (report?.ready) announce('Preflight READY. Aktivasi hanya setelah Gateway C1C.2 sudah deployed dan diuji.');
  else announce(`Release Gate BLOCKED: ${safe((report?.errors||[]).join(', '),'Tidak diketahui')}`,true);
  updateControls();
}
async function refresh() {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    if (!db) throw new Error('Supabase client belum tersedia');
    const session = await db.auth.getSession();
    if (session.error) throw session.error;
    if (!session.data?.session) { window.location.href = 'login.html'; return; }
    sessionReady = true;
    $('identity').textContent = `Login sebagai ${safe(session.data.session.user?.email,'admin')}`;
    const {data,error} = await db.rpc('tv_admin_bridge_pilot_release_gate');
    if (error) throw error;
    if (!data || typeof data !== 'object') throw new Error('Format release gate tidak valid');
    render(data);
  } catch(error) {
    report = null;
    announce(`Pemeriksaan gagal: ${safe(error?.message,error)}`,true);
  } finally { busy = false; updateControls(); }
}
async function execute(action) {
  if (busy || !sessionReady || !report?.pilot_desired_revision_id) return;
  const activating = action === 'activate';
  if (activating && (report.ready !== true || $('typedConfirmation').value.trim() !== CONFIRM ||
      !$('workerVerified').checked || !$('simulatorReady').checked || !$('pilotOnly').checked)) return;
  if (!activating && (report.activated !== true || $('cancelPhrase').value.trim() !== CANCEL)) return;
  busy = true;
  updateControls();
  const rpcName = activating ? 'tv_admin_bridge_pilot_activate_finance' : 'tv_admin_bridge_pilot_cancel_activation';
  try {
    const {data,error} = await db.rpc(rpcName,{
      p_expected_revision_id:report.pilot_desired_revision_id,
      p_confirmation:activating ? CONFIRM : CANCEL
    });
    if (error) throw error;
    if ((activating && data?.activated !== true) || (!activating && data?.cancelled !== true))
      throw new Error('Konfirmasi server tidak sesuai');
    $('typedConfirmation').value = '';
    $('cancelPhrase').value = '';
    announce(activating ? 'Aktivasi selesai. Buka Publish & Revision, jalankan preflight sebelum publish.' : 'Aktivasi dibatalkan sebelum publish.');
  } catch(error) {
    announce(`Operasi gagal atau respons hilang: ${safe(error?.message,error)}. Periksa status database dengan Periksa Ulang, jangan klik berulang.`,true);
  } finally {
    busy = false;
    await refresh();
  }
}
for (const id of ['typedConfirmation','cancelPhrase']) $(id).addEventListener('input',updateControls);
for (const id of ['workerVerified','simulatorReady','pilotOnly']) $(id).addEventListener('change',updateControls);
$('refreshGate').addEventListener('click', refresh);
$('activate').addEventListener('click', () => { void execute('activate'); });
$('cancel').addEventListener('click', () => { void execute('cancel'); });
void refresh();
