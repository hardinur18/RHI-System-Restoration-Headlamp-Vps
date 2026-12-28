# RHI • Catatan pengujian lokal 28 Desember 2026

Status perubahan masih lokal. Belum ada migrasi produksi, perubahan konfigurasi, commit, atau deploy dalam pekerjaan ini.

## Yang berubah

- Form booking Prospek menyimpan prospek dan booking dalam satu transaksi. Versi booking diambil saat form dibuka. Jika gagal atau bertabrakan, muat jadwal terbaru sebelum mengulang. Aturan perjalanan yang sudah ada tetap dipakai.
- Halaman kunjungan teknisi membaca jadwal harian tiap 60 detik saat terlihat, juga saat koneksi kembali. Pembaruan otomatis berhenti selama detail dibuka. Revisi pesanan diperiksa server saat simpan. Versi lama ditolak bila PIC sudah mengubah pesanan.
- Foto baru yang gagal dikaitkan karena penolakan pasti dibersihkan. Jika jawaban server hilang, bukti dipertahankan untuk diperiksa. Draf masih di memori tab. Menutup paksa aplikasi bisa menghilangkan draf. Periksa status sebelum mengirim ulang.
- Jadwal ulang dan batal dikeluarkan dari urutan kunjungan. Estimasi menggunakan rute mobil dengan filter tol, tanpa lalu lintas langsung. Titik kosong memutus rute. Periksa tujuan di Maps jika estimasi tidak tersedia.
- Pesanan dan Prospek merender satu tata letak sesuai lebar layar. Urutan halaman data memakai ID untuk memecah nilai tanggal yang sama. Rekonsiliasi komisi mencakup periode terkunci dan dibayar yang lebih lama dari 550 hari. Tidak ada perubahan persentase akad.
- Dashboard Owner memperingatkan kegagalan atau keterlambatan backup, izin Drive yang mendekati kedaluwarsa, dan pemakaian disk mulai 90%. Pemeriksaan per jam. Jika status lebih dari dua jam, tampilkan status belum terkonfirmasi. Tidak ada pengiriman pesan ke pihak luar.

## Bukti lokal

- TypeScript frontend dan build Vite dengan konfigurasi uji lulus. Uji browser memakai profil sementara, respons API simulasi dan data sintetis. Daftar kunjungan muncul dalam 797–823 ms di tiga skenario pada mesin ini. Angka ini tidak mewakili HP teknisi di lapangan.
- Uji browser mencakup PWA, desktop, pergantian hari, izin, shift, OTW, kegagalan jaringan, foto, tanda tangan, pengajuan QC, penggantian foto dan pemulihan setelah gagal.
- Uji PostgreSQL sementara memakai PGlite 0.6.4 dan skema minimal. Pembatalan transaksi, konflik versi, aktivasi ulang migrasi, hak akses fungsi dan ringkasan backup diuji. Uji handler memakai transport simulasi. Belum diuji terhadap seluruh trigger, data, dan konfigurasi VPS.
- Uji 603 prospek dan 50.103 pesanan memeriksa jumlah baris, pembatalan ketika pindah halaman, penolakan akses, serta tidak adanya pengulangan otomatis pada jalur simpan umum. Ini tidak mengukur kebutuhan memori untuk data produksi.
- Untuk mengulangi pengujian baru, jalankan `node scripts/test-operational-data.mjs` serta `node --experimental-strip-types scripts/test-operational-consistency.mjs` di Node 24. Instal PGlite di direktori uji terpisah dan arahkan RHI_PGLITE ke path absolut dist/index.js modul tersebut. Python 3 dibutuhkan untuk simulasi pemeriksa backup. Uji browser menerima direktori build uji sesuai petunjuk scripts/test-technician-startup.mjs.

## Sebelum rilis

1. Hasil pemeriksaan baca saja pada 28 Desember menunjukkan disk VPS sekitar 92% terpakai. Izin Google Drive 7 hari perlu disambungkan kembali oleh pemilik. Salinan Drive terakhir yang tercatat 13 November 2026 pukul 04.00 WIB. Pastikan ruang cukup dan verifikasi backup baru beserta file media dan uji pemulihan di lingkungan terpisah. Lima checksum backup harian VPS cocok, namun paket harian tidak memuat isi berkas storage.
2. Uji di salinan staging lengkap. Terapkan migrasi 202612282300 lalu 202612282310 sebelum backend. Sinkronkan skema API, pasang modul backend termasuk operational_writes.ts, lalu pemeriksa backup dan frontend. Gunakan konfigurasi lingkungan yang benar. Jangan menerbitkan build uji.
3. Periksa dashboard Owner, ketiadaan peringatan bagi role lain, booking CS, validasi perjalanan, perubahan bersamaan oleh PIC, dan bukti pembayaran sebelum serta sesudah laporan teknisi. Bandingkan satu periode komisi dengan rekap Owner. Uji juga di Android lama, terutama saat pindah aplikasi.
4. Jika hasil tidak sesuai, kembalikan frontend ke versi sebelumnya terlebih dahulu, kemudian backend dan pemeriksa backup bila perlu. Pertahankan tabel dan revisi tambahan selama evaluasi. Hindari pemulihan database yang menimpa transaksi baru.
