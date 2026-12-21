# Rencana Pengembangan Ekosistem User Storefront (`Landing Page` → Pengalaman Marketplace)

Dokumen ini berisi ide produk, arsitektur database, alur keamanan, dan tahapan implementasi untuk meningkatkan `apps/landingpage` dari **checkout guest-only** menjadi **pengalaman toko online / marketplace modern** dengan akun Google, keranjang belanja, dompet saldo (top up & bayar instan), serta ulasan produk terverifikasi.

Diselaraskan dengan arsitektur codebase saat ini:
- **Multi-Tenant PostgreSQL**: schema terpisah per tenant (`apps/api/migrations/tenant/`), resolusi tenant lewat domain/header `x-tenant-id` ([public.controller.ts](./apps/api/src/modules/public/public.controller.ts)).
- **Landing Page**: Next.js 16 App Router ([apps/landingpage/src/app](./apps/landingpage/src/app)).
- **Payment Gateway**: DOKU (`/public/payment/create`, webhook `/public/payment/notify`).
- **CRM & Promo**: Tabel `customer` ([crm-schema.sql.ts](./apps/api/src/modules/crm/crm-schema.sql.ts)) dan `promo_code` / `refund_record` ([20261213143000_add_refund_promo_balance_tables.ts](./apps/api/migrations/tenant/20261213143000_add_refund_promo_balance_tables.ts)).

---

## 1. Ringkasan Nilai Tambah (Guest vs User Login Google)

| Fitur | Pengunjung Guest (Tetap Didukung) | User Login Akun Google |
|---|---|---|
| **Checkout Produk** | Isi nama, email, WA tiap kali order | **Auto-fill profil & WA**, 1-klik checkout |
| **Keranjang Belanja** | Tersimpan di browser lokal | **Tersimpan di akun** (sinkron antar HP & laptop), checkout banyak item dalam 1 tagihan |
| **Metode Pembayaran** | QRIS / DOKU | **Saldo Dompet Akun (instan 0 detik)**, QRIS/DOKU, atau **Split Payment** (Saldo + QRIS) |
| **Top Up Saldo** | Tidak tersedia | **Top up saldo via QRIS/DOKU**, saldo bisa dipakai kapan saja tanpa antre konfirmasi payment gateway |
| **Refund / Cashback** | Kode promo manual | Bisa dikembalikan langsung ke **Saldo Dompet Akun** (meningkatkan repeat order) |
| **Riwayat Order & Voucher** | Bergantung `localStorage` / nomor WA | **Tersimpan permanen di halaman Akun**, bisa salin voucher, redeem, atau buka portal email kapan saja |
| **Rating & Ulasan Produk** | Hanya baca ulasan | **Tulis rating (1–5★) & ulasan** untuk setiap transaksi yang sudah dibayar (*Verified Purchase*) |
| **Loyalty & Promo** | Promo publik | Promo/cashback khusus member & sinkronisasi dengan segmen VIP/Loyal di CRM |

---

## 2. Arsitektur Autentikasi Google (Multi-Tenant Friendly)

Karena sistem mendukung **multi-tenant subdomain & custom domain** (`*.digitalpremium.id` dan domain custom tenant), alur OAuth standar sering terkendala pendaftaran *Authorized Redirect URI* yang harus didaftarkan satu per satu di Google Cloud Console.

### Solusi yang Direkomendasikan
Gunakan **Centralized OAuth Callback** atau **Google Identity Services (GIS) One-Tap / Sign-In Button**:

1. **Opsi Terbaik (Paling Praktis untuk Multi-Domain Tenant): Centralized Backend OAuth Callback**
   - Satu *Authorized Redirect URI* di Google Cloud Console: `https://api.digitalpremium.id/public/customer/auth/google/callback`.
   - User klik **"Masuk dengan Google"** di domain tenant manapun (mis. `paytronik.digitalpremium.id` atau `tokoku.com`) → diarahkan ke `/public/customer/auth/google?tenant=...&redirect=...` dengan parameter `state` bertanda tangan HMAC (`tenantId`, `originUrl`, `nonce`).
   - Setelah user memilih akun Google, Google redirect ke `api.digitalpremium.id`, backend memverifikasi `id_token` & profil Google (`sub`, `email`, `email_verified`, `name`, `picture`).
   - Backend membuat/mengambil record `customer_account` di schema tenant terkait, menerbitkan **Customer JWT** (atau *one-time exchange code* 60 detik yang ditukar cookie sesi di domain tenant agar aman lintas custom domain).
