# Rancangan Sistem Level Nasabah (Google Member Loyalty Tiers)

Dokumen ini merancang sistem tingkatan (**Level Nasabah**) khusus pelanggan yang login Google di Storefront, lengkap dengan halaman konfigurasi khusus di Dashboard admin untuk mengatur syarat order, diskon otomatis semua produk, dan **custom benefit** per level.

---

## 1. Struktur Tingkatan Level (4 Tingkatan Default)

Pada permintaan awal disebut 4 tingkatan dengan 3 nama utama (*Reguler*, *Prioritas*, *Solitaire*). Supaya tidak ada celah angka pada batas order (misal order ke-15 tepat), serta mengakomodasi 4 tingkatan secara utuh, struktur default yang disarankan adalah:

| Urutan | Nama Level | Syarat Order Lunas (`PAID`) | Diskon Semua Produk | Warna / Tema Kartu | Keterangan |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Nasabah Reguler** | `0 – 15` order | `0%` | Slate / Abu-abu | Level awal otomatis saat baru login Google |
| **2** | **Nasabah Prioritas** | `16 – 30` order | `1%` | Amber / Emas | Pelanggan mulai rutin repeat order |
| **3** | **Nasabah Solitaire** | `31 – 50` order | `2%` | Emerald / Hijau Premium | Pelanggan loyal kelas atas |
| **4** | **Nasabah Private** | `> 50` order *(atau ≥ 51)* | `3%` *(bisa diubah admin)* | Obsidian / Ungu-Gold | Tier tertinggi *(opsional, bisa diedit/nonaktifkan dari Dashboard)* |

> **Catatan:** Semua nama level, batas minimal order, persentase diskon, warna kartu, dan daftar custom benefit **sepenuhnya bisa diubah, ditambah, atau dihapus** langsung dari halaman khusus Dashboard Admin (tidak di-hardcode mati). Jika admin hanya ingin mengaktifkan 3 level (Reguler `0-15`, Prioritas `16-30`, Solitaire `>30`), cukup nonaktifkan tier ke-4 dari Dashboard.

---

## 2. Ide-Ide Menarik untuk Memaksimalkan Repeat Order & Profit

### A. Progress Bar Gamifikasi & Kartu Ala Perbankan ("Nasabah Card")
- Di halaman `/account` (Member Hub) dan dropdown Profil Navbar, tampilkan kartu digital bertema sesuai levelnya (**Reguler**, **Prioritas**, **Solitaire**, **Private**).
- Tambahkan **Progress Bar Menuju Level Berikutnya**:
  > *"12 / 16 order — **4 order lagi** menuju **Nasabah Prioritas** (Dapat Diskon 1% Semua Produk Selamanya!)"*
- **Psikologi:** Efek *Goal-Gradient* membuat pelanggan yang sudah di order ke-13 atau ke-28 terdorong menyelesaikan beberapa order lagi (atau checkout lewat keranjang) demi membuka badge & diskon level berikutnya.

### B. Sinkronisasi Order Lama Langsung Dihitung (*Endowed Progress*)
- Saat customer login Google dan riwayat order lamanya (dari Guest atau Shopee) tersinkron lewat email/WA, seluruh voucher **`PAID`** miliknya langsung ikut dihitung ke total order level!
- **Dampaknya:** Pembeli setia yang baru pertama kali login Google langsung kaget senang karena otomatis menyandang status **Nasabah Prioritas** atau **Solitaire**, bukan mulai dari 0.

### C. Pengaman Anti-Farming Level (*Minimum Order Value Rule*)
- Masalah yang sering terjadi: kalau syarat naik level hanya *"jumlah order"*, pembeli bisa membeli produk promo/gratis `Rp 0` (100% dibayar pakai kode promo/poin) berulang kali agar cepat jadi Solitaire.
- **Solusi di Dashboard:** Sediakan pengaturan **Aturan Hitung Order Level**:
  - **Minimal Harga Bayar per Order** (misal default `Rp 1` — order `Rp 0` gratis tidak dihitung, atau admin bisa set minimal `Rp 5.000`).
  - **Basis Hitung**: `Per Voucher Item (PAID)` atau `Per Transaksi/Invoice (PAID)` (configurable).

