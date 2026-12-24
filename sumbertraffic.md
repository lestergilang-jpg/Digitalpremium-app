# Rancangan Fitur Tab Traffic Analitik Dashboard (`sumbertraffic.md`)

Dokumen ini merancang fitur **Tab Traffic Analitik** di halaman utama dashboard (`http://localhost:3000/dashboard` — [index.tsx](file:///d:/coding/Digitalpremium-app/apps/dashboard/src/routes/dashboard/index.tsx)) agar pemilik toko tidak hanya melihat statistik **Revenue & Profit**, tetapi juga mengetahui **jumlah pengunjung harian/real-time, asal sumber traffic, funnel konversi, hingga omzet yang dihasilkan masing-masing sumber traffic**.

---

## 1. Apakah Bisa Dibuat Langsung di Sistem Ini?

**Bisa 100%, dan jauh lebih akurat daripada Google Analytics standar** jika dibuat sebagai **First-Party Analytics** (frontend `apps/landingpage` → API `apps/api` → PostgreSQL + Redis → `apps/dashboard`):

1. **Anti-AdBlocker:** Script tracking berjalan di domain API sendiri (`api.digitalpremium.id`), sehingga tidak diblokir oleh AdBlocker / Safari ITP / Brave Shield seperti `gtag.js`.
2. **Terhubung Langsung ke Data Transaksi Asli:** Google Analytics tidak tahu apakah order QRIS/Wallet benar-benar lunas atau batal. Dengan First-Party Analytics, kita bisa menyambungkan sesi pengunjung langsung ke tabel `transaction` / `voucher` / `storefront_order` untuk menghitung **Conversion Rate (%) dan Omzet (Rp) per Sumber Traffic**.
3. **Mendukung Multi-Tenant Otomatis:** Setiap tenant (`paytronik`, `papapremium`, `rojolapak`) punya data pengunjung terpisah otomatis per schema, dan sinkron dengan filter periode yang sudah ada di `/dashboard` (`realtime`, `today`, `yesterday`, `last_7_days`, `last_30_days`, `custom_day`, `custom_month`, `custom_year`).

---

## 2. Fitur & Metrik yang Disarankan (Dari Dasar hingga Lanjutan)

### A. KPI Utama (4 Kartu Ringkas di Atas)
1. **Pengunjung Unik (*Unique Visitors*):**
   - Dihitung berdasarkan `visitor_id` (UUID acak non-PII di `localStorage`) — 1 orang yang me-refresh atau membuka 10 halaman tetap dihitung **1 pengunjung**, lengkap dengan indikator `% vs periode sebelumnya`.
   - Ditambah badge live: **`🟢 X Online Sekarang`** (pengunjung aktif 5 menit terakhir dari **Redis**, hampir nol beban ke database).
2. **Total Sesi & Pageviews:**
   - Jumlah sesi kunjungan (`session_id` dengan timeout 30 menit tidak aktif) dan total halaman dilihat (`avg. pages/session`).
3. **Conversion Rate (CR %):**
   - Persentase sesi kunjungan yang berujung menjadi **Order Lunas** (`Order Lunas ÷ Total Sesi × 100%`).
4. **Pendapatan Web & Revenue per Visitor (RPV):**
   - Total omzet yang teratribusi dari pengunjung web + rata-rata nilai per 1 pengunjung.

### B. Sumber Traffic (*Traffic Sources & Attribution*)
Otomatis mendeteksi asal pengunjung dari **UTM parameter** (`?utm_source=...&utm_medium=...&utm_campaign=...`), **HTTP `document.referrer`**, serta **Short Link (`/l/:code`)**:

| Channel | Aturan Deteksi Otomatis |
| :--- | :--- |
| **TikTok** | `utm_source=tiktok` atau referrer `tiktok.com` / `vt.tiktok.com` / UA `TikTok` |
| **Instagram** | `utm_source=instagram` / `ig` atau referrer `instagram.com` / `l.instagram.com` / UA `Instagram` |
| **Google Search** | Referrer `google.*`, `bing.com`, `yahoo.com`, `duckduckgo.com` (atau `utm_source=google`) |
| **WhatsApp** | `utm_source=wa` / `whatsapp` atau referrer `wa.me` / `api.whatsapp.com` / `web.whatsapp.com` |
| **Telegram / Discord** | `utm_source=telegram` / `discord` atau referrer `t.me` / `telegram.org` |
| **Facebook / Threads / X** | Referrer `facebook.com`, `fb.com`, `l.facebook.com`, `threads.net`, `t.co`, `x.com` |
| **Short Link (`/l/:code`)** | Pengunjung yang diarahkan dari fitur Short URL internal |
| **Direct / Langsung** | Tidak ada UTM & referrer kosong / dari domain toko sendiri |
| **Referral Lain** | Domain eksternal lainnya (disimpan `referrer_domain`-nya) |

**Tabel Rincian per Sumber Traffic (Fitur Paling Berguna):**
Menampilkan kolom: `Sumber` | `Pengunjung` | `Sesi` | `Lihat Produk` | `Order Lunas` | `Conv. Rate` | `Total Omzet (Rp)`
> *Contoh manfaat nyata:* Kamu bisa melihat kalau TikTok membawa 1.200 pengunjung tapi hanya 8 order, sementara Google Search membawa 250 pengunjung dengan 35 order.

### C. Grafik Tren & Jam Ramai Pengunjung
1. **Grafik Pengunjung vs Order:** Line/Area Chart mengikuti granularitas `StatisticService` (`hour` untuk hari ini/kemarin, `day` untuk 7–30 hari, `month` untuk tahunan).
2. **Jam Puncak Traffic:** Membandingkan jam ramai pengunjung dengan jam ramai checkout untuk menentukan jadwal optimal **Flash Sale** atau **Broadcast WA/Email**.

### D. Funnel Konversi Storefront (*Customer Journey*)
Melacak 4 tahap perjalanan pembeli di web:
1. **Landing / Visit** (masuk ke website)
2. **View Product** (membuka `/product/[slug]` atau detail produk)
3. **Open Checkout / Add to Cart** (klik tombol beli / buka modal checkout / tambah keranjang)
4. **Order Lunas** (`PAID`)

> Dari funnel ini langsung ketahuan titik bocornya: apakah trafik kurang, atau orang banyak lihat produk tapi batal di modal checkout (misalnya karena stok habis, harga terlalu tinggi, atau kendala login Google di in-app browser).

### E. Halaman Populer, Perangkat & Wilayah
1. **Top Pages & Produk Terpopuler:** Halaman `/product/netflix`, `/product/spotify`, `/redeem`, `/account` paling sering dikunjungi beserta jumlah order masing-masing.
2. **Perangkat, OS & In-App Browser Detector:**
   - Mobile Android vs iPhone (iOS) vs Desktop.
   - Deteksi **In-App Browser** (TikTok WebView, Instagram WebView, FB WebView) — sangat krusial untuk bisnis digital karena Google OAuth & tampilan QRIS sering bermasalah di WebView bawaan TikTok/IG.
3. **Negara / Wilayah (Gratis via Header Cloudflare):** Memanfaatkan `cf-ipcountry` dan `cf-ipcity` (jika tersedia) yang sudah melewati Cloudflare tanpa biaya API GeoIP eksternal.

### F. UTM Link Builder Mini (Bonus Praktis di Tab Traffic)
Widget kecil di tab Traffic Analitik untuk admin membuat link kampanye dalam 2 klik (pilih sumber: TikTok Bio / IG Story / WA Blast / Telegram + nama campaign) → langsung menghasilkan URL siap pakai seperti:
`https://paytronik.digitalpremium.id/?utm_source=tiktok&utm_medium=bio&utm_campaign=promo_gajian`

---

## 3. Desain Database (Hemat Storage & Anti-Lemot)

Agar tidak mengulang masalah tabel besar yang memperlambat PostgreSQL, tracking didesain dengan 3 prinsip: **Filter Bot**, **Session-Centric**, dan **Pre-Aggregated Daily Summary + TTL Cleanup**.

### A. Tabel `traffic_session` (1 Row per Sesi 30 Menit)
```sql
CREATE TABLE IF NOT EXISTS "${schema}"."traffic_session" (
  "id"                UUID PRIMARY KEY, -- di-generate di frontend / server sebagai session_id
  "visitor_id"        VARCHAR(64) NOT NULL,
  "customer_account_id" UUID NULL, -- terisi jika user login Google
  "source_channel"    VARCHAR(40) NOT NULL DEFAULT 'DIRECT',
  "referrer_url"      TEXT NULL,
  "referrer_domain"   VARCHAR(255) NULL,
  "utm_source"        VARCHAR(100) NULL,
  "utm_medium"        VARCHAR(100) NULL,
  "utm_campaign"      VARCHAR(150) NULL,
  "utm_content"       VARCHAR(150) NULL,
  "landing_path"      VARCHAR(255) NOT NULL DEFAULT '/',
  "entry_product_slug" VARCHAR(120) NULL,
  "pageviews_count"   INTEGER NOT NULL DEFAULT 1,
  "viewed_product"    BOOLEAN NOT NULL DEFAULT FALSE,
  "started_checkout"  BOOLEAN NOT NULL DEFAULT FALSE,
  "converted_orders"  INTEGER NOT NULL DEFAULT 0,
  "converted_revenue" BIGINT NOT NULL DEFAULT 0,
  "device_type"       VARCHAR(20) NOT NULL DEFAULT 'desktop', -- mobile | tablet | desktop
  "os_name"           VARCHAR(40) NULL, -- Android | iOS | Windows | macOS
  "browser_name"      VARCHAR(40) NULL, -- Chrome | Safari | TikTok | Instagram | Edge
  "is_in_app_browser" BOOLEAN NOT NULL DEFAULT FALSE,
  "country_code"      VARCHAR(8) NULL, -- dari header cf-ipcountry
  "started_at"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "last_seen_at"      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_session_started"
  ON "${schema}"."traffic_session" ("started_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_session_channel_started"
  ON "${schema}"."traffic_session" ("source_channel", "started_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_session_visitor_started"
  ON "${schema}"."traffic_session" ("visitor_id", "started_at" DESC);
```

### B. Tabel `traffic_event` (Pageview & Funnel Event dengan TTL 90 Hari)
```sql
CREATE TABLE IF NOT EXISTS "${schema}"."traffic_event" (
  "id"             BIGSERIAL PRIMARY KEY,
  "session_id"     UUID NOT NULL REFERENCES "${schema}"."traffic_session"("id") ON DELETE CASCADE,
  "visitor_id"     VARCHAR(64) NOT NULL,
  "event_type"     VARCHAR(30) NOT NULL DEFAULT 'PAGEVIEW', -- PAGEVIEW | VIEW_PRODUCT | BEGIN_CHECKOUT
  "path"           VARCHAR(255) NOT NULL,
  "product_slug"   VARCHAR(120) NULL,
  "created_at"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_event_type_created"
  ON "${schema}"."traffic_event" ("event_type", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_event_path_created"
  ON "${schema}"."traffic_event" ("path", "created_at" DESC);
```
> **Cleanup Otomatis (TTL):** Tambahkan pembersihan otomatis data `traffic_event` yang lebih tua dari **90 hari** di `LogTtlService` (`apps/api/src/modules/cron/log-ttl.service.ts`) agar ukuran tabel tetap ringan selamanya.

### C. Kolom Tambahan untuk Attribusi Order (Opsional & Non-Breaking)
Tambahkan kolom nullable di `transaction` & `storefront_order`:
```sql
ALTER TABLE "${schema}"."transaction"
  ADD COLUMN IF NOT EXISTS "traffic_session_id" UUID NULL;
ALTER TABLE "${schema}"."storefront_order"
  ADD COLUMN IF NOT EXISTS "traffic_session_id" UUID NULL;
```
Saat order menjadi **`PAID`** (baik instant Wallet/Points maupun webhook DOKU `payment/notify`), update `traffic_session` milik `traffic_session_id` tersebut:
`converted_orders = converted_orders + 1`, `converted_revenue = converted_revenue + paidAmount`.

### D. Redis untuk Real-Time Online Counter
- Key: `traffic:online:{tenantId}` (Redis Sorted Set / `ZSET`)
- Member: `visitor_id`, Score: `Date.now()`
- Setiap event masuk → `ZADD` + `ZREMRANGEBYSCORE` (`< now - 5 menit`) + `EXPIRE 600`
- Saat dashboard load → `ZCARD` (eksekusi < 1 ms).

---

## 4. Arsitektur Backend (`apps/api`)

### A. Modul Baru: `TrafficModule` (atau perluasan `StatisticModule`)
Direkomendasikan buat `apps/api/src/modules/traffic/` (`TrafficController`, `TrafficPublicController`, `TrafficService`) atau endpoint terpisah di:
1. **`POST /public/traffic/collect`** (`@PublicRoute()`, `@RateLimit({ limit: 60, windowSeconds: 60 })`):
   - Resolve tenant dari header/origin/host (`CustomerTenantResolver`).
   - **Bot Filter:** Abaikan request jika User-Agent mengandung bot/crawler (`bot`, `crawl`, `spider`, `slurp`, `curl`, `wget`, `python-requests`, `axios`, `headless`, `lighthouse`, `uptime`, `whatsapp`, `telegrambot`, `facebookexternalhit`, `preview`).
   - Parse `User-Agent` (mobile/desktop, OS, browser, in-app WebView) + baca header `cf-ipcountry`.
   - Tentukan `source_channel` dari kombinasi `utm_source` + `referrer` (abaikan referrer jika berasal dari domain tenant itu sendiri agar navigasi antar-halaman tidak menimpa sumber asli *first-touch*).
   - `UPSERT` ke `traffic_session` (`last_seen_at = NOW()`, increment `pageviews_count`, set flag `viewed_product` / `started_checkout` jika event sesuai) + `INSERT` ke `traffic_event` + update Redis `ZSET` online users.
2. **`GET /statistic/traffic`** (`@RequirePermissions('dashboard.view')`):
   - Menerima parameter `StatisticParams` yang **persis sama** dengan `GET /statistic` (`filter`, `date`, `start_date`, `end_date`, `year`, `month`) agar bisa berbagi dropdown filter waktu di `/dashboard`.
   - Mengembalikan JSON:
     - `summary`: `unique_visitors`, `visitors_percentage`, `total_sessions`, `total_pageviews`, `avg_pages_per_session`, `online_now`, `converted_orders`, `conversion_rate`, `converted_revenue`
     - `charts.traffic`: array `{ bucket, visitors, sessions, pageviews, orders, revenue }`
     - `sources`: array `{ channel, visitors, sessions, viewed_product_sessions, checkout_sessions, orders, conversion_rate, revenue }`
     - `funnel`: `{ visit_sessions, product_sessions, checkout_sessions, paid_orders }`
     - `top_pages`: top 10 halaman + views + unique visitors
     - `devices`: breakdown `device_type`, `os_name`, `browser_name`, `in_app_browser_count`
     - `countries`: top negara asal pengunjung

### B. Integrasi Attribution ke Checkout (`PublicService` & `StorefrontService`)
- Tambahkan field opsional `traffic_session_id?: string` di `CreatePaymentDto`, `CreateBundlePaymentDto`, dan `CheckoutCartDto` (atau kirim otomatis via header `x-traffic-session` di `apps/landingpage/src/lib/api.ts`).
- Saat order lunas (Wallet/Points/DOKU Notify), panggil `trafficService.attributeConversion(tenantId, sessionId, paidAmount)` secara non-blocking (tidak boleh menggagalkan transaksi jika session ID kosong/invalid).

---

## 5. Arsitektur Frontend Storefront (`apps/landingpage`)

### A. Tracker Hook / Component Ringan (`TrafficTracker` di `Providers`)
Buat komponen kecil `apps/landingpage/src/components/traffic-tracker.tsx` yang dipasang di `Providers` ([providers.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/providers.tsx)):
1. **Identitas Session & Visitor (Non-PII):**
   - `visitor_id` disimpan di `localStorage` (persisten).
   - `session_id` + `last_activity` disimpan di `sessionStorage` / `localStorage` (otomatis buat `session_id` baru jika tidak aktif > 30 menit, atau jika datang lagi dengan `utm_source` / referrer eksternal baru).
   - **Simpan First-Touch UTM & Referrer:** Saat pertama kali mendarat di sesi baru, simpan `utm_source`, `utm_medium`, `utm_campaign`, dan `document.referrer` supaya walaupun user baru checkout di halaman ke-4 (`/product/netflix`), sumber aslinya tetap TikTok/IG/Google!
2. **Event yang Dikirim:**
   - **Perubahan Route (`usePathname` + `useSearchParams`):** kirim `PAGEVIEW` (dengan deduplikasi cepat agar React StrictMode dev tidak double-hit dalam 1 detik).
   - **Halaman `/product/[slug]`:** otomatis tandai `VIEW_PRODUCT` dengan `product_slug`.
   - **Saat Klik Beli / Buka `CheckoutModal` / `BundleCheckoutModal` / `CartDrawer`:** kirim event `BEGIN_CHECKOUT`.
   - **Kirim Non-Blocking:** Gunakan `navigator.sendBeacon` (fallback `fetch(..., { keepalive: true })`) supaya 0 ms menghambat rendering atau perpindahan halaman.
   - **Header Otomatis:** Tambahkan interceptor di [api.ts](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/lib/api.ts) untuk menyertakan `x-traffic-session` di setiap request API checkout.

---

## 6. Desain UI Tab di `http://localhost:3000/dashboard` (`apps/dashboard`)

Di [apps/dashboard/src/routes/dashboard/index.tsx](file:///d:/coding/Digitalpremium-app/apps/dashboard/src/routes/dashboard/index.tsx):

1. **Tambahkan Navigasi Tab di Header Dashboard:**
   - Gunakan komponen UI `Tabs` (`Revenue & Profit` | `Traffic Analitik`) tepat di atas area grid kartu, **sejajar dengan filter tanggal/periode** sehingga filter tanggal (`Hari Ini`, `7 Hari Terakhir`, `Bulan`, `Tahun`, dll.) langsung berlaku untuk kedua tab!
   - *(Filter `Varian Produk` & `Platform` dapat disembunyikan atau dinonaktifkan otomatis saat tab `Traffic Analitik` aktif agar UI tetap bersih).*
2. **Layout Tab `Traffic Analitik`:**
   - **Baris 1 (4 KPI Cards):**
     - *Pengunjung Unik* (angka besar + `% vs periode sblm` + badge hijau berkedip `🟢 X Online` dari Redis)
     - *Total Sesi & Halaman Dilihat* (`sessions` + subteks `X pageviews • Y hal/sesi`)
     - *Conversion Rate Web* (`X.XX%` + subteks `dari N order lunas`)
     - *Omzet Teratribusi Web* (`Rp ...` + subteks `Rp .../pengunjung`)
   - **Baris 2 (Chart 2 Kolom):**
     - *Kiri (col-span-2):* **Grafik Tren Pengunjung vs Order** (AreaChart / Bar-Line Chart memakai `recharts` mengikuti styling `RevenueChart`)
     - *Kanan (col-span-2):* **Tabel & Grafik Sumber Traffic** (Daftar TikTok, Instagram, Google, WhatsApp, Direct, dll. lengkap dengan Pengunjung, Order, Conv %, dan Omzet Rp)
   - **Baris 3 (3 Kolom Insight):**
     - *Funnel Konversi Storefront* (Progress bar horizontal 4 tahap: Visit → Lihat Produk → Checkout → Bayar Lunas beserta drop-off %)
     - *Halaman & Produk Populer* (Top 10 URL + jumlah views & pengunjung unik)
     - *Perangkat, Browser & Negara* (Mobile vs Desktop, peringatan jika banyak traffic dari In-App Browser TikTok/IG, + Top Country)
   - **Collapsible / Modal "Buat Link UTM":** Memudahkan admin generate link tracking untuk bio TikTok, IG Story, atau broadcast WA/Telegram.

---

## 7. Checklist Implementasi Bertahap

- [ ] **Tahap 1 — Database & Backend Collector (`apps/api`)**
  - Buat migration tenant untuk tabel `traffic_session`, `traffic_event`, serta kolom opsional `traffic_session_id` di `transaction` & `storefront_order`.
  - Buat `TrafficModule` (`POST /public/traffic/collect` dengan Bot Filter, parser UA/UTM/Referrer, + Redis `ZSET` online users).
  - Tambahkan TTL cleanup `traffic_event > 90 hari` di `LogTtlService`.
  - Sambungkan `attributeConversion` saat order lunas di `PublicService` dan `StorefrontService`.
- [ ] **Tahap 2 — Backend Analytics Query (`apps/api`)**
  - Implementasi `GET /statistic/traffic` mengikuti logika timezone WIB & `resolveDateRange()` di `StatisticService`.
  - Unit test untuk parser `source_channel`, bot filtering, dan perhitungan funnel/conversion.
- [ ] **Tahap 3 — Storefront Tracker (`apps/landingpage`)**
  - Buat `TrafficTracker` + helper `session_id`/`visitor_id` dengan *first-touch UTM retention* dan `sendBeacon`.
  - Trigger `VIEW_PRODUCT` di `/product/[slug]` dan `BEGIN_CHECKOUT` di modal checkout/keranjang, plus header `x-traffic-session` di `api.ts`.
- [ ] **Tahap 4 — Dashboard Tab UI (`apps/dashboard`)**
  - Tambahkan `traffic.service.ts` dan komponen chart/tabel traffic.
  - Integrasikan tab **`Revenue & Profit`** & **`Traffic Analitik`** di [apps/dashboard/src/routes/dashboard/index.tsx](file:///d:/coding/Digitalpremium-app/apps/dashboard/src/routes/dashboard/index.tsx) + mini **UTM Link Builder**.
- [ ] **Tahap 5 — Verifikasi**
  - Tes kunjungan simulasi dari URL `?utm_source=tiktok&utm_campaign=test` sampai checkout lunas → pastikan muncul di sumber `TikTok` dengan omzet & conversion rate yang tepat, serta pastikan bot `curl` tidak ikut terhitung.