2. **Isolasi Keamanan Token Customer vs Admin Dashboard**
   - Gunakan `JWT_CUSTOMER_SECRET` terpisah atau wajibkan claim `token_type: 'CUSTOMER'` + `tenant_id` yang dicek ketat oleh `CustomerAuthGuard`.
   - **Wajib verifikasi tenant**: token customer yang diterbitkan untuk tenant A **ditolak** jika dipakai di tenant B.
   - Customer tidak boleh bisa mengakses endpoint internal admin (`dashboard-user`).

---

## 3. Ide Fitur Marketplace & User Experience

### A. Keranjang Belanja (`Cart`) & Multi-Item Checkout
- **Tombol `+ Keranjang` & `Beli Langsung`** di halaman `/product` dan `/product/[slug]`.
- **Drawer Keranjang di Navbar** (beserta badge jumlah item).
- **Merge Otomatis Guest → Login**: Jika user sempat memasukkan produk ke keranjang sebelum login (`localStorage`), saat login Google keranjang lokal otomatis digabung ke `cart_item` di database.
- **Checkout Multi-Item (`storefront_order`)**:
  - User bisa checkout beberapa varian produk berbeda dalam **1 kali bayar**.
  - Backend mengunci stok & menghitung total akhir (termasuk flash sale / bundle / kode promo / potongan saldo).
  - Setelah lunas, sistem menerbitkan daftar voucher (1 voucher per item/qty) dan mengelompokkannya dalam **1 Order ID** yang rapi di `/success` & `/history`.

### B. Dompet Saldo (`Wallet`) & Top Up
- **Halaman `/account/wallet` (atau tab Dompet di Profil)**:
  - Menampilkan saldo aktif, ringkasan total top up & pengeluaran, dan riwayat mutasi lengkap (`Masuk` / `Keluar` / `Refund`).
- **Alur Top Up Saldo**:
  - Pilihan nominal cepat (mis. Rp20.000, Rp50.000, Rp100.000, Rp250.000, Rp500.000, atau nominal custom minimal Rp10.000).
  - Generate transaksi top up (`INV-TOPUP-{TENANT}-{TS}`) via DOKU/QRIS → tampilkan `QrisModal`.
  - Saat DOKU webhook `/public/payment/notify` menerima status `SUCCESS`:
    - Verifikasi signature & status masih `PENDING` (idempoten).
    - Tambah saldo ke `customer_account.wallet_balance` dan tulis catatan ke `wallet_ledger` dalam satu transaksi database.
- **Pembayaran Menggunakan Saldo (`Pay with Wallet`)**:
  - Di `CheckoutModal` (dan checkout keranjang), jika user sudah login tampilkan opsi:
    1. **Saldo Akun** (`Saldo kamu: Rp150.000` → *Instan, voucher langsung terbit*).
    2. **QRIS / DOKU** (pembayaran langsung penuh).
    3. **Split Payment** *(fase lanjut)*: Saldo terpakai habis terlebih dahulu, sisa tagihan dibayar lewat QRIS.
- **Keamanan Anti Race-Condition (Saldo Minus / Double Spend)**:
  - Seluruh mutasi saldo **wajib** memakai transaksi database PostgreSQL dengan `SELECT ... FOR UPDATE` pada baris `customer_account`, constraint `CHECK (wallet_balance >= 0)`, dan `idempotency_key` unik di tabel `wallet_ledger`.

### C. Rating & Ulasan Produk Terverifikasi (`Verified Reviews`)
- **Syarat Ketat (*Verified Purchase*)**:
  - Tombol **"Beri Ulasan"** hanya muncul pada transaksi milik user tersebut yang berstatus **PAID / USED** dan belum pernah direview.
  - Validasi backend memastikan `voucher.customer_account_id === currentUser.id` serta mencegah duplikasi dengan constraint `UNIQUE (voucher_id)`.
- **Isi Ulasan**:
  - Rating bintang `1–5` + komentar teks + tag cepat opsional (*Proses Cepat*, *Harga Termurah*, *Admin Ramah*, *Awet*) + opsi **"Sembunyikan nama saya"** (`Gi***` di halaman publik).
