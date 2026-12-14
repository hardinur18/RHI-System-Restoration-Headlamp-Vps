# Meta App Review Scope Plan — RHI System

Tanggal audit: 12 Desember 2026 (Asia/Jakarta)
App: `polesheadlamp.id`
App ID: `1629095461565823`
Business: `rahmanshafashion` (`329276652382022`)

Pembaruan 14 Desember 2026: submission `1629117441563625` sudah dikirim dan berstatus **Sedang dalam proses peninjauan**. Submission ini tidak dapat diedit selama review. Endpoint bukti owned-content Gelombang 2 sudah aktif di produksi pada `/ads/meta-content-review`; permission tambahan tetap menunggu submission aktif selesai agar paket yang sedang ditinjau tidak terganggu.

## Keputusan utama

Targetnya adalah seluruh akses bisnis Meta yang benar-benar dipakai RHI System—bukan meminta setiap permission Meta tanpa fitur. Meta menilai setiap permission melalui fungsi yang hidup, langkah uji, dan rekaman layar. Permission yang belum memiliki fungsi reviewer-demonstrable dipisahkan ke gelombang berikutnya agar tidak menggagalkan paket inti.

## Kondisi saat audit

- App aktif dan business sudah verified.
- Webhook aktif untuk Page/Messenger, Instagram, dan WhatsApp Business.
- RHI sudah memiliki inbox omnichannel, penyimpanan webhook, Ads/Lead/Catalog integration, CRM, dan event conversion.
- Submission App Review `1629117441563625` sudah dikirim dengan 23 permission/feature dan sedang ditinjau Meta.
- URL legal lama di apex `polesheadlamp.id` gagal TLS. Dokumen legal publik baru disiapkan sebagai file statis di host produksi RHI.
- Form Data Handling salah menyatakan tidak ada processor. Faktanya arsitektur menggunakan penyedia infrastruktur dan harus dideklarasikan dengan benar.
- Branch ini menambahkan modul Creator Discovery Facebook + Instagram dan Creator Partnership Messaging. Shortlist, partnership-permission manager, partnership creative builder, serta content operations tetap menjadi gate sebelum seluruh Gelombang 2 diajukan.

## Arsitektur produksi yang menjadi sumber kebenaran

- Frontend, gateway API, PostgreSQL, Auth, Storage, Realtime, Edge Functions, webhook Meta, dan scheduler produksi berjalan pada VPS Hostinger RHI (`rhi.polesheadlamp.id` dan `api-rhi.polesheadlamp.id`).
- Cutover operasional ke VPS selesai pada 10 November 2026. Project Supabase cloud lama dibekukan read-only dan hanya dipertahankan sebagai sumber pemulihan sementara; project lama tidak boleh menerima transaksi baru.
- Modul Creator Marketplace memakai URL dan service-role runtime pada VPS. Catatan idempotensi serta audit pesan ditulis ke `kv_store_f781cd00` di PostgreSQL RHI Hostinger, bukan ke database cloud lama.
- Perubahan produksi harus berbasis repo `RHI-System-Restoration-Headlamp-Vps`, branch `chore/vps-isolated-migration`. Repo aplikasi lama bukan target deploy produksi.

## Gelombang 1 — Core Ads, CRM, dan Omnichannel

Permission/feature yang akan diajukan bersama karena fungsi dan bukti sudah tersedia:

### Ads, insight, lead, dan catalog

- `ads_read`
- `ads_management`
- `business_management`
- `pages_manage_ads`
- `pages_read_engagement`
- `pages_show_list`
- `pages_manage_metadata`
- `leads_retrieval`
- `catalog_management`
- `read_insights`
- Business Asset User Profile Access
- Marketing API Access Tier

### Messenger dan Facebook Page

- `pages_messaging`
- Human Agent
- `pages_read_user_content`
- `pages_manage_engagement`
- `pages_manage_posts` hanya bila fungsi posting/moderasi sudah dapat didemokan dalam build reviewer.

### Instagram business dan messaging

- `instagram_basic`
- `instagram_manage_messages`
- `instagram_manage_insights`
- `instagram_business_basic`
- `instagram_business_manage_messages`
- `instagram_business_manage_insights`

### WhatsApp Business

