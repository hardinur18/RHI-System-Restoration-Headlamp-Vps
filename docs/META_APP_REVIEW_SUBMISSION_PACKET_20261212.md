# Meta App Review Submission Packet — RHI System

Tanggal audit: 12 Desember 2026 (Asia/Jakarta)

- Aplikasi aktif: `polesheadlamp.id`
- App ID: `1629095461565823`
- Business: `rahmanshafashion` (`329276652382022`)
- Status aplikasi: diterbitkan
- Verifikasi bisnis: terverifikasi
- Tindakan wajib di App Dashboard: 0
- Submission: `1629117441563625` — **Sedang dalam proses peninjauan** (diverifikasi 14 Desember 2026)
- Produksi: `https://rhi.polesheadlamp.id/`
- API produksi: `https://api-rhi.polesheadlamp.id/`
- Source of truth: PostgreSQL RHI di VPS Hostinger

## Prinsip pengajuan

Jangan mengirim seluruh permission dalam satu submission spekulatif. Setiap permission harus memiliki fungsi yang hidup, akun/aset uji, instruksi reproduksi, serta rekaman layar yang memperlihatkan tindakan di RHI dan hasil di Meta. Pengajuan dibagi per gelombang agar kegagalan fitur eksperimen tidak menggagalkan fungsi operasional inti.

Submission aktif tidak boleh diubah atau ditarik selama review hanya untuk menambahkan permission baru. Paket berikutnya disiapkan terpisah dan dikirim setelah Meta menyelesaikan submission `1629117441563625`.

### Isi submission aktif (23 item)

- `leads_retrieval`
- `pages_user_timezone`
- `pages_user_locale`
- `pages_user_gender`
- `facebook_creator_marketplace_discovery`
- `instagram_creator_marketplace_discovery`
- `instagram_basic`
- `instagram_manage_messages`
- `pages_manage_metadata`
- `pages_show_list`
- `pages_read_engagement`
- `pages_manage_ads`
- `whatsapp_business_messaging`
- `whatsapp_business_management`
- `whatsapp_business_manage_events`
- `pages_messaging`
- `instagram_business_basic`
- `instagram_business_manage_messages`
- `business_management`
- `ads_read`
- `ads_management`
- Instagram Public Content Access
- Marketing API Access Tier

## Gelombang 1 — Operasional inti

### Permission

- Ads/CRM: `ads_read`, `ads_management`, `business_management`, `pages_manage_ads`, `pages_read_engagement`, `pages_show_list`, `pages_manage_metadata`, `leads_retrieval`, `catalog_management`, `read_insights`.
- Messenger/Page: `pages_messaging`, Human Agent, `pages_read_user_content`, `pages_manage_engagement`.
- Instagram: `instagram_basic`, `instagram_manage_messages`, `instagram_manage_insights`, `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_manage_insights`.
- WhatsApp: `whatsapp_business_management`, `whatsapp_business_messaging`, `whatsapp_business_manage_events`.
- Feature: Marketing API Access Tier dan Business Asset User Profile Access bila ditampilkan oleh dashboard.

### Alur reviewer

1. Login ke `https://rhi.polesheadlamp.id/` menggunakan akun reviewer terbatas.
2. Buka `/conversations/channel-settings`; sinkronkan Page, Instagram Business, dan WhatsApp Business milik aset uji.
3. Kirim satu pesan konsumen uji ke Messenger, Instagram DM, dan WhatsApp; verifikasi webhook masuk di Pusat Percakapan.
4. Balas secara manual dari RHI; tunjukkan pesan diterima di kanal asal. Human Agent hanya dipakai untuk balasan agen manusia dalam jendela yang diizinkan.
5. Buka `/ads/monitoring/overview` dan `/ads/monitoring/integrasi-iklan`; tampilkan akun iklan, campaign, ad set, ad, insight, serta spend.
6. Buka `/leads`; tarik lead form uji dan tunjukkan pemetaan lead ke CRM tanpa membuka data pelanggan produksi.
7. Ubah lead uji menjadi prospek/pesanan; tunjukkan conversion event idempotent di `/ads/monitoring/diagnostics`.
8. Untuk katalog, gunakan katalog/aset uji dan tunjukkan pembacaan atau pembaruan yang sesuai UI RHI.

## Gelombang 2 — Creator Marketplace dan content operations

### Permission