- **Tampilan di Marketplace**:
  - Kartu produk ([product-grid.tsx](./apps/landingpage/src/components/product-grid.tsx)) menampilkan badge **`★ 4.9 (230)`** + jumlah terjual.
  - Halaman `/product/[slug]` memiliki bagian **Ulasan Pembeli** lengkap dengan filter bintang (5★, 4★, dst.) dan distribusi rating.
  - Komponen [testimonials.tsx](./apps/landingpage/src/components/testimonials.tsx) di beranda dapat mengambil ulasan terverifikasi terbaik secara dinamis (dengan fallback ke `LANDING_TESTIMONIAL` jika belum ada ulasan).
- **Kontrol Admin**:
  - Di Dashboard admin tersedia tab moderasi ulasan: bisa menyembunyikan ulasan tidak pantas (`is_hidden`) dan menulis **Balasan Penjual**.

### D. Member Hub (`/account` & `/history` Terintegrasi)
- **Navbar**:
  - Sebelum login: tombol **"Masuk"** (ikon Google) + ikon Keranjang.
  - Setelah login: Avatar Google + pill **Saldo (`Rp...`)** + menu dropdown (*Profil Saya*, *Pesanan & Voucher*, *Dompet & Top Up*, *Ulasan Saya*, *Keluar*).
- **Sinkronisasi Nomor WhatsApp & CRM**:
  - Saat pertama login Google, user diminta melengkapi/memverifikasi nomor WhatsApp (`buyer_whatsapp`) sekali saja agar pengiriman kode voucher WA dan link ke data CRM (`customer.wa_e164`) tetap berjalan mulus.
  - Integrasi CRM: Admin di `/dashboard/crm` bisa melihat mana pelanggan yang sudah punya **Akun Member Google** dan berapa **Saldo Dompet** mereka untuk campaign follow-up/promo.

---

## 4. Rancangan Skema Database Baru (Per-Tenant Schema)

Seluruh tabel baru ditempatkan di migrasi tenant (`apps/api/migrations/tenant/`) agar tetap terisolasi per tenant:

1. **`customer_account`** (Akun Login Customer Storefront)
   - `id` (`UUID` PK)
   - `google_sub` (`VARCHAR(128)` `UNIQUE` — ID unik permanen dari Google, bukan hanya email)
   - `email` (`VARCHAR(255)` `UNIQUE`)
   - `full_name` (`VARCHAR(255)`)
   - `avatar_url` (`TEXT`)
   - `whatsapp` (`VARCHAR(32)` nullable, dinormalisasi E.164 saat diisi)
   - `crm_customer_id` (`BIGINT` nullable `REFERENCES customer(id)`) — penghubung ke modul CRM
   - `wallet_balance` (`BIGINT` `NOT NULL DEFAULT 0 CHECK (wallet_balance >= 0)`) — simpan dalam rupiah bulat untuk hindari floating-point error
   - `status` (`VARCHAR(20)` `ACTIVE` / `SUSPENDED`)
   - `last_login_at`, `created_at`, `updated_at`

2. **`wallet_ledger`** (Buku Besar Mutasi Saldo — *Append-Only*)
   - `id` (`UUID` PK)
   - `customer_account_id` (`UUID` FK → `customer_account(id)`)
   - `type` (`VARCHAR(30)`: `TOPUP`, `PURCHASE`, `REFUND`, `SPLIT_HOLD`, `REVERSAL`, `ADMIN_ADJUSTMENT`)
   - `direction` (`VARCHAR(10)`: `CREDIT` / `DEBIT`)
   - `amount` (`BIGINT` `NOT NULL CHECK (amount > 0)`)
   - `balance_before` (`BIGINT` `NOT NULL`)
   - `balance_after` (`BIGINT` `NOT NULL`)
   - `reference_type` (`VARCHAR(40)`: `TOPUP`, `ORDER`, `VOUCHER`, `REFUND_RECORD`)
   - `reference_id` (`VARCHAR(128)`)
   - `idempotency_key` (`VARCHAR(160)` `UNIQUE NOT NULL`) — mencegah double debit/credit
   - `description` (`TEXT`)
   - `created_at`

