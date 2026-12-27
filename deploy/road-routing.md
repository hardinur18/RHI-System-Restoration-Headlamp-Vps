# Rute teknisi RHI

Data jalan berasal dari © kontributor OpenStreetMap (ODbL), ekstrak Java Geofabrik.
Versi awal memakai data 26 Desember 2026. Estimasi memakai profil mobil tanpa
lalu lintas langsung. Batas area layanan ada di `scripts/local-road-route.py`.
Jalan tol disaring saat pembuatan data dan saat permintaan rute.

1. Gunakan direktori kosong, Python 3.12, osmium 4.4.0 dan pyvalhalla 3.9.3.
   Jalankan `python /path/to/scripts/build-road-tiles.py java.osm.pbf --md5 CHECKSUM`
   dengan checksum dari Geofabrik untuk ekstrak yang dipilih.
2. Untuk UAT, letakkan direktori kerja di `.migration-local/jabodetabek-road`
   dengan interpreter di `env/bin/python`. Jalankan `npm run dev:uat`.
3. VPS menggunakan `/opt/rhi-road` berisi `lib/` untuk wheel pyvalhalla Linux,
   `tiles/`, dan `route.py` dari `scripts/local-road-route.py`. Buat ulang
   `config.json` di VPS menggunakan `valhalla.get_config(tile_extract='', tile_dir='tiles')`
   serta `service_limits.allow_hard_exclusions=true` agar jalur absolut valid.
   Aktifkan `rhi-road.service` dan periksa rute loopback port 18473 sebelum
   memuat ulang Nginx. Hanya konfigurasi frontend RHI yang meneruskan POST
   `/__rhi/road/route`. Badan permintaan berisi koordinat tanpa identitas klien.
4. Jalankan `node scripts/test-schedule-travel.mjs`, lalu ulangi dengan
   `--local` untuk data uji melalui proksi UAT atau `--production` untuk
   rute publik RHI dengan titik simulasi. Data pesanan dan prospek selalu
   disimulasikan di memori. Bangun rilis dengan
   `node scripts/build-vps-preview.mjs --production`.
5. Bila harus kembali ke versi sebelumnya, pulihkan tautan `current` frontend
   lebih dulu. Pertahankan layanan rute untuk tab yang masih memakai versi baru.
