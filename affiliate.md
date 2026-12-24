# Rancangan Implementasi Program Affiliate & Referral Poin (`affiliate.md`)

Dokumen ini merancang fitur **Affiliate / Referral Member** yang terintegrasi langsung dengan sistem **Google Login (`customer_account`)**, **Poin Belanja FEFO (`point_lot` / `point_ledger`)**, **Traffic Attribution (`?ref=`)**, dan **Email Notifikasi ZeptoMail (`MailService`)** yang sudah berjalan di repositori ini.

---

## 1. Konsep Utama ("Win-Win" Pakai Poin Belanja)

Alih-alih mencairkan komisi dalam bentuk transfer uang tunai (yang rawan biaya transfer bank, minimum transfer, dan admin manual), komisi diberikan dalam bentuk **Poin Belanja** (`1 Poin = Rp 1` potongan harga) menggunakan mesin poin yang **sudah ada** di [storefront.service.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/storefront/storefront.service.ts#L1698-L1755) (`creditPointLotInTx` & `debitPointsFefoInTx`):

1. **Pengajak (*Referrer*):**
   - Setiap customer yang login Google otomatis memiliki kode & link referral unik, misalnya:
     `https://paytronik.digitalpremium.id/?ref=DP-7F9A2C` *(dan bisa ganti custom 1x menjadi `?ref=BIMA24`)*.
   - Setiap kali teman yang diajak **berhasil beli & bayar lunas (`PAID`)**, pengajak otomatis mendapat **Komisi Poin Belanja** (misal `5%` dari nominal bayar bersih teman, maks `5.000 Poin` per transaksi).
   - Poin komisi otomatis masuk ke saldo **Poin Belanja** dan **langsung bisa ditukar menjadi potongan belanja** saat pengajak checkout produk apa saja (mendukung pembayaran penuh 100% pakai poin atau gabungan dengan Saldo/QRIS sesuai konfigurasi toko).
2. **Teman yang Diajak (*Referee*):**
   - Supaya teman tertarik klik & belanja lewat link referral (bukan ketik alamat web sendiri), saat masuk lewat `?ref=...` dan login Google untuk pertama kali, teman mendapat **Bonus Poin Sambutan** (misal **+500 Poin** berlaku 7 hari, atau aktif setelah verifikasi WhatsApp / order pertama) **atau** diskon order pertama otomatis.

---

## 2. Aturan Bisnis & Margin (Agar Toko Tidak Pernah Boncos)

1. **Komisi Dihitung dari Uang Bersih (`Cash + Wallet`), BUKAN Poin/Promo:**
   - Jika harga produk Rp 50.000, lalu teman bayar pakai 20.000 poin dan Rp 30.000 QRIS/Saldo Dompet → basis perhitungan komisi adalah **Rp 30.000**.
   - Jika teman checkout gratis Rp 0 (pakai promo 100% atau 100% poin) → komisi = **0 Poin**.
2. **Hanya Saat Pembelian Produk (`PAID`), BUKAN Saat Top Up Saldo:**
   - Top up dompet hanyalah deposit uang. Komisi cair saat teman **benar-benar membeli akun/produk**, supaya tidak ada komisi ganda (saat top up + saat belanja).
3. **Mode Komisi Fleksibel (Bisa Diatur di Dashboard):**
   - *Mode Rekomendasi (Paling Aman):* **Order Pertama Teman = 5% (maks 5.000 Poin)**, order berikutnya `1%` (opsional, atau `0%` jika hanya ingin akuisisi customer baru).
   - Syarat minimal order agar komisi cair (default: `>= Rp 5.000`, bisa diubah kapan saja dari Dashboard).
4. **Durasi Poin Komisi:**
   - Dapat disetel di Dashboard (misal **30 Hari** atau **Lifetime**), memanfaatkan `expires_at` dan FEFO pada tabel `point_lot` yang sudah ada.

---

## 3. Sistem Anti-Fraud / Anti-Tuyul (Wajib!)

Karena Poin Belanja bernilai uang langsung saat checkout, celah penyalahgunaan (*self-referral* / bikin banyak akun Gmail) harus ditutup di backend:

1. **Blokir Self-Referral:** Tolak jika `referrer.id === buyer.id` atau `LOWER(referrer.email) === LOWER(buyer.email)`.
2. **Blokir Nomor WhatsApp Sama:** Tolak komisi jika `referrer.whatsapp` sama dengan `buyer_whatsapp` milik pembeli.
3. **Cek Kesamaan Browser (`visitor_id`):** Manfaatkan `visitor_id` dari sistem **Traffic Analytics (`traffic_session`)** — jika `buyer` checkout dari `visitor_id` yang sebelumnya pernah dipakai login oleh `referrer` di browser/HP yang sama, tandai komisi sebagai **`REJECTED` (Same Device)** agar tidak bisa dituyul di 1 HP dengan ganti akun Gmail.
4. **Strict First-Time Buyer Check:** Jika mode hanya untuk pelanggan baru diaktifkan, cek apakah `buyer` (berdasarkan `customer_account_id`, `email`, atau `whatsapp`) **belum pernah** memiliki voucher/order `PAID` sebelumnya.
5. **Anti-Dobel Webhook (`Idempotency`):** Gunakan `idempotencyKey = affiliate:${orderOrTxnId}` di `creditPointLotInTx` + `UNIQUE (order_id)` di tabel komisi sehingga retry webhook DOKU tidak pernah menggandakan poin.
6. **Reversal Otomatis Saat Refund:** Jika order teman di-refund melalui kalkulator refund, catat status komisi (atau cegah refund penuh melebihi net setelah komisi).

---

## 4. Desain Database (`apps/api`)

Tambahkan via migration tenant baru (`migrations/tenant/`) dan DDL modul storefront:

### A. Kolom Baru di `customer_account`
```sql
ALTER TABLE "${schema}"."customer_account"
  ADD COLUMN IF NOT EXISTS "referral_code" VARCHAR(32) NULL,
  ADD COLUMN IF NOT EXISTS "referred_by_customer_id" UUID NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "referred_at" TIMESTAMP WITH TIME ZONE NULL,
  ADD COLUMN IF NOT EXISTS "referral_code_customized" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS "idx_${schema}_customer_referral_code_upper"
  ON "${schema}"."customer_account" (UPPER("referral_code"))
  WHERE "referral_code" IS NOT NULL;
```
> *Backfill otomatis:* Untuk customer lama yang `referral_code`-nya masih `NULL`, generate otomatis kode seperti `DP-XXXXXX` saat mereka membuka tab Affiliate atau pertama kali dipanggil API.

### B. Tabel `affiliate_commission`
```sql
CREATE TABLE IF NOT EXISTS "${schema}"."affiliate_commission" (
  "id"                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "referrer_customer_id"    UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE CASCADE,
  "referee_customer_id"     UUID NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE SET NULL,
  "referee_email"           VARCHAR(255) NOT NULL,
  "order_id"                VARCHAR(128) NOT NULL UNIQUE,
  "order_amount"            BIGINT NOT NULL DEFAULT 0,
  "commission_percent"      NUMERIC(5,2) NOT NULL DEFAULT 0,
  "commission_points"       BIGINT NOT NULL DEFAULT 0,
  "status"                  VARCHAR(20) NOT NULL DEFAULT 'CREDITED', -- CREDITED | REJECTED | REVERSED
  "rejection_reason"        VARCHAR(160) NULL,
  "point_lot_id"            UUID NULL REFERENCES "${schema}"."point_lot"("id") ON DELETE SET NULL,
  "visitor_id"              VARCHAR(64) NULL,
  "created_at"              TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updated_at"              TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_${schema}_affiliate_referrer_created"
  ON "${schema}"."affiliate_commission" ("referrer_customer_id", "created_at" DESC);
```

### C. Konfigurasi Tenant (`tenant_setting`: `STOREFRONT_AFFILIATE_CONFIG`)
JSON konfigurasi yang bisa diubah admin dari Dashboard:
```json
{
  "enabled": true,
  "first_order_percent": 5,
  "repeat_order_percent": 0,
  "max_commission_points": 5000,
  "min_order_amount": 5000,
  "point_duration_days": 30,
  "referee_bonus_points": 500,
  "referee_bonus_duration_days": 7,
  "allow_custom_code_once": true
}
```

---

## 5. Alur Teknis Backend (`apps/api`)

### A. Endpoint Storefront Customer (`/public/customer/affiliate/*`)
1. **`GET /public/customer/affiliate/info/:code` (`@PublicRoute`):**
   - Dipanggil oleh frontend saat landing memiliki `?ref=KODE` untuk memvalidasi kode dan menampilkan nama depan/inisial pengajak di banner sambutan (misal `"🎁 Diundang oleh Bima"`).
2. **`GET /public/customer/affiliate/summary` (`CustomerAuthGuard`):**
   - Mengembalikan `referral_code`, `referral_link`, `can_customize_code`, konfigurasi komisi aktif, statistik (`total_referred`, `total_orders`, `total_points_earned`), serta daftar riwayat komisi (email referee disamarkan menjadi `bi***@gmail.com`).
3. **`PATCH /public/customer/affiliate/code` (`CustomerAuthGuard`):**
   - Mengizinkan member mengubah kode referralnya **1 kali** (hanya huruf/angka/strip 4–16 karakter, cek unik case-insensitive).
4. **`POST /public/customer/affiliate/bind` (`CustomerAuthGuard`):**
   - Dipanggil otomatis setelah user login Google apabila browser menyimpan `dp_referral_code`.
   - Mengikat `referred_by_customer_id` secara permanen jika belum punya referrer dan belum pernah order `PAID`.

### B. Integrasi ke Checkout & Payment Webhook
Tambahkan hook non-blocking di 3 titik pelunasan yang sudah ada (`PublicService.createPayment`, `PublicService.createBundlePayment`, `PublicService.handleNotify`, dan `StorefrontService.checkoutCart` / `processCartOrderNotify`):
1. Terima optional `referral_code` (fallback otomatis dari `customer_account.referred_by_customer_id` bila user sudah login).
2. Saat status transaksi menjadi **`PAID`**:
   - Jalankan `affiliateService.processOrderCommissionInTx(tx, tenantId, { orderId, customerAccountId, buyerEmail, buyerWhatsapp, cashPaidAmount, trafficSessionId, referralCode })`.
   - Lakukan validasi anti-fraud (self-referral, WhatsApp sama, `visitor_id` sama, minimal belanja, kuota repeat/first order).
   - Hitung `points = Math.min(maxCommissionPoints, Math.floor((cashPaidAmount * rate) / 100))`.
   - Panggil `storefrontService.creditPointLotInTx(...)` dengan `sourceType: 'AFFILIATE_COMMISSION'`, `idempotencyKey: 'affiliate:' + orderId`.
   - Setelah commit, kirim notifikasi email ringan ke pengajak via `MailService` (*ZeptoMail API*): `"🎉 Komisi Affiliate +X Poin Belanja Telah Masuk!"`.

---

## 6. Alur Frontend (`apps/landingpage` & `apps/dashboard`)

### A. Storefront (`apps/landingpage`)
1. **Penangkapan Link `?ref=KODE` (Global di `Providers` / `TrafficTracker`):**
   - Simpan `dp_referral_code` + `captured_at` ke `localStorage` (berlaku 14 hari).
   - Jika user langsung login Google, panggil `POST /public/customer/affiliate/bind` otomatis.
   - Tampilkan *top bar / toast* halus jika datang dari referral valid: *"Undangan dari Bima aktif! Login & belanja pertamamu dapat bonus poin."*
2. **Tab Baru di `/account` (`Affiliate & Referral`):**
   - **Kartu Utama Link Referral:** Kotak URL `https://paytronik.digitalpremium.id/?ref=...` + tombol **Salin Link** & **Bagikan ke WhatsApp** (dengan teks promosi otomatis siap sebar).
   - **Ubah Kode Referral (1×):** Input singkat untuk bikin kode cantik (misal `BIMA24`).
   - **3 Kartu Statistik:** `Teman Bergabung`, `Order Berhasil`, `Total Poin Komisi`.
   - **Penjelasan Cara Pakai Poin:** Poin komisi langsung masuk ke saldo **Poin Belanja** dan bisa dicentang otomatis saat checkout produk apa saja (plus tombol CTA **"Tukar Poin di Katalog"**).
   - **Tabel Riwayat Komisi:** Tanggal, Teman (`sa***@gmail.com`), Nominal Order, Poin Didapat, dan Status (`Masuk` / `Ditolak`).

### B. Dashboard Admin (`apps/dashboard`)
Tambahkan halaman `/dashboard/affiliate` (atau sub-tab di `/dashboard/member-level`):
1. **Form Pengaturan Komisi:** Toggle Aktif/Nonaktif, `% Komisi Order Pertama`, `% Komisi Order Berulang`, `Maks Poin per Transaksi`, `Minimal Belanja`, `Masa Berlaku Poin`, dan `Bonus Poin Teman Baru`.
2. **Monitoring & Leaderboard:** Daftar top referrer, total poin komisi dikeluarkan vs total omzet yang dibawa program affiliate (ROI program terlihat jelas!).

---

## 7. Checklist Implementasi Bertahap

- [ ] **Tahap 1 — Database & Konfigurasi (`apps/api`):** Migration `referral_code` / `referred_by_customer_id` di `customer_account` dan tabel `affiliate_commission`.
- [ ] **Tahap 2 — `AffiliateService` & Anti-Fraud (`apps/api`):** Logika bind, kalkulasi komisi, validasi multi-layer (`email`, `whatsapp`, `visitor_id`), integrasi ke `creditPointLotInTx`, & notifikasi email ZeptoMail.
- [ ] **Tahap 3 — Hook Checkout & Webhook (`apps/api`):** Sambungkan `processOrderCommissionInTx` di `PublicService` dan `StorefrontService`.
- [ ] **Tahap 4 — UI Storefront (`apps/landingpage`):** Penangkap `?ref=`, banner sambutan referral, dan tab `Affiliate & Referral` di `/account`.
- [ ] **Tahap 5 — Dashboard Admin (`apps/dashboard`):** Pengaturan aturan komisi, ROI tracker, dan daftar transaksi affiliate.