3. **`wallet_topup`** (Tagihan Top Up Saldo ke Payment Gateway)
   - `id` (`UUID` PK)
   - `customer_account_id` (`UUID` FK)
   - `payment_id` (`VARCHAR(128)` `UNIQUE` — mis. `INV-TOPUP-PAYTRONIK-...`)
   - `amount` (`BIGINT` `NOT NULL`)
   - `status` (`VARCHAR(20)`: `PENDING`, `PAID`, `EXPIRED`, `FAILED`)
   - `payment_method` (`VARCHAR(30)`: `QRIS` / `DOKU`)
   - `qris_string` / `payment_url` (`TEXT`)
   - `paid_at`, `expired_at`, `created_at`, `updated_at`

4. **`cart_item`** (Keranjang Belanja User Login)
   - `id` (`UUID` PK)
   - `customer_account_id` (`UUID` FK)
   - `item_type` (`VARCHAR(20)`: `VARIANT` / `BUNDLE`)
   - `product_variant_id` (`BIGINT` nullable)
   - `product_bundle_id` (`UUID` nullable)
   - `quantity` (`INTEGER` `NOT NULL CHECK (quantity > 0 AND quantity <= 20)`)
   - `created_at`, `updated_at`
   - `UNIQUE (customer_account_id, item_type, product_variant_id, product_bundle_id)`

5. **`storefront_order`** *(Opsional jika ingin multi-item cart dalam 1 transaksi)*
   - `id` (`UUID` PK), `order_number` (`UNIQUE`), `customer_account_id` (nullable untuk guest), `total_amount`, `wallet_amount_used`, `gateway_amount_due`, `payment_method` (`WALLET` / `GATEWAY` / `SPLIT`), `payment_status`, `created_at`
   - Penambahan kolom nullable pada tabel **`voucher`**:
     - `customer_account_id` (`UUID` nullable FK → `customer_account(id)`)
     - `storefront_order_id` (`UUID` nullable FK → `storefront_order(id)`)
     - `payment_method` (`VARCHAR(20)` `DEFAULT 'GATEWAY'`)

6. **`product_review`** (Rating & Ulasan Terverifikasi)
   - `id` (`UUID` PK)
   - `product_id` (`BIGINT` FK)
   - `product_variant_id` (`BIGINT` nullable FK)
   - `customer_account_id` (`UUID` FK)
   - `voucher_id` (`VARCHAR(255)` `UNIQUE NOT NULL`) — 1 pembelian hanya 1 ulasan
   - `rating` (`SMALLINT` `NOT NULL CHECK (rating BETWEEN 1 AND 5)`)
   - `comment` (`TEXT`)
   - `is_anonymous` (`BOOLEAN` `DEFAULT false`)
   - `is_hidden` (`BOOLEAN` `DEFAULT false`)
   - `admin_reply` (`TEXT` nullable), `replied_at`
   - `created_at`, `updated_at`

---

## 5. Rancangan API Endpoints (`apps/api`)

### Public / Customer Auth & Profile (`/public/customer/...`)
- `GET /public/customer/auth/google` — Redirect ke Google OAuth dengan `state` tenant bertanda tangan HMAC.
- `GET /public/customer/auth/google/callback` — Verifikasi token Google, upsert `customer_account`, terbitkan token sesi customer.
- `POST /public/customer/auth/google/token` *(alternatif jika memakai Google One-Tap / `@react-oauth/google` di client)* — Terima Google `credential` (`id_token`), verifikasi ke Google, terbitkan Customer JWT.
- `GET /public/customer/me` *(CustomerAuthGuard)* — Profil user, saldo dompet, status WA, ringkasan statistik order.
- `PATCH /public/customer/me` *(CustomerAuthGuard)* — Update nama tampilan / nomor WhatsApp.

### Keranjang & Checkout (`/public/customer/cart`, `/public/payment/...`)
- `GET /public/customer/cart` — Ambil isi keranjang + harga real-time terbaru (termasuk cek stok & flash sale).
- `POST /public/customer/cart/items` — Tambah/ubah qty item di keranjang (atau `POST /public/customer/cart/merge` untuk menggabungkan keranjang guest saat baru login).
- `DELETE /public/customer/cart/items/:id` — Hapus item.
- `POST /public/customer/checkout` *(CustomerAuthGuard, mendukung `WALLET` / `GATEWAY` / `SPLIT`)* — Checkout keranjang atau single item dengan saldo.
- Update `POST /public/payment/create` agar menerima `CustomerAuthGuard` opsional (`OptionalCustomerGuard`): jika user login, otomatis isi `customer_account_id` dan dukung metode bayar `WALLET`.