- `whatsapp_business_management`
- `whatsapp_business_messaging`
- `whatsapp_business_manage_events`

### Bukti reviewer

1. Login ke RHI System dengan akun reviewer.
2. Buka Channel Settings dan sinkronkan aset Meta.
3. Tampilkan Page, Instagram, dan WhatsApp yang terhubung.
4. Kirim pesan uji dari akun konsumen lalu tunjukkan webhook masuk ke Unified Inbox.
5. Balas dari RHI dan tunjukkan pesan diterima di kanal asal.
6. Buka Ads Monitoring dan tunjukkan akun, campaign, ad set, ad, spend, insight, lead, dan atribusi.
7. Ubah satu lead uji menjadi prospek/pesanan dan tunjukkan event conversion idempotent di diagnostics.

## Gelombang 2 — Creator Marketplace, Partnership Ads, dan Content Operations

Ini mencakup permintaan Facebook Creator Marketplace dan Instagram Creator Marketplace.

### Paket bukti read-only yang sudah production-ready

- `pages_read_user_content`
- `read_insights`
- `instagram_manage_insights`
- `catalog_management`

RHI menampilkan Page milik bisnis, post Page, insight Page, akun/media/komentar/insight Instagram, serta katalog dan produk pada `/ads/meta-content-review`. Endpoint dibatasi permission internal `monitoring.marketing.view`, menolak akses anonim, hanya membaca aset yang dikonfigurasi server, dan tidak mengirim token atau app secret ke browser. Detail verifikasi ada di `docs/META_APP_REVIEW_WAVE_2_EVIDENCE_20261214.md`.

### Discovery dan marketplace

- `instagram_creator_marketplace_discovery`
- `facebook_creator_marketplace_discovery`
- `instagram_creator_marketplace_messaging`
- Instagram Public Content Access

Catatan: implementasi utama memakai Creator Discovery API dengan `platform=any`, `facebook`, `instagram`, atau `both`. Karena App Dashboard aplikasi aktif menampilkan `facebook_creator_marketplace_discovery` dan `instagram_creator_marketplace_discovery` sebagai permission terpisah, keduanya diajukan dengan rekaman yang menunjukkan filter platform serta hasil Facebook dan Instagram. Hal ini menghindari ketidakjelasan bagi reviewer tentang akses discovery lintas platform.

### Branded content dan partnership ads

- `facebook_branded_content_ads_brand`
- `instagram_branded_content_ads_brand`
- `instagram_branded_content_brand`
- `instagram_branded_content_creator`

### Content publishing dan engagement

- `instagram_content_publish`
- `instagram_manage_comments`
- `instagram_business_content_publish`
- `instagram_business_manage_comments`
- `instagram_manage_contents`
- `instagram_manage_engagement`
- `pages_manage_posts`
- `pages_manage_engagement`
- Page Mentions hanya jika alur mention benar-benar digunakan.

### Modul yang wajib tersedia sebelum diajukan

1. Creator Discovery: pencarian/filter kreator Facebook dan Instagram, follower insight lintas platform, pagination, serta detail yang diizinkan. Gunakan endpoint `/{IG_USER_ID}/creator_marketplace_creators` dengan `platform=any`. Standard Access dipakai untuk data uji; data nyata memerlukan Advanced Access.
2. Creator Shortlist: simpan alasan pemilihan, owner internal, status, dan audit trail.
3. Creator Messaging: ambil percakapan folder `PARTNERSHIP` dan kirim satu pesan yang ditulis serta dikonfirmasi manusia. Tidak ada bulk-send; idempotency dan audit hash wajib aktif.
4. Partnership Permission: tampilkan status izin branded-content/partnership ads dari kreator.
5. Partnership Creative Builder: memilih post yang sudah diberi izin dan membuat creative sponsor tanpa menyalin konten.
6. Content Operations: publish draft, moderasi komentar, dan audit siapa yang melakukan tindakan.

### Bukti reviewer

- Rekaman terpisah untuk discovery, messaging, branded-content permission, partnership ad creation, publishing, dan comment moderation.
- Setiap rekaman menunjukkan tindakan di UI RHI, request Meta yang relevan, hasil di aset uji, dan alasan data minimum yang digunakan.
- Demo messaging memakai brand dan creator test account yang menerima undangan tester. Rekaman harus menunjukkan pesan masuk ke folder Partnership di Instagram dan balasan terbaca kembali di RHI.

