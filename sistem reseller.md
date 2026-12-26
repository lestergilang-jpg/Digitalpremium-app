# Rancangan Sistem Reseller Terintegrasi (`sistem reseller.md`)

Dokumen ini merancang **Sistem Pengelolaan & Portal Reseller** yang disesuaikan langsung dengan infrastruktur yang sudah ada di repositori ini (`customer_account` Google Login, `wallet_balance` / `wallet_ledger`, `member_level`, `product_variant`, `voucher`, `netflix-renewal.service.ts`, dan `dashboard`).

Tujuannya jelas: **Reseller bisa order cepat 24 jam secara mandiri tanpa chat admin satu per satu**, dan **Admin punya kontrol penuh atas harga grosir, deposit, margin, serta performa tiap reseller**.

---

## 1. Kenapa Mengelola Banyak Reseller Sering Bikin Pusing?

Masalah klasik saat reseller makin banyak:
1. **Chat WA menumpuk:** Admin harus melayani order manual, cek mutasi transfer, dan kirim akun 1 per 1.
2. **Data berantakan:** Catatan siapa punya deposit, siapa yang belum bayar, dan order mana milik reseller siapa tercampur dengan pembeli eceran.
3. **Reseller takut pembelinya "direbut":** Kalau link redeem / halaman komplain masih menampilkan logo & nomor WA admin utama, pembeli reseller bisa langsung beli ke admin.
4. **Margin bocor / perang harga:** Reseller dapat harga grosir, tapi masih ikut memakai kode promo publik atau affiliate, atau menjual terlalu murah (*banting harga*) hingga merusak harga pasar Anda.
5. **Tidak tahu mana reseller aktif vs pasif:** Banyak yang daftar jadi reseller cuma supaya dapat harga murah untuk pemakaian pribadi, lalu menghilang.

---

## 2. Arsitektur Inti: Jadikan "Reseller" Upgrade dari Akun Member (`customer_account`)

Jangan membuat tabel user & sistem pembayaran baru dari nol. Manfaatkan fondasi **Storefront** yang sudah berjalan:

- **Login & Identitas:** Reseller login dengan **Google (`customer_account`)**, ditambah field status reseller (`NONE` | `PENDING` | `APPROVED` | `SUSPENDED`), `reseller_tier_id`, `reseller_store_name`, dan `reseller_whatsapp`.
- **Deposit Otomatis:** Memakai **`wallet_balance` + `wallet_ledger`** yang sudah ada.
  - Reseller top up deposit lewat DOKU QRIS → saldo masuk otomatis detik itu juga (0 pekerjaan cek mutasi manual admin!).
  - Admin juga punya tombol **Inject / Koreksi Saldo** di dashboard (tercatat rapi di `wallet_ledger`) kalau ada reseller besar yang transfer bank manual.
- **Order Instan 24 Jam:** Memakai alur checkout yang sudah ada (`checkoutCart` / `createPayment` / `WALLET`), sehingga sekali klik **Bayar pakai Deposit**, voucher/akun langsung terbit otomatis tanpa admin harus online.

---

## 3. Sistem Tier & Harga Reseller (Agar Margin Tetap Aman)

### A. Pembagian Tier Reseller
Kelola dalam 3 level yang jelas di `/dashboard/reseller`:

| Tier | Syarat / Target | Benefit Utama |
|---|---|---|
| **1. Reseller Starter** | Daftar + Top Up awal minimal Rp 100.000 | Harga grosir dasar, portal quick-order, label catatan pelanggan |
| **2. Reseller Pro** | Omzet >= Rp 2.000.000 / 30 hari | Harga lebih murah, link redeem **White-Label** (pakai nama toko & WA reseller sendiri), prioritas stok |
| **3. Distributor / H2H** | Omzet >= Rp 10.000.000 / 30 hari | Harga termurah, **API Key H2H** (bisa order otomatis dari bot WA / web reseller sendiri) |

### B. Harga Khusus per Varian (`reseller_tier_price`) — Lebih Aman dari Diskon `%`
Jangan pakai persentase diskon flat (misal semua produk -20%), karena tiap produk punya margin berbeda:
- **Netflix Harian Rp 5.100** → margin tipis, harga reseller cukup **Rp 4.500** (bukan turun 20%).
- **Netflix Bulanan Rp 50.500** → margin tebal, harga reseller bisa **Rp 41.000 – Rp 44.000**.
- **Paket Bundling / Produk Tertentu** → bisa diatur `null` (tidak dibuka untuk reseller) atau punya harga tier sendiri.