### Dompet & Top Up (`/public/customer/wallet/...`)
- `GET /public/customer/wallet` — Saldo saat ini + riwayat mutasi `wallet_ledger` (paginasi).
- `POST /public/customer/wallet/topup` — Buat tagihan QRIS/DOKU baru (`INV-TOPUP-...`).
- Webhook DOKU `/public/payment/notify` — Mendeteksi prefix `INV-TOPUP-` untuk memproses kredit saldo secara idempoten.

### Rating & Ulasan (`/public/reviews`, `/public/customer/reviews`)
- `GET /public/products/:productId/reviews` — Daftar ulasan publik + summary rata-rata rating (`avg_rating`, `total_reviews`, breakdown 1–5★).
- `GET /public/customer/reviews/pending` — Daftar pembelian user yang sudah `PAID` tapi belum diulas.
- `POST /public/customer/reviews` — Kirim rating & ulasan untuk `voucher_id` milik user tersebut.
- Endpoint Dashboard Admin (`/review/...` dengan `@RequirePermissions`): moderasi `hide/unhide` dan balas ulasan.

---

## 6. Roadmap Pengerjaan Bertahap (Agar Aman & Mudah Diuji)

### Fase 1 — Fondasi Akun Google & Riwayat Member (Prioritas Utama)
1. Migrasi tabel `customer_account` + kolom `voucher.customer_account_id` di tenant schema.
2. Backend module `CustomerAuth` (verifikasi Google token + `CustomerAuthGuard` terpisah dari admin + endpoint `/me`).
3. UI `Navbar` & halaman `/account`: tombol **Masuk dengan Google**, pengisian nomor WA sekali saja, **auto-fill CheckoutModal**, dan tab **Pesanan & Voucher Saya** di `/history` / `/account`.

### Fase 2 — Dompet Saldo (Top Up & Bayar Instan)
1. Migrasi tabel `wallet_ledger` & `wallet_topup` (`wallet_balance >= 0`).
2. Integrasi pembuatan tagihan `INV-TOPUP-...` dengan DOKU/QRIS dan handler kredit saldo idempoten di `/public/payment/notify`.
3. Opsi **"Bayar Pakai Saldo"** di `CheckoutModal` dengan `SELECT ... FOR UPDATE` untuk penerbitan voucher instan 0 detik.
4. Halaman `/account/wallet` untuk top up dan cek riwayat mutasi saldo.

### Fase 3 — Keranjang Belanja (`Cart`) & Multi-Item Checkout
1. Migrasi tabel `cart_item` + `storefront_order`.
2. Endpoint CRUD + merge keranjang guest (`localStorage`) ke database saat login.
3. UI Drawer Keranjang di `Navbar`, tombol **+ Keranjang** di kartu & detail produk, serta checkout multi-item (bisa pakai Saldo maupun QRIS).

### Fase 4 — Rating, Ulasan Terverifikasi & Moderasi Admin
1. Migrasi tabel `product_review`.
2. Endpoint submit review (`Verified Purchase` check via `voucher_id`) + agregasi rating produk.
3. Tampilkan skor bintang di `ProductGrid`, tab ulasan di `/product/[slug]`, tombol **"Beri Ulasan"** di riwayat pesanan, dan panel moderasi/balas ulasan di Dashboard admin.

---

## 7. Checklist Konfigurasi `.env` yang Nanti Dibutuhkan
- `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` (dari Google Cloud Console OAuth 2.0 Credentials).
- `CUSTOMER_JWT_SECRET` (secret khusus token pelanggan, **harus berbeda** dari `SECRET` admin dashboard).
- `GOOGLE_OAUTH_REDIRECT_URI` (mis. `https://api.digitalpremium.id/public/customer/auth/google/callback` atau berbasis `APP_URL`).
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID` di `apps/landingpage/.env` (jika memakai Google One-Tap / client button).
