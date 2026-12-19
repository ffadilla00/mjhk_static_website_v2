# MJHK TV Integration Baseline Audit

Tanggal audit: 17 Desember 2026

## Temuan

1. `tv_admin_publish_pilot_config` hanya memasukkan playlist aktif dari `source_type` `finance` dan `agenda`. Konten manual dari menu Konten Slideshow tidak masuk snapshot.
2. Menu Konten Slideshow menyimpan `tv_content`, tetapi tidak membuat atau mengatur `tv_playlist_items`. Konten tersebut tidak punya jalur tayang ke Player.
3. Publisher memasukkan seluruh running text aktif tanpa menyaring target perangkat.
4. Snapshot memang berisi `system_settings`, `display_profiles`, `prayer_rules`, dan `state_assets`, tetapi adapter Player membuang semua bagian tersebut. Player hanya memakai `playlist_items` dan `running_text`.
5. Player memakai waktu salat hardcode di `ui.js`. Perubahan Pengaturan Waktu Salat belum mengubah tampilan Player.
6. Player mengulang slideshow terus menerus. Tidak ada fase Home di antara putaran slideshow.
7. CMS masih menampilkan istilah Pilot, Phase, Staging, Simulator, dan E2E TV A pada navigasi dan halaman operasi.
8. Konvensi tombol belum seragam. Tombol positif, batal, dan destruktif masih memakai kombinasi `primary`, `light`, dan `danger` yang berbeda antar halaman.

## Baseline yang ditetapkan

- Sumber konfigurasi tetap berasal dari tabel CMS TV.
- Publisher membuat immutable snapshot revision.
- Snapshot membawa `system_settings`, `display_profiles`, `prayer_rules`, `state_assets`, `state_definitions`, `audio_rules`, `content`, `playlist_items`, dan `running_text`.
- Player memvalidasi snapshot, menyimpan Last-Known-Good, menerapkan tampilan, menghitung waktu salat dari snapshot, menjalankan playlist, dan kembali ke Home setelah satu putaran.
- Signed URL tidak disimpan dalam revision. Player tetap meminta URL media melalui gateway.
- Status pilot tetap menjadi batas server sementara. Istilah pilot dihilangkan dari antarmuka admin.

## Verifikasi berikutnya

1. Jalankan migration publisher di Supabase.
2. Buat satu konten manual, terbitkan, dan masukkan ke playlist target.
3. Jalankan preflight dan publikasi.
4. Pastikan `desired_revision_id` berubah pada perangkat target.
5. Pastikan Player menerapkan revision dan mengirim ACK.
6. Ubah Pengaturan Waktu Salat dan Theme, publish revision baru, lalu pastikan Player berubah tanpa hardcode.
7. Verifikasi siklus Home → slideshow → slideshow → Home pada browser produksi.
