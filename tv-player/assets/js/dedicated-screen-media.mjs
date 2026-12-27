// Database state codes deliberately differ from the runtime state machine.
export const DEDICATED_STATE_CODES = Object.freeze({
  ADHAN: "ADHAN_PAUSE",
  IQAMAH: "IQAMAH_PAUSE",
  SALAT: "SALAT",
  PRAYER_PROHIBITION: "FORBIDDEN_PRAYER",
  SYURUQ: "SYURUQ_WAIT",
  ISYRAQ: "ISYRAQ",
  IMSAK: "IMSAK",
  FRIDAY_KHUTBAH: "JUMAT_ADHAN_KHUTBAH",
  FRIDAY_SALAT: "SALAT_JUMAT",
});

export function findDedicatedScreenMedia(config, state) {
  if (!Object.prototype.hasOwnProperty.call(DEDICATED_STATE_CODES, state)) return null;
  const code = DEDICATED_STATE_CODES[state];
  const assets = Array.isArray(config?.state_assets) ? config.state_assets : [];
  const matches = assets.filter(a => a?.state_code === code);
  if (matches.length !== 1 || matches[0].enabled !== true || !matches[0].content_id) return null;
  const id = matches[0].content_id;
  const contents = (Array.isArray(config?.content) ? config.content : []).filter(c => c?.id === id);
  if (contents.length !== 1) return null;
  const content = contents[0];
  return content.status === "published" && content.content_type === "image" &&
    content.source_type === "dedicated_screen" && content.source_id === code &&
    content.metadata?.role === "dedicated_screen" && content.metadata?.state_code === code &&
    content.storage_bucket === "tv-content" && content.storage_path && !content.storage_url
    ? id : null;
}
