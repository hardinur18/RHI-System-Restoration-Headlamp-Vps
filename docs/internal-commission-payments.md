# Pencatatan pembayaran Komisi Internal

Owner memilih periode tanggal lead, meninjau hak tiap orang, lalu mengunci periode. Kunci periode membuat satu beban komisi. Pencatatan transfer dilakukan setelah transfer bank berhasil. Aplikasi tidak mengirim dana.

- Gunakan **Pembayaran → Catat bayar** untuk setiap penerima. Nominal awal mengikuti sisa hak dan bisa dikurangi. Rekening bank aktif dan tanggal transfer wajib diisi. Foto JPEG atau PNG hingga 1,5 MiB dan catatan bersifat opsional.
- Riwayat menampilkan saldo per periode dan rincian transfer periode terpilih. Saat respons terputus, periksa riwayat sebelum mencatat ulang. Catatan yang tersimpan tidak dapat diubah atau dihapus melalui aplikasi.
- Saldo yang belum dibayar tetap pada periode asal. Tanggal pelunasan beban mengikuti tanggal transfer terakhir setelah seluruh penerima lunas. Waktu input tercatat terpisah pada riwayat aktivitas.
- Rekonsiliasi membandingkan hak terbaru dengan semua hak yang pernah dikunci untuk periode asal, termasuk tambahan yang sudah disetujui. Owner dapat memasukkan selisih positif atau menunda dengan alasan. Koreksi negatif perlu ditinjau manual. Perubahan nominal mengharuskan peninjauan ulang. Periode lama yang sudah lunas tanpa rincian tetap ditampilkan sebagai lunas tanpa membuat bukti fiktif.

## Pengujian lokal

Gunakan Node 24 dan dependensi proyek. Untuk tes database, sediakan @electric-sql/pglite versi 0.6.4 di lingkungan tes atau arahkan RHI_PGLITE ke berkas dist/index.js instalasi terpisah. Untuk uji UI, tetapkan CHROME_PATH bila lokasi Chrome berbeda.

```sh
npm run typecheck:finance
node scripts/test-internal-commission-contract.mjs
node scripts/test-operational-expense-accounting-contract.mjs
node scripts/test-commission-payments.mjs
npm run build
node scripts/test-commission-payments-ui.mjs
```

Tes database memakai PostgreSQL sementara, tabel pendukung simulasi dan fungsi pencatatan beban dari migrasi proyek. Tes UI memakai data simulasi dan profil browser terpisah. Keduanya tidak mengakses transaksi produksi.

## Urutan integrasi

1. Tinjau dan uji migrasi 202612302200_internal_commission_payments.sql setelah migrasi ledger komisi dan beban operasional di lingkungan uji terisolasi.
2. Rilis fungsi server beserta commission_payments.ts, kemudian frontend. Klien lama tidak lagi dapat menandai seluruh periode lunas sekaligus.
3. Pastikan Owner dapat memuat ringkasan, daftar rekening bank dan riwayat. Verifikasi pembayaran parsial, pelunasan, bukti dan perubahan hak lintas periode dengan data uji. Pastikan jumlah beban tetap satu per periode.
4. Jika perlu pemulihan, hentikan input pembayaran, kembalikan frontend serta server ke versi sebelumnya, dan pertahankan tabel bukti, catatan pembayaran dan pengaman pelunasan. Jangan mengaktifkan pelunasan massal atau menghapus catatan untuk memulihkan tampilan.