### D. Custom Benefit Fleksibel (Selain Diskon Persen)
Di halaman khusus Dashboard, selain **Diskon % Semua Produk**, admin bisa mengatur benefit tambahan pada setiap level:
1. **Diskon Produk Otomatis (`0% – 50%`)**: Otomatis memotong harga varian maupun bundle tanpa perlu mengetik kode promo.
2. **Pengaturan Stacking (Keamanan Margin)**:
   - Toggle: *"Boleh digabung dengan Harga Flash Sale?"* (misal default: `Tidak`, agar margin Flash Sale tetap aman)
   - Toggle: *"Boleh digabung dengan Kode Promo?"* (misal: `Ya` atau `Tidak`)
   - Toggle: *"Boleh digabung dengan Pemakaian Poin?"* (disarankan: `Ya`, agar poin tetap terasa berguna)
3. **Pengali Bonus Poin Ulasan Ekstra (`+0%`, `+25%`, `+50%`)** *(opsional)*:
   - Contoh: Solitaire yang menulis ulasan mendapat ekstra +25% atau +50% poin review dibanding Reguler.
4. **Daftar Custom Benefit Teks Bebas (Bullet Points)**:
   - Admin bisa mengetik benefit tambahan apa saja per level (contoh: *"Prioritas CS & Penggantian Akun Kendala"*, *"Akses Link Order Tercepat"*, *"Free Upgrade Masa Aktif Event Tertentu"*) yang langsung ditampilkan ke customer di halaman `/account` & modal detail level!

### E. Tampilan Harga Coret Spesial Member di Storefront
- Saat member Prioritas/Solitaire membuka halaman produk (`/product/[slug]`), keranjang (`CartDrawer`), atau `CheckoutModal`, langsung tampilkan badge halus di sebelah harga:
  > `Rp 20.500` → **`Rp 20.090`** *(Harga Nasabah Solitaire -2%)*
- Pembeli langsung merasakan privilege nyata sebelum menekan tombol bayar.

### F. Fitur Admin "Fast Track / Manual Level Override"
- Terkadang ada reseller besar atau pelanggan VIP yang baru pindah dari Shopee/WA atau belum sampai 30 order di web, tapi ingin langsung kamu beri status **Nasabah Solitaire**.
- Dari halaman Level Nasabah / Profil CRM 360°, admin bisa **pin/override level customer tertentu secara manual** (*Auto* vs *Manual Override*).

### G. Aturan Turun 1 Tingkat Jika Tidak Ada Order 35 Hari (*FOMO Loss Aversion*)
- **Aturan Utama:** Jika member Google sudah berada di level di atas **Nasabah Reguler** dan tidak memiliki order lunas (`PAID`) baru selama **35 hari berturut-turut** sejak order terakhirnya, maka level otomatis **turun 1 tingkat** (dan turun 1 tingkat lagi setiap kelipatan 35 hari berikutnya, mentok di level dasar *Nasabah Reguler*).
  - Contoh: **Nasabah Solitaire** → vakum 35 hari → turun ke **Nasabah Prioritas** → vakum lagi 35 hari (total 70 hari) → turun ke **Nasabah Reguler**.
- **Peringatan FOMO H-7 Sebelum Turun:** Saat sisa hari tinggal `≤ 7 hari` (hari ke-28 hingga ke-34 tanpa order), tampilkan banner peringatan di `/account`:
  > *"Pertahankan status **Nasabah Solitaire (-2%)**! Lakukan 1 order lagi dalam **5 hari** sebelum level turun ke Nasabah Prioritas."*
- **Mekanisme Naik Kembali (Dapat Diatur Admin di Dashboard):**
  1. **Mode Reaktivasi Instan (`INSTANT_REACTIVATE` — Rekomendasi):** Begitu customer yang sempat turun melakukan **1x order lunas (`PAID`)**, timer inaktif kembali ke `0 hari`, sehingga levelnya langsung pulih sesuai akumulasi total ordernya. Efek psikologisnya jauh lebih kuat (*"Order 1x saja untuk aktifkan kembali diskon Solitaire 2%!"*) dibanding menghukum permanen.
  2. **Mode Reset Order (`STRICT_STEP`):** Jika tidak order 35 hari, level turun 1 tingkat dan `level_order_baseline` disesuaikan ke syarat minimal tier bawahnya, sehingga customer harus mengumpulkan selisih order lagi untuk naik kembali.