### C. Aturan Anti-Bocor Margin & Anti-Reseller Fiktif
1. **Tidak Bisa Tumpuk Promo & Poin Publik:** Saat order dengan harga Reseller, otomatis blokir kode promo retail (`allow_promo = false`), bonus poin ulasan, dan komisi Affiliate (`allow_affiliate = false`) supaya margin Anda tidak terpotong ganda.
2. **Prepaid Only (Wajib Deposit):** Tidak ada sistem kasbon/hutang — saldo kurang = transaksi ditolak.
3. **Evaluasi Otomatis 30 Hari (Anti-Pemakai Pribadi):**
   - Misal syarat mempertahankan tier Starter: minimal **5 order / 30 hari** atau omzet **>= Rp 150.000 / 30 hari**.
   - Jika tidak tercapai, sistem beri peringatan H-3 lalu otomatis turunkan ke tier di bawahnya / member biasa *(admin tetap bisa kunci manual `exempt_downgrade` untuk reseller tertentu)*.
4. **Aturan HET (Harga Eceran Terendah):** Cantumkan batas harga jual minimal di halaman syarat reseller untuk menjaga ekosistem harga jual.

---

## 4. Fitur "Killer" di Portal Reseller (Storefront)

Buat area khusus di `apps/landingpage/src/app/reseller` (atau tab khusus yang hanya muncul jika `reseller_status === 'APPROVED'`):

### 1. Quick Bulk Order (Checkout Massal Sekali Klik)
- Tampilan katalog ringkas berbentuk tabel/daftar varian:
  - Menampilkan **Harga Jual Publik vs Harga Reseller Kamu** + **Estimasi Profit/pcs** + **Sisa Stok Real-time**.
  - Reseller bisa isi jumlah `Qty` (misal: `5x Netflix Bulanan`, `3x Netflix Mingguan`) + kolom opsional **Catatan Nama/WA Pembeli** (`buyer_note`, misal *"Siti 0812xxx"*).
  - 1 klik **Potong Saldo Deposit** → langsung menghasilkan seluruh kode voucher/akun dalam hitungan detik.

### 2. White-Label Redeem & Copy Teks Siap Jual (Kunci Kepuasan Reseller!)
- **Tombol "Copy Teks Siap Kirim ke Pembeli":** Menghasilkan pesan yang sudah bersih (email, password, profil, PIN, cara login, garansi) memakai **nama toko reseller** (`reseller_store_name`), bukan "Paytronik / Digital Premium".
- **Mode White-Label di Halaman `/redeem`:**
  - Jika kode voucher ditandai milik reseller Tier Pro (`is_white_label = true`), halaman `/redeem` & `/email-access` menyembunyikan branding/link katalog/WA admin utama dan menampilkan:
    - Header: **"Pesanan dari [Nama Toko Reseller]"**
    - Tombol Komplain / Bantuan: mengarah ke **WhatsApp Reseller**, bukan WA Anda.
  - Hasilnya: pembeli akhir reseller tidak tahu supplier aslinya, sehingga reseller berani jualan besar-besaran tanpa takut kehilangan pelanggan!

### 3. Manajemen Pelanggan Milik Reseller (CRM Mini)
- Di riwayat order reseller, reseller bisa menandai tiap order dengan nama pembelinya (`reseller_buyer_name`, `reseller_buyer_wa`).
- Filter cepat **"Akan Habis H-3"** → reseller tinggal klik **Perpanjang & Bawa Profil** untuk memperpanjang akun pelanggannya tanpa ganti profil (langsung memotong deposit reseller).

### 4. Klaim Garansi / Tiket Kendala Terstruktur
- Reseller tidak perlu spam chat ke admin utama: cukup klik **Ajukan Kendala / Garansi** di order terkait → pilih kategori (*Password Salah / Akun Terkunci / Household / Refund*) → lampirkan bukti.
- Masuk ke tab **Tiket Reseller** di Dashboard Admin (bisa dilengkapi opsi auto-kompensasi saldo prorata berdasarkan sisa hari agar admin tidak repot hitung manual).

### 5. Akses API H2H (Untuk Reseller Besar / Bot Otomatis)
- Reseller Tier 3 bisa generate `API Key` + `Secret` di portal untuk integrasi ke bot WA atau web mereka:
  - `GET /public/reseller/v1/products` (cek stok & harga real-time)
  - `POST /public/reseller/v1/orders` (buat order & langsung dapat akun/voucher)
  - `GET /public/reseller/v1/orders/:id` (cek status)
  - Webhook notifikasi jika ada update tiket / reset password.

---

## 5. Dashboard Kontrol Admin (`/dashboard/reseller`)

Ini pusat kendali agar Anda bisa mengelola **puluhan hingga ratusan reseller** dalam satu layar:

1. **Tab Persetujuan Pendaftaran (`PENDING`):**
   - Form pendaftaran calon reseller di storefront (Nama Lengkap, Nama Toko, No WA, Channel Jualan: Shopee/IG/TikTok/WA, Estimasi Order/Minggu).
   - Admin tinggal klik **Approve (Pilih Tier)** atau **Reject (Alasan)**.
