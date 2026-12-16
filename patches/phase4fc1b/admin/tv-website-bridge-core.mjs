// Phase 4F-C1B: pure rules, no storage, network, or table side effects.
export const PILOT_CODE = 'MJHK-6A1CCCFD7F842D6F';
export const TV_BUCKET = 'tv-content';
export const MAX_BYTES = 10 * 1024 * 1024;

export function websiteSourceKey(candidate, page=1) {
  const id = String(candidate?.id ?? '');
  if (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) {
    throw new Error('ID sumber website tidak valid.');
  }
  if (candidate?.kind === 'kajian' && page === 1) return `agenda:${id}`;
  if (candidate?.kind === 'keuangan' && (page === 1 || page === 2)) return `finance:${id}:p${page}`;
  throw new Error('Jenis sumber atau halaman tidak valid.');
}

export function sourceDetails(candidate, page=1) {
  const key = websiteSourceKey(candidate,page);
  const kind = candidate.kind === 'kajian' ? 'agenda' : 'finance';
  const url = kind === 'agenda' ? candidate.url : candidate.pages?.[page-1];
  return { key, kind, id: Number(candidate.id), page, url: url || null };
}

export function safePublicAsset(value, bucket, supabaseUrl) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const root = new URL(supabaseUrl);
    const prefix = `/storage/v1/object/public/${bucket}/`;
    if (url.origin !== root.origin || url.protocol !== 'https:' ||
        url.username || url.password || !url.pathname.startsWith(prefix) ||
        url.pathname.length <= prefix.length || url.search || url.hash) return null;
    return url.href;
  } catch { return null; }
}

export function imageMagic(arrayBuffer) {
  const arr = new Uint8Array(arrayBuffer);
  if (arr.length < 8 || arr.length > MAX_BYTES) return null;
  if (arr[0] === 0xff && arr[1] === 0xd8 && arr[2] === 0xff) return { ext:'jpg',mime:'image/jpeg' };
  if (arr.slice(0,8).every((byte,i)=>byte === [137,80,78,71,13,10,26,10][i])) return {ext:'png',mime:'image/png'};
  return null;
}

export function newImmutablePath(details, ext, randomUUID, adminId) {
  if (!['jpg','png'].includes(ext) || !/^[0-9a-f-]{36}$/.test(randomUUID) || !/^[0-9a-f-]{36}$/.test(adminId)) throw new Error('Asset path tidak valid.');
  // Reuse the authorized cms-slideshow/<admin_uid> Storage namespace.
  return `cms-slideshow/${adminId}/website-bridge/${details.kind}/${details.id}/p${details.page}/${randomUUID}.${ext}`;
}

export function validateReview(decision,duration,order) {
  const d=Number(duration),o=Number(order);
  if (!['staged','approved','excluded'].includes(decision)) throw new Error('Status review tidak valid.');
  if (!Number.isInteger(d) || d<3 || d>300) throw new Error('Durasi harus 3–300 detik.');
  if (!Number.isInteger(o) || o<1 || o>9999) throw new Error('Urutan harus 1–9999.');
  return { decision, duration:d, order:o };
}

export function isCurrentCopy(row, details) {
  return row?.status === 'draft' && row?.storage_bucket === TV_BUCKET &&
    Boolean(row?.storage_path) &&
    row?.metadata?.website_bridge?.source_url === details.url;
}

export function reviewState(row) {
  const value = row?.metadata?.website_bridge?.decision;
  return ['staged','approved','excluded'].includes(value) ? value : 'staged';
}