- Discovery: `instagram_creator_marketplace_discovery`, `facebook_creator_marketplace_discovery`.
- Partnership messaging: `instagram_creator_marketplace_messaging`.
- Branded content: `facebook_branded_content_ads_brand`, `instagram_branded_content_ads_brand`, `instagram_branded_content_brand`, `instagram_branded_content_creator`.
- Publishing/engagement: `instagram_content_publish`, `instagram_manage_comments`, `instagram_business_content_publish`, `instagram_business_manage_comments`, `instagram_manage_contents`, `instagram_manage_engagement`, `pages_manage_posts`, `pages_manage_engagement`.
- Feature: Instagram Public Content Access jika dibutuhkan oleh endpoint yang benar-benar didemokan.

### Alur reviewer

1. Buka `/ads/creator-marketplace`.
2. Cari creator dengan platform `Facebook + Instagram`, lalu ulangi dengan filter `Facebook` dan `Instagram`.
3. Tunjukkan pagination, follower insight yang diizinkan, detail profil minimum, dan tidak adanya ekspor data massal.
4. Buka percakapan folder Partnership dari akun uji dan kirim satu pesan yang ditulis serta dikonfirmasi manusia.
5. Tunjukkan idempotency: request yang sama tidak menghasilkan pesan ganda dan audit hanya menyimpan hash/metadata minimum.
6. Rekaman branded-content, partnership ad, publishing, dan moderasi komentar dibuat terpisah setelah masing-masing kontrol UI hidup dan dapat direproduksi.

## Gelombang 3 — Marketing messaging dan AI-assisted CRM

### Permission

- `pages_utility_messaging`
- `paid_marketing_messages`
- `marketing_messages_messenger`

Pengajuan hanya dilakukan setelah consent source, unsubscribe, frequency cap, template compliance, human handoff, dan audit log dapat didemokan. RHI tidak meminta `pages_user_gender` karena tidak diperlukan untuk tujuan operasional.

## Pengaturan aplikasi yang harus benar sebelum submit

- Privacy: `https://rhi.polesheadlamp.id/legal/privacy.html`
- Terms: `https://rhi.polesheadlamp.id/legal/terms.html`
- Data deletion: `https://rhi.polesheadlamp.id/legal/data-deletion.html`
- Website/reviewer URL: `https://rhi.polesheadlamp.id/`
- Ikon: logo resmi Poles Headlamp biru berbentuk lingkaran dari `public/polesheadlamp-app-logo-round-512.png`.
- App Domains hanya domain milik RHI; hapus domain generik Meta setelah memastikan tidak dipakai oleh redirect yang sah.

## Data Handling

- Processor/service provider access: **Yes**.
- Controller: wajib memakai nama badan/orang pengendali data yang benar secara hukum dan dikonfirmasi owner.
- Processor yang dideklarasikan sesuai arsitektur aktual: Hostinger/VPS, Supabase cloud lama selama masih menyimpan salinan pemulihan, Kirimdev, Google Drive/penyedia backup aktif, dan penyedia AI hanya saat integrasi AI memproses Data Platform.
- Tujuan: CRM, customer support, omnichannel messaging, ads measurement/management, creator collaboration, security, dan operations.
- Jawaban permintaan otoritas publik harus dikonfirmasi owner/legal; jangan diisi berdasarkan asumsi teknis.

## Bukti yang wajib disiapkan

- Akun reviewer terbatas tanpa akses ke data pelanggan produksi.
- Page, IG Business, WABA, ad account, lead form, catalog, dan creator test account yang dapat direproduksi.
- Satu video singkat per permission/feature atau per kelompok yang benar-benar memakai alur yang sama.
- Narasi tujuan, data minimum yang dibaca/ditulis, retensi, penghapusan, dan alasan permission.
- Diagnostics yang menunjukkan webhook, token scope, asset access, idempotency, dan error handling tanpa menampilkan token/secret.

## Gate pengiriman

Submission hanya dikirim setelah semua item berikut lulus:

1. PR produksi sudah di-merge dan ter-deploy ke VPS Hostinger.
2. Tiga halaman legal menampilkan dokumen legal sebenarnya, bukan fallback SPA.
3. Ikon resmi, domain, dan URL aplikasi sudah tersimpan di App Dashboard.
4. Data Handling telah dikoreksi dan dikonfirmasi owner.
5. Reviewer login serta aset uji dapat diakses tanpa bantuan internal.
6. Semua video dapat direproduksi dari awal sampai hasil akhir.
7. Scope di draft sama persis dengan fungsi yang ditunjukkan dalam build produksi.
