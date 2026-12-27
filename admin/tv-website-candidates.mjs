// Phase 4F-C1B: C1A candidates + guarded draft staging, review, exclusion. No active playlist or publish.
import { jakartaDateKey, selectAgendaCandidates, selectLatestWeeklyFinance } from './tv-website-candidates-core.mjs';
import { createWebsiteApproval } from './tv-website-bridge-approval.mjs';

const root = document.querySelector('#websiteBridgePanel');
const db = window.mjhkSupabase;
const $ = (selector) => root?.querySelector(selector);
const MAX_SHOWN = 4;
let allAgenda = [];
let showAll = false;
let loading = false;
const stage = createWebsiteApproval({db,root,onChanged:refreshCandidates,announce:banner});

function create(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = String(text);
  return el;
}
function formatDate(value) {
  if (!value) return 'Tanggal tidak tersedia';
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(parsed);
}
function validImageUrl(value, bucket) {
  // Only allow the public asset URL that was created by the existing website admin.
  if (!value) return null;
  try {
    const url = new URL(value);
    const expected = `/storage/v1/object/public/${bucket}/`;
    const supabaseHost = new URL(db.supabaseUrl).hostname;
    return url.hostname === supabaseHost && url.pathname.includes(expected) ? url.href : null;
  } catch { return null; }
}
function assetCard(url, title, alt) {
  const box = create('div', 'website-asset');
  if (!url) {
    box.append(create('p', 'website-asset-missing', 'Poster belum tersedia atau URL tidak sesuai Storage MJHK.'));
    return box;
  }
  const a = create('a', 'website-asset-link');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.setAttribute('aria-label', `Buka gambar ${title}`);
  const img = create('img');
  img.src = url;
  img.alt = alt;
  img.loading = 'lazy';
  img.addEventListener('error', () => {
    img.remove();
    a.append(create('span', 'website-asset-missing', 'Gagal memuat poster dari Storage.'));
  }, { once: true });
  a.append(img);
  box.append(a);
  return box;
}
function agendaCard(item) {
  const article = create('article', 'website-candidate-card');
  article.append(assetCard(validImageUrl(item.url,'poster-kajian'), item.title, `Poster ${item.title}`));
  const body = create('div', 'website-candidate-body');
  const label = create('span', 'website-source-badge', 'AGENDA WEBSITE · KANDIDAT');
  const heading = create('strong', '', item.title);
  const date = create('p', 'website-muted', `${formatDate(item.date)}${item.time ? ' · ' + item.time : ''}`);
  body.append(label, heading, date);
  if (item.subtitle) body.append(create('p', 'website-muted', item.subtitle));
  if (item.speaker) body.append(create('p', 'website-muted', `Penceramah: ${item.speaker}`));
  if (item.location) body.append(create('p', 'website-muted', item.location));
  stage.appendControls(body,item);
  body.append(create('p', 'website-footnote', 'Sumber: kajian · approval mengantrekan pembaruan TV Pilot.'));
  article.append(body);
  return article;
}
function renderAgenda() {
  const grid = $('#websiteAgendaGrid');
  grid.replaceChildren();
  $('#websiteAgendaCount').textContent = `${allAgenda.length} agenda mendatang`;
  if (!allAgenda.length) {
    grid.append(create('p', 'website-empty', 'Belum ada agenda publish dengan tanggal hari ini atau setelahnya.'));
  } else {
    (showAll ? allAgenda : allAgenda.slice(0, MAX_SHOWN)).forEach((item) => grid.append(agendaCard(item)));
  }
  const more = $('#websiteAgendaMore');
  more.hidden = allAgenda.length <= MAX_SHOWN;
  more.textContent = showAll ? 'Tampilkan lebih sedikit' : `Lihat seluruh ${allAgenda.length} kandidat`;
}
function renderFinance(item) {
  const target = $('#websiteFinanceGrid');
  target.replaceChildren();
  if (!item) {
    target.append(create('p','website-empty','Tidak ditemukan laporan pekanan publish (periode tepat 7 hari) yang sudah berakhir.'));
    return;
  }
  const card = create('article','website-finance-card');
  card.append(create('strong','',`Periode ${formatDate(item.from)} sampai ${formatDate(item.through)}`));
  const pages = create('div','website-finance-pages');
  const urls = [item.pages[0] || null, item.pages[1] || null];
  urls.forEach((rawUrl, index) => {
    const div = create('div', 'website-finance-page');
    div.append(create('span', 'website-source-badge', `HALAMAN ${index+1}`));
    if (rawUrl) {
      div.append(assetCard(validImageUrl(rawUrl,'laporan-keuangan'),`keuangan halaman ${index+1}`,`Poster keuangan halaman ${index+1}`));
    }
    else div.append(create('p','website-muted', index === 0 ? 'Halaman pertama belum tersedia.' : 'Halaman kedua tidak tersedia. Laporan legacy mungkin hanya satu halaman.'));
    pages.append(div);
  });
  card.append(pages);
  stage.appendControls(card,item);
  card.append(create('p','website-footnote','Sumber: keuangan · dua halaman disetujui dan disimpan sebagai satu transaksi.'));
  target.append(card);
}
function banner(message, error=false) {
  const el = $('#websiteBridgeStatus');
  el.textContent = message;
  el.className = error ? 'website-status website-status-error' : 'website-status';
}
async function refreshCandidates() {
  if (loading || !db || !root) return;
  loading = true;
  const refresh = $('#websiteBridgeRefresh');
  refresh.disabled = true;
  refresh.textContent = 'Memuat...';
  try {
    const sessionResponse = await db.auth.getSession();
    if (sessionResponse.error) throw sessionResponse.error;
    if (!sessionResponse.data?.session) throw new Error('Session admin belum tersedia. Login kembali.');
    const date = jakartaDateKey();
    const [agenda, finance] = await Promise.all([
      db.from('kajian')
        .select('id,judul,tema,penceramah,lokasi,tanggal,waktu,poster_url,status,updated_at')
        .eq('status','publish').gte('tanggal',date)
        .order('tanggal',{ascending:true}).limit(100),
      db.from('keuangan')
        .select('id,periode_awal,periode_akhir,tanggal_publish,image_url,image_url_page_2,status,updated_at')
        .eq('status','publish').lte('periode_akhir',date)
        .order('periode_akhir',{ascending:false}).limit(100)
    ]);
    if (agenda.error || finance.error) throw agenda.error || finance.error;
    allAgenda = selectAgendaCandidates(agenda.data, date);
    const latestFinance=selectLatestWeeklyFinance(finance.data,date);
    await stage.refreshStaged([...allAgenda,...(latestFinance?[latestFinance]:[])]);
    showAll = false;
    renderAgenda();
    renderFinance(latestFinance);
    banner(`Kandidat diperbarui ${formatDate(date)} (WIB). Review poster, lalu Setujui & Simpan untuk TV Pilot.`);
  } catch (error) {
    banner(`Tidak bisa membaca kandidat website: ${String(error?.message || 'unknown_error').slice(0,180)}`,true);
  } finally {
    loading = false;
    refresh.disabled = false;
    refresh.textContent = 'Refresh Kandidat';
  }
}
if (root) {
  $('#websiteAgendaMore').addEventListener('click', () => { showAll = !showAll; renderAgenda(); });
  $('#websiteBridgeRefresh').addEventListener('click', () => void refreshCandidates());
  void refreshCandidates();
}
