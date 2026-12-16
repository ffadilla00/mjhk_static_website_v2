// Phase 4F-C1C.1: pure, fail-closed reference projector.
// NOT wired to production publisher or player. No database/network effects.
// Final integration must use an authenticated device identity and a validated
// HTTPS URL returned by the actual private media transport.

export class C1CProjectionError extends Error {
  constructor(code, detail = '') {
    super(`${code}${detail ? ': ' + detail : ''}`);
    this.name = 'C1CProjectionError';
    this.code = code;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const PILOT_CODE = 'MJHK-6A1CCCFD7F842D6F';

function fail(code, detail) { throw new C1CProjectionError(code, detail); }
function assertObject(v, code) { if (!v || typeof v !== 'object' || Array.isArray(v)) fail(code); }
function validDay(value) {
  return typeof value === 'string' && DAY.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;
}

// In Jakarta midnight on the day AFTER the event = event date 17:00:00Z.
export function jakartaDateEndExclusive(date) {
  if (!validDay(date)) fail('agenda_date_invalid');
  return `${date}T17:00:00.000Z`;
}

export function eligibleForDevice(item, linkedDeviceIds, deviceId, { pilotOnly = true } = {}) {
  assertObject(item, 'playlist_item_invalid');
  if (typeof deviceId !== 'string' || !UUID.test(deviceId)) fail('verified_device_id_required');
  if (item.active !== true) return false;
  if (item.device_scope === 'all') {
    // During the pilot, an ALL-scope playlist must never leak into C1C output.
    if (pilotOnly) return false;
    if (linkedDeviceIds.length !== 0) fail('all_scope_has_selected_relations');
    return true;
  }
  if (item.device_scope !== 'selected') fail('device_scope_unrecognized');
  if (!Array.isArray(linkedDeviceIds) || linkedDeviceIds.length === 0) fail('selected_without_device_relations');
  if (linkedDeviceIds.some(x => typeof x !== 'string' || !UUID.test(x))) fail('invalid_linked_device');
  if (new Set(linkedDeviceIds).size !== linkedDeviceIds.length) fail('duplicate_device_relation');
  if (pilotOnly && (linkedDeviceIds.length !== 1 || linkedDeviceIds[0] !== deviceId)) {
    // Reject entire scope when pilot relation is not EXCLUSIVE.
    fail('not_exclusive_pilot_scope');
  }
  return linkedDeviceIds.includes(deviceId);
}

function safeImageUrl(value) {
  if (typeof value !== 'string') fail('private_media_url_unresolved');
  let parsed;
  try { parsed = new URL(value); } catch { fail('private_media_url_invalid'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash)
    fail('private_media_url_unsafe');
  return parsed.href;
}
function validateDateTime(value, name) {
  if (value == null) return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail(`${name}_invalid`);
  return new Date(value).toISOString();
}

// Accepts only a prefiltered snapshot from a revision service (NOT public
// Supabase reads). resolveMedia must be supplied by the verified Gateway media
// transport. No fallback to website's deletable public poster is permitted.
export function projectPilotPlaylist(snapshot, {
  verifiedDeviceId,
  verifiedDeviceCode,
  resolveMedia,
  latestFinanceId,
  now = new Date(),
} = {}) {
  assertObject(snapshot, 'snapshot_invalid');
  if (typeof verifiedDeviceId !== 'string' || !UUID.test(verifiedDeviceId) ||
      verifiedDeviceCode !== PILOT_CODE) fail('verified_pilot_identity_required');
  if (typeof resolveMedia !== 'function') fail('private_media_resolver_required');
  if (!Array.isArray(snapshot.playlist_items) || !Array.isArray(snapshot.playlist_item_devices) ||
      !Array.isArray(snapshot.content)) fail('snapshot_tables_missing');
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail('now_invalid');
  const contentById = new Map(snapshot.content.map(c => [c.id, c]));
  if (contentById.size !== snapshot.content.length) fail('duplicate_content_id');
  const linksByPlaylist = new Map();
  for (const link of snapshot.playlist_item_devices) {
    if (typeof link?.playlist_item_id !== 'string' || typeof link?.device_id !== 'string') fail('invalid_playlist_relation');
    const list = linksByPlaylist.get(link.playlist_item_id) || [];
    list.push(link.device_id);
    linksByPlaylist.set(link.playlist_item_id, list);
  }
  const out = [];
  for (const item of snapshot.playlist_items) {
    if (!eligibleForDevice(item, linksByPlaylist.get(item.id) || [], verifiedDeviceId)) continue;
    const content = contentById.get(item.content_id);
    if (!content || content.status !== 'published') fail('active_content_not_published');
    if (content.content_type !== 'image') fail('unsupported_playlist_type');
    if (!Number.isInteger(item.duration_seconds) || item.duration_seconds < 3 || item.duration_seconds > 300)
      fail('duration_invalid');
    const bridge = content.metadata?.website_bridge;
    let expires = validateDateTime(item.ends_at, 'ends_at');
    if (bridge) {
      if (bridge.schema !== 1 || bridge.decision !== 'approved' || bridge.pilot_code !== PILOT_CODE)
        fail('bridge_not_approved_or_wrong_pilot');
      if (content.source_type === 'agenda') {
        const exp = jakartaDateEndExclusive(bridge.source_date);
        if (expires === null || Date.parse(exp) < Date.parse(expires)) expires = exp;
      } else if (content.source_type === 'finance') {
        const reportId = String(content.source_id || '').split(':p')[0];
        // Must be grounded in a backend check, not only a client-supplied flag.
        if (!latestFinanceId || String(latestFinanceId) !== reportId) fail('finance_latest_not_verified');
      } else fail('bridge_source_type_unsupported');
    }
    const start = validateDateTime(item.starts_at, 'starts_at');
    if (start !== null && expires !== null && Date.parse(start) >= Date.parse(expires))
      fail('window_invalid');
    if (start && now.getTime() < Date.parse(start)) continue;
    if (expires && now.getTime() >= Date.parse(expires)) continue;
    if (content.storage_bucket !== 'tv-content' || !content.storage_path) fail('private_content_storage_missing');
    const imageUrl = safeImageUrl(resolveMedia(content));
    out.push({
      id: item.id,
      type: 'image',
      title: String(content.title || 'Konten MJHK').slice(0,200),
      duration_seconds: item.duration_seconds,
      fullscreen: content.metadata?.fullscreen === true,
      always_show: false, // Never bypass starts_at / ends_at.
      starts_at: start,
      ends_at: expires,
      payload: { image_url: imageUrl, alt_text: String(content.metadata?.alt_text || content.title || 'MJHK').slice(0,200) },
      _sort: Number.isInteger(item.sort_order) ? item.sort_order : 100,
      _priority: Number.isInteger(item.priority) ? item.priority : 40,
    });
  }
  out.sort((a,b) => b._priority-a._priority || a._sort-b._sort || a.id.localeCompare(b.id));
  if (out.length > 200) fail('playlist_over_limit');
  return out.map(({_sort,_priority,...safe}) => Object.freeze(safe));
}
