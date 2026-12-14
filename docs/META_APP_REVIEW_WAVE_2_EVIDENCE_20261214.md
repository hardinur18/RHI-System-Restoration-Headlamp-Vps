# Meta App Review — Wave 2 Read-only Evidence

Tanggal verifikasi: 14 Desember 2026 (Asia/Jakarta)

- App: `polesheadlamp.id`
- App ID: `1629095461565823`
- Business ID: `329276652382022`
- Submission aktif: `1629117441563625` — sedang dalam proses peninjauan
- Source commit: `bfe781106ac6f835f69c5c192e802d19186ab253`
- Reviewer UI: `https://rhi.polesheadlamp.id/ads/meta-content-review`
- API: `GET /functions/v1/make-server-f781cd00/meta/creator-marketplace/content-review`

## Permission yang dibuktikan oleh alur ini

- `pages_read_user_content`
- `read_insights`
- `instagram_manage_insights`
- `catalog_management`

Alur juga memakai permission fondasi yang sudah ada pada submission aktif: `pages_show_list`, `pages_read_engagement`, `instagram_basic`, dan `business_management`.

## Fungsi reviewer

1. Login dengan akun reviewer terbatas yang memiliki `monitoring.marketing.view`.
2. Buka `/ads/meta-content-review`.
3. Verifikasi daftar Facebook Page milik bisnis dan post terbaru tiap Page.
4. Verifikasi insight engagement Page untuk rentang 14 hari.
5. Verifikasi akun Instagram Business terkait, media terbaru, komentar media pertama, dan insight reach.
6. Verifikasi katalog bisnis dan daftar produk.
7. Tekan **Muat ulang** untuk mengulangi request read-only.

## Hasil smoke produksi

Smoke test autentik yang dijalankan sesudah deployment menghasilkan:

- Owner: HTTP `200`
- Tanpa login: HTTP `401`
- Facebook Page: `4`
- Post Page: `8`
- Instagram Business account: `3`
- Media Instagram: `6`
- Katalog: `1`
- Diagnostik Graph API: `0`
- Key bernama token/app secret pada response: `0`
- Fixture Auth/profile sementara: terhapus
- Penulisan data bisnis: `0`

Laporan privat produksi tersimpan di `/opt/rhi/migration/meta-content-review-production-smoke.json`. Laporan tidak berisi token, password, atau data pelanggan.

## Guardrail teknis

- Hanya aset milik bisnis yang ID dan credential-nya dikonfigurasi server yang dibaca.
- Token, app secret, dan appsecret proof tidak dikirim ke frontend.
- Endpoint menolak akses anonim dan memerlukan permission internal `monitoring.marketing.view`.
- Alur hanya membaca data; tidak membuat, mengubah, atau menghapus konten Meta.
- Pesan error dipotong dan parameter `access_token` disanitasi.
- Konten publik tidak diekspor massal, dijual, atau dipakai untuk sensitive profiling.

## Deployment dan rollback

- Backend ESZIP produksi: versi `481`.
- Backend SHA-256: `7eafb9e4de172a9d7ac7781048da63dfdbf7b909be0c88ea5ed4a0c7416612a9`.
- Frontend release: `/var/www/rhi/releases/production-bfe781106ac6-meta-content-review`.
- Backend dan frontend memiliki rollback artifact terverifikasi.
- Route `/`, `/login/`, dan `/ads/meta-content-review` lolos smoke HTTP setelah symlink produksi dipindahkan.

## Gate submit

Paket ini belum boleh dimasukkan ke submission baru selama `1629117441563625` masih ditinjau. Setelah review selesai:

1. Pastikan permission tetap tersedia di dashboard Meta.
2. Rekam satu video singkat alur di atas menggunakan akun/aset reviewer, tanpa membuka token atau data pelanggan.
3. Isi narasi penggunaan minimum untuk empat permission.
4. Jalankan ulang smoke produksi.
5. Submit sebagai paket terpisah agar hasil review Gelombang 1 tidak terganggu.