- **Perlindungan Manual Override:** Member yang levelnya di-pin manual oleh admin memiliki opsi *"Bebaskan dari auto-downgrade 35 hari"* (default: aktif).

### H. Integrasi ke Dashboard CRM & Daftar Voucher
- Badge level (`Reguler` / `Prioritas` / `Solitaire` / `Private`) ikut tampil di:
  - **CRM Profil 360°** & **Antrian Follow-Up** (sehingga copywriting WA untuk Solitaire bisa dibuat lebih spesial: *"Halo Kak Bella (Nasabah Solitaire)..."*, sekaligus menargetkan member yang sisa ≤ 7 hari sebelum turun level!).
  - **Daftar Voucher Dashboard** di sebelah badge hijau `Login Google`.

---

## 3. Desain Halaman Khusus Dashboard (`/dashboard/member-level`)

Halaman khusus terpisah dari Pengaturan umum agar admin leluasa mengelola program loyalitas:

1. **Bar Ringkasan Statistik Member**:
   - Jumlah Member Google aktif per level (misal: Reguler `142`, Prioritas `24`, Solitaire `9`, Private `2`), Total Diskon Level yang sudah diberikan, dan Omzet dari Member Prioritas/Solitaire.
2. **Editor Kartu & Konfigurasi 4 Tingkatan (Visual + Live Preview)**:
   - Daftar tingkatan tersusun rapi sebagai kartu/tab per level:
     - **Nama Level** (teks bebas, mis. `Nasabah Prioritas`)
     - **Rentang Jumlah Order Lunas (`min_orders` – `max_orders`)**
     - **Diskon Semua Produk (%)** + Maksimal Potongan per Transaksi (`Rp`, opsional `0` = tanpa batas)
     - **Aturan Gabung Promo/Flash Sale** (checkbox)
     - **Tema Warna Badge & Kartu** (`Slate`, `Amber/Gold`, `Emerald`, `Violet/Obsidian`, `Blue`)
     - **Custom Benefits List**: input list dinamis (`+ Tambah Benefit`, hapus baris, urutkan) yang langsung tampil ke customer.
     - **Live Preview Kartu Member** di sisi kanan/atas seperti yang tampil di `/account`.
   - Tombol `+ Tambah Level Baru` / `Simpan Perubahan`.
3. **Panel Aturan Perhitungan Order & Retensi (35 Hari)**:
   - Basis hitung: **Per Voucher Lunas (`PAID`)** vs **Per Transaksi (`payment_id`)**.
   - Minimal nominal bayar agar order terhitung naik level (misal `> Rp 0` supaya voucher Rp 0 tidak terhitung).
   - **Auto-Downgrade Inaktif**: toggle aktif/nonaktif, jumlah hari inaktif (default **`35` hari** = turun 1 tingkat per kelipatan 35 hari), hari warning FOMO (default `7` hari sebelum turun), dan pilihan mode pemulihan (`INSTANT_REACTIVATE` vs `STRICT_STEP`).
4. **Tabel Member Google & Manual Override**:
   - Pencarian cepat member Google (nama/email/WA) untuk melihat jumlah order terhitung, level aktif saat ini, dan opsi **Override Level** manual jika admin ingin menaikkan level reseller/VIP secara instan.

---

## 4. Rancangan Teknis Backend & Database (`apps/api`)

### A. Schema Baru (per Tenant Schema)
Tambahkan di `apps/api/src/modules/storefront/storefront-schema.sql.ts` + file migrasi Umzug baru:

1. **Tabel `member_level`**:
   - `id` (`UUID PRIMARY KEY DEFAULT gen_random_uuid()`)
   - `code` (`VARCHAR(40) UNIQUE`) — e.g. `REGULER`, `PRIORITAS`, `SOLITAIRE`, `PRIVATE`
   - `name` (`VARCHAR(80)`) — e.g. `Nasabah Reguler`
   - `description` (`TEXT NULL`)
   - `min_orders` (`INTEGER NOT NULL DEFAULT 0`)
   - `max_orders` (`INTEGER NULL`) — `NULL` berarti tak terbatas ke atas
   - `discount_percent` (`NUMERIC(5,2) NOT NULL DEFAULT 0`) — `0` sampai `50`
   - `max_discount_amount` (`BIGINT NULL`) — batas maksimal potongan per transaksi jika perlu
   - `review_bonus_percent` (`INTEGER NOT NULL DEFAULT 0`) — opsional ekstra % poin review
   - `allow_stack_promo` (`BOOLEAN NOT NULL DEFAULT TRUE`)
   - `allow_stack_flash_sale` (`BOOLEAN NOT NULL DEFAULT FALSE`)
   - `badge_theme` (`VARCHAR(30) NOT NULL DEFAULT 'slate'`)
   - `custom_benefits` (`JSONB NOT NULL DEFAULT '[]'::jsonb`) — array teks custom benefit
   - `sort_order` (`INTEGER NOT NULL DEFAULT 1`)
   - `is_active` (`BOOLEAN NOT NULL DEFAULT TRUE`)
   - `created_at`, `updated_at`
   - *(Auto-seed 4 level default saat schema diinisialisasi bila tabel `member_level` masih kosong).*

