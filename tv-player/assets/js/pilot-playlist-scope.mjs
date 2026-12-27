// C1C3: secure client-side defense in depth. Gateway independently checks auth.
export const PILOT_CODE = "MJHK-6A1CCCFD7F842D6F";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const deny = reason => { const error = new Error(reason); error.code = reason; throw error; };
export function checkPilotPlaylistSnapshot(snapshot, deviceCode) {
  const items = snapshot?.playlist_items;
  if (!Array.isArray(items)) deny("playlist_not_array");
  const projected = snapshot?.pilot_playlist_contract === "4F-C1C3";
  // Bridge media must never be consumed from an unmarked legacy/raw snapshot.
  if (!projected) {
    if (items.some(i => i?.payload?.media_content_id || i?.device_scope === "selected"))
      deny("pilot_playlist_contract_missing");
    return true; // Preserve earlier legitimate non-C1C3 typed snapshot diagnostics.
  }
  if (snapshot.target_device_code !== PILOT_CODE || deviceCode !== PILOT_CODE ||
      !UUID.test(String(snapshot.target_device_id || ""))) deny("pilot_identity_mismatch");
  if (!Array.isArray(snapshot.playlist_item_devices)) deny("pilot_relations_missing");
  const seenContent=new Set();
  const seenItems=new Set();
  for (const item of items) {
    if (!item || item.device_scope !== "selected" || item.active !== true ||
        item.always_show !== false ||
        !["image","image_text","text"].includes(item.type) || !UUID.test(String(item.id || "")) ||
        !UUID.test(String(item.content_id || "")) || !item.payload ||
        (item.type!=="text" && item.content_id !== item.payload?.media_content_id) ||
        (item.type==="text" && Object.prototype.hasOwnProperty.call(item.payload,"media_content_id")) ||
        Object.prototype.hasOwnProperty.call(item.payload, "image_url") ||
        seenItems.has(item.id) || seenContent.has(item.content_id))
      deny("pilot_item_unsafe");
    seenItems.add(item.id); seenContent.add(item.content_id);
    const links = snapshot.playlist_item_devices.filter(r => r?.playlist_item_id === item.id);
    if (links.length !== 1 || links[0]?.device_id !== snapshot.target_device_id)
      deny("pilot_item_device_relation_invalid");
    const content = (snapshot.content || []).filter(c => c?.id === item.content_id);
    if (content.length!==1 || content[0].status!=="published") deny("pilot_media_content_not_approved");
    const c=content[0];
    if (c.source_type==="manual") {
      const m=c.metadata?.pilot_library;
      if (snapshot.mixed_playlist_contract!=="M2-B2" || c.content_type!==item.type ||
          m?.schema!==1 || m.decision!=="approved" || m.pilot_code!==PILOT_CODE || c.storage_url ||
          (item.type!=="text" && (c.storage_bucket!=="tv-content" || typeof c.storage_path!=="string" ||
           !c.storage_path.startsWith("cms-slideshow/") || c.storage_path.includes("/website-bridge/") || c.storage_path.includes("/home/"))) ||
          (item.type!=="image" && (item.payload.heading!==c.metadata.heading || item.payload.body!==c.metadata.body)))
        deny("pilot_manual_content_not_approved");
    } else if (item.type!=="image" || c.storage_bucket!=="tv-content" ||
        !["finance","agenda"].includes(c.source_type) ||
        c.metadata?.website_bridge?.decision!=="approved" ||
        c.metadata?.website_bridge?.pilot_code!==PILOT_CODE)
      deny("pilot_media_content_not_approved");
  }
  return true;
}