2. **Tab Manajemen & Kesehatan Reseller:**
   - Tabel semua reseller: Nama Toko, Tier, Sisa Deposit, Order 30 Hari, Omzet 30 Hari, Profit Toko, Status Aktif / Pasif, dan **Refund Rate (%)**.
   - **Alert Reseller Pasif (Churn):** Filter reseller yang biasanya aktif namun > 14 hari tidak order → 1 klik sapa via WA.
   - **Alert Reseller Bermasalah:** Deteksi otomatis jika rasio komplain/refund reseller terlalu tinggi (misal > 15% dari total order) atau terindikasi *abuse* (ganti password sembarangan).
   - Tombol aksi cepat per reseller: **Ubah Tier**, **Kunci Tier (Exempt Downgrade)**, **Inject/Potong Deposit**, **Suspend**.
3. **Tab Matriks Harga Tier (`Reseller Pricing`):**
   - Tabel semua Produk & Varian → isi harga untuk `Starter`, `Pro`, dan `H2H` di satu halaman, lengkap dengan **indikator Margin Rp & %** dibanding harga modal agar tidak pernah salah ketik jual rugi!
4. **Tab Tiket Kendala & Log Mutasi Deposit:**
   - Antrean komplain reseller dengan tombol **Reset Password Otomatis**, **Ganti Akun Baru**, atau **Refund Saldo Prorata ke Deposit**.

---

## 6. Rancangan Database Ringkas (`apps/api`)

Tambahan kolom/tabel di schema tenant:

1. **Kolom tambahan di `customer_account`:**
   - `reseller_status` (`VARCHAR(20) DEFAULT 'NONE'` — `NONE` | `PENDING` | `APPROVED` | `SUSPENDED`)
   - `reseller_tier_id` (`UUID NULL REFERENCES reseller_tier(id)`)
   - `reseller_store_name` (`VARCHAR(120) NULL`)
   - `reseller_whatsapp` (`VARCHAR(32) NULL`)
   - `reseller_exempt_downgrade` (`BOOLEAN DEFAULT FALSE`)
   - `reseller_approved_at` (`TIMESTAMP NULL`)
   - `reseller_api_key_hash` (`VARCHAR(128) NULL`)
2. **Tabel `reseller_tier`:**
   - `id`, `code`, `name`, `min_monthly_orders`, `min_monthly_spend`, `min_topup_amount`, `allow_whitelabel`, `allow_api_h2h`, `sort_order`, `is_active`
3. **Tabel `reseller_tier_price`:**
   - `id`, `reseller_tier_id`, `product_variant_id`, `price`, `is_enabled` *(UNIQUE per tier + variant)*
4. **Kolom tambahan di `voucher` / `storefront_order`:**
   - `is_reseller_order` (`BOOLEAN DEFAULT FALSE`)
   - `reseller_tier_code` (`VARCHAR(32) NULL`)
   - `reseller_buyer_label` (`VARCHAR(120) NULL`)
   - `reseller_whitelabel_name` (`VARCHAR(120) NULL`)
   - `reseller_whitelabel_wa` (`VARCHAR(32) NULL`)
5. **Tabel `reseller_ticket`:**
   - `id`, `customer_account_id`, `voucher_id`, `category`, `description`, `status` (`OPEN` | `IN_PROGRESS` | `RESOLVED` | `REJECTED`), `resolution_note`, `refund_amount`, `created_at`, `resolved_at`

---

## 7. Urutan Eksekusi Paling Realistis (Jangan Bikin Semua Sekaligus)

Agar cepat terpakai di lapangan tanpa over-engineering:

### Fase 1 — MVP (Paling Penting & Langsung Mengurangi Chat Admin)
1. **Onboarding & Approval Reseller:** Form daftar reseller di `/account` + halaman `/dashboard/reseller` untuk Approve/Suspend & atur Tier.
2. **Matriks Harga Khusus Varian (`reseller_tier_price`):** Admin isi harga reseller per varian (dengan warning margin).
3. **Portal Quick-Order + Deposit (`wallet_balance`):** Reseller bayar pakai saldo deposit yang sudah ada, bisa isi catatan nama pembeli, dan tombol **Copy Teks Siap Jual**.

### Fase 2 — Keamanan & Retensi Reseller
4. **White-Label Redeem (`/redeem`):** Sembunyikan branding/WA admin utama untuk order reseller Pro agar pembeli reseller tidak kabur ke admin.
5. **Auto-Evaluasi 30 Hari & Alert Reseller Pasif:** Turunkan tier otomatis yang tidak aktif + kirim notif sapaan.
6. **Tiket Kendala Mandiri Reseller:** Gantikan komplain WA acak dengan tiket terstruktur langsung dari riwayat order.

### Fase 3 — Skala Besar (H2H)
7. **Reseller API (`H2H`) & Webhook:** Untuk reseller besar yang sudah pakai bot WA / website jualan sendiri.
