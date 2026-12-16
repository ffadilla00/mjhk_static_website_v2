// MJHK TV Phase 4F-C1C.2 / pilot-only private media authorization.
// Pure, fail-closed gate. NEVER trust device IDs, revision IDs, or entitlement
// supplied by an unverified browser/client. The Worker obtains these only from
// the authenticated tv_device_bootstrap RPC.
export const PILOT_MEDIA_DEVICE_CODE = "MJHK-6A1CCCFD7F842D6F";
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
  if (entry.status !== "published" || entry.content_type !== "image" ||
      entry.storage_bucket !== "tv-content" || entry.storage_path !== content.storage_path ||
      entry.source_type !== "finance" && entry.source_type !== "agenda") return false;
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
