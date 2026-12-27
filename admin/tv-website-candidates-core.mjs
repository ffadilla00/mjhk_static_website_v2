// MJHK TV Phase 4F-C1A: pure, read-only source selection.
// No writes to tv_content, tv_playlist_items, revisions or storage.
export const TV_CANDIDATE_TIMEZONE = 'Asia/Jakarta';
export const MAX_AGENDA_CANDIDATES = 12;

export function jakartaDateKey(date = new Date()) {
  const dateObj = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(dateObj.getTime())) throw new Error('Invalid reference date');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TV_CANDIDATE_TIMEZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(dateObj);
  const token = (type) => parts.find((x) => x.type === type)?.value;
  return `${token('year')}-${token('month')}-${token('day')}`;
}

export function isoDate(value) {
  const text = String(value || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0,10) === text ? text : null;
}

export function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function daysBetween(a, b) {
  const first = isoDate(a), last = isoDate(b);
  if (!first || !last) return null;
  return Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86400000);
}

export function selectAgendaCandidates(rows, today = jakartaDateKey()) {
  const date = isoDate(today);
  if (!date) throw new Error('Invalid date key');
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => String(row?.status || '').toLowerCase() === 'publish' && isoDate(row.tanggal) >= date)
    .map((row) => ({
      kind: 'kajian', key: `kajian:${row.id}`, id: String(row.id),
      title: String(row.judul || 'Agenda MJHK').trim(),
      subtitle: String(row.tema || '').trim(), speaker: String(row.penceramah || '').trim(),
      location: String(row.lokasi || '').trim(), time: String(row.waktu || '').trim(),
      date: isoDate(row.tanggal), url: safeHttpsUrl(row.poster_url),
      updatedAt: row.updated_at || null,
    }))
    .sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .slice(0, MAX_AGENDA_CANDIDATES);
}

// A "pekanan" report spans seven calendar dates, i.e. end - start = 6 days.
// Other period lengths are intentionally ignored to avoid mistaking a monthly
// or annual finance report for the latest weekly report.
export function selectLatestWeeklyFinance(rows, today = jakartaDateKey()) {
  const date = isoDate(today);
  if (!date) throw new Error('Invalid date key');
  const matches = (Array.isArray(rows) ? rows : []).filter((row) =>
    String(row?.status || '').toLowerCase() === 'publish' &&
    daysBetween(row.periode_awal, row.periode_akhir) === 6 &&
    isoDate(row.periode_akhir) <= date
  );
  matches.sort((a,b) =>
    String(b.periode_akhir).localeCompare(String(a.periode_akhir)) ||
    String(b.tanggal_publish || '').localeCompare(String(a.tanggal_publish || '')) ||
    (BigInt(b.id)>BigInt(a.id)?1:BigInt(b.id)<BigInt(a.id)?-1:0)
  );
  if (!matches.length) return null;
  const row = matches[0];
  return {
    kind: 'keuangan', key: `keuangan:${row.id}`, id: String(row.id),
    title: 'Laporan Keuangan Pekanan MJHK',
    from: isoDate(row.periode_awal), through: isoDate(row.periode_akhir),
    publishedAt: isoDate(row.tanggal_publish), updatedAt: row.updated_at || null,
    pages: [safeHttpsUrl(row.image_url), ...(row.image_url_page_2?[safeHttpsUrl(row.image_url_page_2)]:[])],
  };
}
