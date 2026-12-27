// MJHK TV Phase 4F-C1C.2 / pilot-only private media authorization.
// Pure, fail-closed gate. NEVER trust device IDs, revision IDs, or entitlement
// supplied by an unverified browser/client. The Worker obtains these only from
// the authenticated tv_device_bootstrap RPC.
export const PILOT_MEDIA_DEVICE_CODE = "MJHK-6A1CCCFD7F842D6F";
const DEDICATED_STATES = new Set([
  "ADHAN_PAUSE", "IQAMAH_PAUSE", "SALAT", "FORBIDDEN_PRAYER",
  "SYURUQ_WAIT", "ISYRAQ", "IMSAK", "JUMAT_ADHAN_KHUTBAH", "SALAT_JUMAT",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function maySignPilotMedia({
  authenticatedDeviceCode, authenticatedBootstrap, desiredRevision,
  publishedContent, requestedContentId,
} = {}) {
  const boot = authenticatedBootstrap;
  const revision = desiredRevision;
  const content = publishedContent;
  if (authenticatedDeviceCode !== PILOT_MEDIA_DEVICE_CODE) return false;
  if (!boot || typeof boot.device_id !== "string" || !UUID.test(boot.device_id) ||
      typeof boot.desired_revision_id !== "string" || !UUID.test(boot.desired_revision_id)) return false;
  if (!revision || revision.id !== boot.desired_revision_id || revision.status !== "draft" ||
      revision.change_summary?.mode !== "pilot" ||
      revision.change_summary?.device_code !== PILOT_MEDIA_DEVICE_CODE ||
      revision.change_summary?.is_global_publication !== false) return false;
  const snapshot = revision.snapshot;
  if (!snapshot || !Array.isArray(snapshot.content) || !Array.isArray(snapshot.playlist_items) ||
      !Array.isArray(snapshot.playlist_item_devices)) return false;
  if (!UUID.test(String(requestedContentId || "")) || !content || content.id !== requestedContentId ||
      content.storage_bucket !== "tv-content" || typeof content.storage_path !== "string" ||
      !content.storage_path.trim() || content.storage_url) return false;
  const matches = snapshot.content.filter(c => c && c.id === requestedContentId);
  if (matches.length !== 1) return false;
  const entry = matches[0];
  if (entry.status !== "published" || !["image","image_text"].includes(entry.content_type) ||
      entry.storage_bucket !== "tv-content" || entry.storage_path !== content.storage_path ||
      entry.storage_url) return false;
  const exactTarget = snapshot.target_device_code === PILOT_MEDIA_DEVICE_CODE &&
    snapshot.target_device_id === boot.device_id && snapshot.mixed_playlist_contract === "M2-B2";
  if (entry.metadata?.role === "home_screen") {
    if (!exactTarget || entry.source_type !== "dedicated_screen" || entry.content_type !== "image" ||
        content.source_type !== "dedicated_screen" || content.source_id !== entry.source_id ||
        content.content_type !== "image" || content.status !== "published" ||
        content.metadata?.role !== "home_screen" || content.metadata?.pilot_code !== PILOT_MEDIA_DEVICE_CODE ||
        entry.metadata.pilot_code !== PILOT_MEDIA_DEVICE_CODE ||
        !/^cms-slideshow\/[0-9a-f-]{36}\/home\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(entry.storage_path) ||
        !Array.isArray(snapshot.display_profiles) || !Array.isArray(snapshot.state_assets) ||
        entry.source_id !== "home:"+requestedContentId) return false;
    const defaults = snapshot.display_profiles.filter(p=>p?.is_default===true);
    return defaults.length===1 && defaults[0].home_content_id===requestedContentId &&
      !snapshot.playlist_items.some(p=>p?.content_id===requestedContentId) &&
      !snapshot.state_assets.some(a=>a?.content_id===requestedContentId);
  }
  if (entry.source_type === "manual") {
    const mark = entry.metadata?.pilot_library;
    const live = content.metadata?.pilot_library;
    if (!exactTarget || entry.source_type!==content.source_type || entry.content_type!==content.content_type ||
        content.status!=="published" || mark?.schema!==1 || mark.decision!=="approved" ||
        mark.pilot_code!==PILOT_MEDIA_DEVICE_CODE || live?.schema!==1 || live.decision!=="approved" ||
        live.pilot_code!==PILOT_MEDIA_DEVICE_CODE ||
        !entry.storage_path.startsWith("cms-slideshow/") || entry.storage_path.includes("/website-bridge/") ||
        entry.storage_path.includes("/home/")) return false;
    const items = snapshot.playlist_items.filter(p=>p?.content_id===requestedContentId);
    if (items.length!==1) return false;
    const item=items[0];
    if (item.type!==entry.content_type || item.payload?.media_content_id!==requestedContentId ||
        Object.hasOwn(item.payload,"image_url") || item.active!==true || item.device_scope!=="selected" ||
        !UUID.test(String(item.id||""))) return false;
    const links=snapshot.playlist_item_devices.filter(l=>l?.playlist_item_id===item.id);
    return links.length===1 && links[0].device_id===boot.device_id;
  }
  if (entry.content_type!=="image") return false;
  // Dedicated screens are not slideshow entries. Require an exact, enabled
  // state asset in the assigned pilot snapshot and a matching live media row.
  if (entry.source_type === "dedicated_screen") {
    if (snapshot.target_device_code !== PILOT_MEDIA_DEVICE_CODE ||
        snapshot.target_device_id !== boot.device_id ||
        content.source_type !== "dedicated_screen" ||
        content.status !== "published" || content.content_type !== "image" ||
        !DEDICATED_STATES.has(entry.source_id) ||
        (content.source_id !== entry.source_id &&
         !(content.source_id === entry.source_id+":retired:"+requestedContentId &&
           content.metadata?.role === "dedicated_screen" && content.metadata?.state_code === entry.source_id)) ||
        entry.metadata?.role !== "dedicated_screen" ||
        entry.metadata?.state_code !== entry.source_id ||
        !Array.isArray(snapshot.state_assets)) return false;
    const assets = snapshot.state_assets.filter(a => a?.state_code === entry.source_id);
    return assets.length === 1 && assets[0].enabled === true &&
      assets[0].content_id === requestedContentId &&
      snapshot.state_assets.filter(a => a?.content_id === requestedContentId).length === 1;
  }
  if (entry.source_type !== "finance" && entry.source_type !== "agenda") return false;
  const bridge = entry.metadata?.website_bridge;
  if (bridge?.schema !== 1 || bridge.decision !== "approved" ||
      bridge.pilot_code !== PILOT_MEDIA_DEVICE_CODE) return false;
  const itemMatches = snapshot.playlist_items.filter(p => p && p.content_id === requestedContentId);
  if (itemMatches.length !== 1) return false;
  const item = itemMatches[0];
  if (item.active !== true || item.device_scope !== "selected") return false;
  if (typeof item.id !== "string" || !UUID.test(item.id)) return false;
  const links = snapshot.playlist_item_devices.filter(l => l?.playlist_item_id === item.id);
  return links.length === 1 && links[0].device_id === boot.device_id;
}