2. **Kolom Tambahan di `customer_account`**:
   - `manual_member_level_id` (`UUID NULL REFERENCES member_level(id) ON DELETE SET NULL`)
   - `manual_level_exempt_downgrade` (`BOOLEAN NOT NULL DEFAULT TRUE`) — kebal dari aturan turun level 35 hari bila di-override manual
   - `level_downgrade_steps` (`INTEGER NOT NULL DEFAULT 0`) & `last_level_activity_at` (`TIMESTAMP WITH TIME ZONE NULL`) — dipakai jika admin memilih mode `STRICT_STEP`

3. **Kolom Jejak Diskon Level di `storefront_order` dan `voucher`**:
   - `member_level_id` (`UUID NULL`)
   - `member_level_name` (`VARCHAR(80) NULL`)
   - `member_discount_amount` (`BIGINT NOT NULL DEFAULT 0`)

4. **Tenant Setting `STOREFRONT_MEMBER_LEVEL_SETTINGS`**:
   - `{ count_basis: 'VOUCHER' | 'ORDER', min_paid_amount_to_count: 1, inactivity_downgrade_enabled: true, inactivity_downgrade_days: 35, inactivity_warning_days: 7, inactivity_recovery_mode: 'INSTANT_REACTIVATE' }`

### B. Alur Perhitungan Harga & Keamanan Checkout (Server-Side)
Semua endpoint checkout (`PublicService.createPayment`, `PublicService.createBundlePayment`, dan `StorefrontService.checkoutCart`) wajib menghitung ulang diskon level di sisi server menggunakan satu helper terpusat (`resolveCustomerMemberLevelInTx`):

1. Hitung **Harga Dasar** (harga normal atau harga Flash Sale).
2. Jika user login Google (`customerAccountId`), tentukan level aktif customer:
   - Jika `manual_member_level_id` diisi & level aktif -> pakai level tersebut.
   - Jika tidak:
     - Hitung jumlah order `PAID` customer (`voucher` dengan `payment_status = 'PAID'` & nilai bayar `>= min_paid_amount_to_count`) serta `last_paid_order_at`.
     - Cocokkan ke `baseTierIndex` pada daftar `member_level` aktif yang terurut (`sort_order ASC`).
     - **Evaluasi Aturan 35 Hari Inaktif:** Jika `inactivity_downgrade_enabled = true` dan `last_paid_order_at` sudah terlewat ≥ `35` hari, hitung `downgradeSteps = Math.floor(daysSinceLastPaid / inactivity_downgrade_days)`, lalu turunkan index level menjadi `Math.max(0, baseTierIndex - downgradeSteps)` *(tidak turun di bawah level dasar `Reguler`)*.
     - Hitung juga `days_until_downgrade` dan `is_downgrade_warning` (`<= inactivity_warning_days`) untuk ditampilkan ke UI Storefront `/account`.
3. Terapkan **Diskon Level Member**:
   - Cek rule `allow_stack_flash_sale` jika item memakai Flash Sale.
   - Potongan = `Math.floor(eligibleSubtotal * discount_percent / 100)` (dibatasi `max_discount_amount` bila diset).
4. Setelah itu lanjutkan ke **Kode Promo** (jika `allow_stack_promo` atau belum kena diskon level) → **Poin Belanja (FEFO)** → **Saldo Dompet / QRIS DOKU**.
5. Simpan `member_level_id`, `member_level_name`, dan `member_discount_amount` ke `voucher` / `storefront_order` sebagai bukti histori audit.

