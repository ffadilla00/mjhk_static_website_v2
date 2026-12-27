const db = window.mjhkSupabase;
const status = document.getElementById("autoPublicationStatus");
const request = document.getElementById("autoPublicationRequest");
const refresh = document.getElementById("autoPublicationRefresh");
const labels = {
  idle: "Belum ada antrean", queued: "Perubahan tersimpan dalam antrean",
  awaiting_ack: "Menunggu konfirmasi TV", synced: "TV sudah menerima pembaruan",
  no_change: "Tidak ada perubahan baru", blocked: "Pembaruan tertahan"
};
async function run(enqueue = false) {
  request.disabled = refresh.disabled = true;
  try {
    const { data, error } = await db.rpc(enqueue ? "tv_admin_auto_publication_request" :
      "tv_admin_auto_publication_status", enqueue ? { p_reason: "manual_pilot_request" } : {});
    if (error || !data) throw Error("status_not_available");
    const waiting = data.desired !== data.applied ? " | Revision sebelumnya belum diterima" : "";
    const errorText = data.last_error ? " | " + data.last_error : "";
    status.textContent = (labels[data.state] || "Status tidak dikenal") + waiting +
      " | Antrean " + data.handled_generation + "/" + data.generation + errorText;
    request.disabled = false;
  } catch {
    status.textContent = "Status antrean belum tersedia. Periksa instalasi engine atau sesi admin.";
  } finally { refresh.disabled = false; }
}
refresh.addEventListener("click", () => run());
request.addEventListener("click", () => {
  if (window.confirm("Antrekan konfigurasi CMS yang sudah tersimpan untuk MJHK E2E TV A saja?"))
    run(true);
});
run();