## Gelombang 3 — Marketing Messaging dan AI-assisted CRM

Permission hanya diajukan setelah opt-in, template, preference center, human handoff, dan audit log aktif:

- `pages_utility_messaging`
- `paid_marketing_messages`
- `marketing_messages_messenger`
- Human Agent sudah masuk Gelombang 1.
- Permission locale/timezone hanya bila dipakai untuk routing nyata.
- `pages_user_gender` tidak diajukan karena tidak diperlukan.

Kontrol minimum:

- bukti consent dan sumber consent;
- unsubscribe/stop lintas kanal;
- frequency cap;
- jendela pesan dan template compliance;
- penanda respons AI;
- tombol ambil alih oleh manusia;
- larangan keputusan final otomatis untuk harga, pembayaran, refund, dan kontrak kreator;
- log prompt/output yang telah disanitasi dan retensi terbatas.

## Permission yang tidak diajukan saat ini

- Live Video API, event/upcoming-event, shopping tag, Threads, gaming, personal profile/friends, dan data sensitif: belum ada kebutuhan operasional atau fitur reviewer-demonstrable.
- `manage_app_solution`: hanya relevan jika RHI menjadi Tech Provider yang memasang solusi untuk bisnis pihak ketiga.
- `pages_user_gender`: tidak diperlukan untuk operasi dan menambah risiko privasi.
- App Install Ads use case: tidak relevan karena RHI bukan aplikasi mobile consumer.

## Jawaban Data Handling yang harus diperbaiki

- Processor/service provider access: **Yes**.
- Controller: nama bisnis legal/operasional yang benar; jangan menggunakan nama akun secara otomatis bila bukan nama badan/usaha.
- Processor yang perlu dideklarasikan sesuai implementasi nyata: Meta; Hostinger/VPS sebagai host utama; Supabase selama salinan cloud pemulihan masih menyimpan data; Kirimdev untuk koneksi WhatsApp; Google Drive/penyimpanan backup yang aktif; dan penyedia AI hanya setelah fitur AI diaktifkan. Cloudflare hanya dicantumkan jika proxy/CDN diaktifkan dan benar-benar memproses trafik aplikasi, bukan semata-mata DNS.
- Tujuan: CRM, customer support, messaging, ads measurement/management, creator collaboration, security, dan operations.
- Data minimization, access control, deletion, incident response, dan review permintaan pemerintah harus dijelaskan konsisten dengan kebijakan publik.

## URL dan konfigurasi aplikasi

Sesudah deploy, gunakan URL HTTPS publik tanpa login:

- Privacy Policy: `https://rhi.polesheadlamp.id/legal/privacy.html`
- Terms: `https://rhi.polesheadlamp.id/legal/terms.html`
- Data Deletion: `https://rhi.polesheadlamp.id/legal/data-deletion.html`
- Site URL: `https://rhi.polesheadlamp.id/`

Domain apex `polesheadlamp.id` baru dipakai setelah DNS dan TLS apex valid. Hapus domain Meta generik (`developers.facebook.com`, `facebook.com`, `www.facebook.com`, `web.facebook.com`) dari App Domains karena bukan domain milik RHI.

## Gate sebelum perubahan App Dashboard

- Legal pages live dan lolos HTTP/TLS test.
- Reviewer account dan aset uji tersedia tanpa data pelanggan produksi.
- Semua screencast dapat direproduksi.
- Data Handling telah diverifikasi oleh owner karena merupakan pernyataan hukum.
- Permission dipilih per gelombang, bukan satu batch spekulatif.
- Perubahan permission, data handling, URL, dan pengiriman App Review dilakukan hanya setelah konfirmasi tindakan final.

## Definisi selesai

1. Gelombang 1 dikirim dan lolos App Review.
2. Modul Creator Marketplace lengkap, lalu Gelombang 2 dikirim dan lolos.
3. Consent, handoff, dan AI governance lengkap, lalu Gelombang 3 dikirim dan lolos.
4. Diagnostics menunjukkan token aktif, webhook sehat, scope yang disetujui, asset access, dan event tracking tanpa data rahasia di browser.