### C. Endpoint API Baru & Pembaruan
- **Admin Endpoints (`/member-levels`, dilindungi `AdminAuthGuard`)**:
  - `GET /member-levels` — list semua level + statistik jumlah member + pengaturan global hitung order.
  - `POST /member-levels` — tambah level baru.
  - `PATCH /member-levels/:id` — ubah nama, syarat order, diskon %, custom benefits, tema, status aktif.
  - `DELETE /member-levels/:id` — hapus level custom (proteksi tidak bisa hapus jika masih menjadi level dasar/satu-satunya).
  - `PATCH /member-levels/settings/rules` — simpan `count_basis` & `min_paid_amount_to_count`.
  - `GET /member-levels/members` & `PATCH /member-levels/members/:customerId/override` — cari member Google & atur manual override level.
- **Public / Storefront Endpoints**:
  - `GET /public/member-levels` — daftar tingkatan & benefit aktif untuk ditampilkan di Landing Page (`/account`).
  - `GET /public/customer/me` — sertakan objek `member_level` (level aktif, `%` diskon, progress order saat ini, target level selanjutnya, sisa order lagi, daftar custom benefit).

---

## 5. Rancangan UI Storefront (`apps/landingpage`)

1. **`/account` (Member Hub)**:
   - Badge level di kartu profil atas (misal **`NASABAH PRIORITAS • Diskon 1%`**).
   - Progress bar visual ke level berikutnya (*"3 order lagi menuju Nasabah Solitaire (-2%)"*).
   - **Banner Peringatan FOMO Retensi** bila belum ada order `28–34` hari (*"Order 1x dalam 4 hari lagi untuk mempertahankan status Nasabah Solitaire!"*) atau pemberitahuan reaktivasi jika baru turun 1 tingkat karena 35 hari tidak order.
   - Tab atau Modal **"Level & Benefit"** berisi daftar 4 tingkatan beserta daftar **custom benefit** masing-masing level agar pembeli termotivasi naik level.
2. **Halaman Produk (`/product/[slug]`), `CheckoutModal`, `BundleCheckoutModal`, & `CartDrawer`**:
   - Tampilkan estimasi harga setelah **Diskon Nasabah** secara real-time saat user login Google.
   - Tampilkan baris rinci **"Diskon Nasabah Prioritas (-1%)"** di Ringkasan Pembayaran sebelum total bayar.

---

## 6. Checklist Implementasi

- [x] **Phase 1 — Database & Backend Core (`apps/api`)**:
  - [x] Tambah tabel `member_level`, kolom `customer_account.manual_member_level_id`, serta kolom `member_level_*` di `storefront_order` dan `voucher` (+ migrasi Umzug + seed 4 tier default).
  - [x] Buat helper resolver level, kalkulasi aturan turun level 35 hari inaktif, & kalkulasi diskon member (`evaluateCustomerLevelStatus`, `computeMemberLevelDiscount`).
  - [x] Integrasikan diskon level ke `createPayment`, `createBundlePayment`, `checkoutCart`, serta respons `GET /public/customer/me` dan `GET /public/member-levels`.
  - [x] Buat CRUD & Override endpoints di modul `/member-levels` untuk Dashboard.
- [x] **Phase 2 — Halaman Khusus Dashboard (`apps/dashboard`)**:
  - [x] Tambah route baru `/dashboard/member-level` + item menu di sidebar Dashboard.
  - [x] Bangun UI statistik member per level, Editor Level + Custom Benefits + Live Preview Card, Pengaturan Rules, dan tabel Manual Override member.
  - [x] Tampilkan badge level nasabah di CRM 360° & Daftar Voucher Dashboard.
- [x] **Phase 3 — Landing Page UX (`apps/landingpage`)**:
  - [x] Tambah info `member_level` pada `useCustomerAuth` & badge + progress bar + tab benefit (`Level Nasabah`) + banner peringatan 35 hari di `/account`.
  - [x] Tampilkan potongan harga member otomatis di `product/[slug]`, `checkout-modal.tsx`, `bundle-checkout-modal.tsx`, dan `cart-drawer.tsx`.
- [x] **Phase 4 — Verifikasi**:
  - [x] Build seluruh workspace (`@volvecapital/api`, `@volvecapital/dashboard`, `landingpage`) dan uji skenario checkout + perhitungan diskon di backend.
