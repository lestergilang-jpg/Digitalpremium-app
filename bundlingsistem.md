# Konsep & Blueprint Implementasi: Sistem Bundling Produk

Dokumen ini berisi ide konsep bisnis, alur pengalaman pengguna (UX), penanganan edge case (stok, redeem, refund, statistik), serta rancangan teknis implementasi fitur **Product Bundling** pada ekosistem VolveCapital (`apps/api`, `apps/dashboard`, `apps/landingpage`).

---

## 1. Ide Konsep Bisnis & Strategi Peningkatan Sales

Agar fitur bundling benar-benar menaikkan *Average Order Value* (AOV) dan konversi penjualan (bukan sekadar daftar paket baru yang jarang dilihat buyer), ada **3 konsep utama** yang saling melengkapi:

### 1.1 Paket Bundling Tetap (Curated Combo Packs)
Admin membuat paket kombinasi dari **2 atau lebih varian produk berbeda** (bahkan beda durasi pun boleh) dengan **harga bundle khusus**:
- **Contoh 1 — Paket Nonton Hemat:** `Netflix Bulanan (Rp 50.000)` + `Disney+ Bulanan (Rp 45.000)` → Harga Normal `Rp 95.000`, **Harga Bundle `Rp 85.000`** *(otomatis tampil badge **Hemat Rp 10.000** / **11%**)*.
- **Contoh 2 — Paket Kreator:** `CapCut Pro 1 Bulan` + `Canva Pro 1 Bulan` → lebih murah daripada beli satuan.
- **Contoh 3 — Paket Produktivitas / AI:** `ChatGPT Plus` + `Canva Pro`.
- **Contoh 4 — Paket Kuantitas / Durasi (Buy More Save More):** bisa juga mengombinasikan produk dengan varian tambahan lain sesuai kebutuhan toko.

### 1.2 "Hemat dengan Bundling!" (Cross-Sell di Halaman Detail Produk) ⭐ *Paling Efektif Naikkan Sales*
Mayoritas buyer datang mencari **1 produk spesifik** (misal buka `/product/netflix`). Jika bundle hanya ditaruh di menu terpisah, banyak buyer tidak tahu ada promo paket hemat.
- **Konsep:** Saat buyer membuka halaman `/product/netflix` (atau saat memilih varian `Netflix Bulanan`), tampilkan kartu rekomendasi **"Lebih Hemat Pakai Paket Bundling"** yang otomatis menarik semua paket bundle aktif yang mengandung produk/varian tersebut.
- Buyer langsung melihat perbandingan:
  > *"Tambah Disney+ Bulanan cukup nambah Rp 35.000 lagi! (Bundle Rp 85.000 — Hemat Rp 10.000)"*
  Dengan 1 klik tombol **"Ambil Paket Bundle"**, buyer langsung masuk ke checkout bundle.

### 1.3 Penampilan di Katalog (`/product`) & Landing Page
- **Di Halaman `/product`:**
  - Tambahkan pill filter khusus **`Paket Hemat / Bundling`** (atau bagian banner **"Paket Bundling Hemat"** di atas grid produk jika toko memiliki bundle aktif).
  - Setiap card bundle menampilkan:
    - Badge **`HEMAT Rp XX.XXX`** (dihitung otomatis dari selisih total harga normal varian vs harga bundle)
    - Daftar isi paket (misal: `✓ Netflix - Bulanan` + `✓ Disney+ - Bulanan`)
    - Harga normal dicoret + harga bundle menonjol
    - Indikator stok otomatis (tersedia jika semua varian di dalam bundle punya stok).

---

## 2. Arsitektur Inti: Bagaimana Bundle Bekerja dengan Sistem Voucher & Akun?

Ini bagian terpenting agar fitur bundling **kompatibel 100%** dengan sistem stok akun, bot auto-reset, redeem, riwayat pembelian, statistik penjualan, dan kalkulator refund yang sudah ada.

### Konsep Rekomendasi: **1 Kode Bundle (`BND-...`) Membungkus `N` Child Voucher (`VC-...`)**

Daripada membuat mekanisme akun baru dari nol, setiap pembelian bundle membuat:
- **1 Record `order_bundle` (`BND-XXXXXXXX`)** sebagai kode utama yang diterima buyer.
- **`N` Record `voucher` (`VC-...`)** di dalam transaksi yang sama — 1 voucher untuk setiap item varian di dalam bundle (misal 1 voucher `Netflix Bulanan` + 1 voucher `Disney+ Bulanan`).

```text
Checkout Bundle (Total Bayar Rp 85.000)
 ├── 1 Transaction (INV-PAYTRONIK-..., total_price: 85000)
 ├── 1 Bundle Voucher Code: BND-8X9K2M4P (untuk buyer)
 │     ├── Child Voucher 1: VC-AAA111 (Netflix Bulanan, allocated_price: 44.737)
 │     └── Child Voucher 2: VC-BBB222 (Disney+ Bulanan, allocated_price: 40.263)
```

#### Mengapa Arsitektur Ini Terbaik?
1. **Buyer Super Simpel (1x Bayar, 1 Kode, 1 Klik Redeem):**
   - Buyer hanya bayar **1 kali** di DOKU (`Rp 85.000`).
   - Di halaman `/success` dan WhatsApp, buyer menerima **1 kode `BND-XXXXXXXX`** dan 1 link `/redeem?code=BND-XXXXXXXX`.
   - Saat klik **"Aktivasi Semua Layanan Bundle"**, sistem otomatis me-redeem **semua child voucher** sekaligus dalam satu transaksi database dan langsung menampilkan semua kartu akun (email, password, profil, tutorial, Netflix Login Guide) di satu halaman!
2. **Stok Akun & Pool Tetap 100% Akurat:**
   - Masing-masing child voucher tetap mengambil slot `account_user` dari `product_variant_id` aslinya melalui logika `redeemVoucher` yang sudah ada.
   - Bot auto-reset, cek expired, dan `account_user` tetap berjalan normal tanpa perlu diubah.
3. **Statistik Penjualan & Laporan Keuangan Tetap Sinkron:**
   - Penjualan Netflix & Disney+ tetap tercatat di statistik masing-masing varian dengan proporsi omzet yang adil.
4. **Kompatibel dengan Kalkulator Refund (`/refundkalkulator`):**
   - Karena masing-masing layanan punya `allocated_price` (dihitung prorata dari kontribusi harga normalnya), jika suatu saat 1 dari 2 akun di bundle bermasalah (misal Disney+ saja yang perlu direfund), admin/buyer tetap bisa menghitung refund prorata untuk voucher item tersebut tanpa membatalkan layanan yang lain!

---

## 3. Penanganan Edge Case Penting

| Skenario | Solusi yang Dirancang |
|---|---|
| **1. Cek Stok Bundle** | Stok efektif bundle = **`MIN(stok item 1, stok item 2, ...)`**. Jika salah satu varian di dalam bundle stoknya `0`, maka bundle otomatis berstatus **Stok Habis** dan tidak bisa di-checkout (mencegah buyer sudah bayar tapi cuma dapat 1 dari 2 akun). |
| **2. Redeem Parsial (1 Item Berhasil, 1 Item Stok Habis Saat Redeem)** | Sebelum mengeksekusi redeem bundle, sistem melakukan pengecekan ketersediaan slot untuk **semua item** di awal transaksi DB (`SELECT ... FOR UPDATE` / validasi slot). Jika salah satu habis, transaksi di-rollback utuh (atau opsi: item yang tersedia tetap bisa diredeem per-voucher sambil menampilkan status item yang menunggu restock). **Disarankan:** dukung keduanya — tombol utama "Aktivasi Semua", namun tiap child card juga menampilkan status mandiri (`UNUSED` / `USED`) sehingga jika 1 item sempat kehabisan saat restock, buyer tetap bisa klaim item lainnya dulu. |
| **3. Alokasi Harga (`allocated_price`)** | Dihitung prorata agar totalnya tepat sama dengan harga bundle:<br>`allocated_i = Math.floor(bundle_price × (variant_price_i / total_normal_price))`, dan selisih pembulatan (misal Rp 1) ditambahkan ke item terakhir sehingga `SUM(allocated_price) === bundle_price`. |
| **4. Penggabungan dengan Kode Promo (`allow_promo`)** | Admin bisa mengatur di setiap bundle apakah boleh digabung dengan kode promo diskon (`allow_promo: true/false`, default `false` agar margin tidak jebol double-diskon). *Khusus kode promo bersaldo hasil refund (`is_balance_mode: true`), disarankan tetap boleh dipakai karena itu adalah uang/saldo milik buyer.* |
| **5. Masa Berlaku Bundle (Promo Terbatas)** | Opsional: admin dapat mengisi `start_date` dan `end_date` jika ingin membuat *Flash Bundle* (misal Bundle Akhir Pekan / Promo Gajian), atau dikosongkan agar aktif permanen. |
| **6. Perubahan Harga Varian Asli** | Jika harga satuan varian diupdate (misal Netflix naik dari Rp 50rb ke Rp 55rb), badge *"Hemat Rp ..."* otomatis dihitung ulang secara dinamis terhadap harga terbaru. *(Opsional: tambahkan peringatan di Dashboard jika `bundle_price >= total_normal_price`.)* |
| **7. Riwayat Pembelian (`/history`)** | Di halaman `/history`, bundle tampil rapi sebagai 1 grup pesanan (atau masing-masing item dengan badge `Bagian dari Paket Bundle`). |

---

## 4. Desain Database & Migration (`apps/api`)

### 4.1 Tabel Baru di Schema Tenant

1. **`product_bundle`**
   | Kolom | Tipe | Keterangan |
   |---|---|---|
   | `id` | `BIGSERIAL PRIMARY KEY` | ID bundle |
   | `name` | `VARCHAR(150) NOT NULL` | Nama paket (misal `Paket Nonton Hemat: Netflix + Disney+`) |
   | `slug` | `VARCHAR(160) NOT NULL UNIQUE` | URL slug (`/bundle/paket-nonton-hemat`) |
   | `description` | `TEXT NULL` | Deskripsi singkat paket |
   | `bundle_price` | `INTEGER NOT NULL` | Harga jual bundle (misal `85000`) |
   | `is_active` | `BOOLEAN NOT NULL DEFAULT true` | Toggle aktif/nonaktif |
   | `allow_promo` | `BOOLEAN NOT NULL DEFAULT false` | Izinkan kode promo diskon tambahan |
   | `badge_text` | `VARCHAR(50) NULL` | Label opsional (misal `TERHEMAT`, `FAVORIT`) |
   | `sort_order` | `INTEGER NOT NULL DEFAULT 0` | Urutan tampil |
   | `start_date` / `end_date` | `TIMESTAMPTZ NULL` | Periode aktif opsional |
   | `created_at` / `updated_at` | `TIMESTAMPTZ` | Timestamp |

2. **`product_bundle_item`**
   | Kolom | Tipe | Keterangan |
   |---|---|---|
   | `id` | `BIGSERIAL PRIMARY KEY` | ID item |
   | `bundle_id` | `BIGINT NOT NULL` | FK → `product_bundle.id` (`ON DELETE CASCADE`) |
   | `product_variant_id` | `BIGINT NOT NULL` | FK → `product_variant.id` (`ON DELETE CASCADE`) |
   | `quantity` | `INTEGER NOT NULL DEFAULT 1` | Jumlah slot/voucher varian ini dalam bundle (default `1`) |
   | `sort_order` | `INTEGER NOT NULL DEFAULT 0` | Urutan item |

3. **`bundle_order`** *(menghubungkan kode `BND-XXXXXXXX` dengan transaksi & child vouchers)*
   | Kolom | Tipe | Keterangan |
   |---|---|---|
   | `id` | `VARCHAR(64) PRIMARY KEY` | Kode bundle untuk buyer (misal `BND-8X9K2M4P`) |
   | `bundle_id` | `BIGINT NOT NULL` | FK → `product_bundle.id` |
   | `transaction_id` | `VARCHAR NOT NULL` | FK → `transaction.id` |
   | `payment_id` | `VARCHAR NOT NULL` | Order ID pembayaran (`INV-...`) |
   | `buyer_name` / `buyer_email` / `buyer_whatsapp` | `VARCHAR` | Info buyer |
   | `status` | `VARCHAR(20)` | `'PENDING' \| 'UNUSED' \| 'PARTIAL' \| 'USED' \| 'EXPIRED'` |
   | `payment_status` | `VARCHAR(20)` | `'PENDING' \| 'PAID' \| 'FAILED' \| 'EXPIRED'` |
   | `created_at` / `updated_at` | `TIMESTAMPTZ` | Timestamp |

4. **Tambahan Kolom pada `voucher` & `transaction_item`**
   - `voucher.bundle_order_id` (`VARCHAR(64) NULL`, FK → `bundle_order.id`)
   - `voucher.allocated_price` (`INTEGER NULL` — menyimpan harga prorata item untuk akurasi statistik & refund)

---

## 5. Desain Backend API (`apps/api`)

### 5.1 Endpoint Dashboard (`BundleModule` — Protected `product.*`)
- `GET /product-bundle` — daftar semua bundle beserta item varian, total harga normal, nominal hemat, dan stok efektif (`MIN` stok item).
- `POST /product-bundle` — buat bundle baru (minimal 2 item varian atau total `quantity >= 2`, validasi `bundle_price >= 0`).
- `PATCH /product-bundle/:id` — edit nama, harga bundle, daftar item, toggle `is_active`, `allow_promo`, periode.
- `PUT /product-bundle/reorder` — urutkan bundle (drag & drop seperti kategori).
- `DELETE /product-bundle/:id` — hapus bundle (aman; tidak menghapus order lama jika di-soft-delete atau blokir hapus jika sudah ada transaksi, cukup nonaktifkan).

### 5.2 Endpoint Publik (`PublicController`)
1. **`GET /public/bundle`** (opsional query `?product_id=...` atau `?variant_id=...`):
   - Mengembalikan bundle yang `is_active = true` dan dalam periode aktif, lengkap dengan:
     - `items` (nama produk, nama varian, durasi, harga normal satuan, stok item)
     - `normal_price` (total harga satuan)
     - `bundle_price`
     - `savings_amount` (`normal_price - bundle_price`) & `savings_percent`
     - `stock` (`MIN` stok semua item)
2. **`POST /public/bundle/payment/create`**:
   - Cek stok semua item varian di bundle (`>= item.quantity`).
   - Hitung harga (plus validasi promo jika `allow_promo` atau saldo refund).
   - Buat 1 `Transaction`, 1 `bundle_order` (`BND-...`), dan `N` child `Voucher` (`VC-...`) dengan `allocated_price` prorata.
   - Integrasi DOKU Checkout (dan bypass DOKU jika total bayar Rp 0 dari saldo promo refund).
3. **`handlePaymentNotify` & `checkPaymentStatus`**:
   - Saat DOKU mengirim `SUCCESS`, update `bundle_order` **dan seluruh child `voucher`** menjadi `PAID` & `UNUSED`.
   - Kirim 1 notifikasi WhatsApp & email berisi kode `BND-XXXXXXXX` beserta daftar layanan di dalam bundle.
4. **`GET /public/voucher/:code`** & **`POST /public/voucher/redeem`**:
   - Deteksi otomatis jika `code` diawali `BND-`:
     - `GET /public/voucher/BND-...`: mengembalikan info paket bundle beserta daftar seluruh child voucher dan detail akun masing-masing jika sudah diredeem.
     - `POST /public/voucher/redeem` dengan `{ voucher_code: "BND-..." }`: otomatis me-redeem semua child voucher berstatus `UNUSED` dalam satu proses, lalu mengembalikan array semua akun!

---

## 6. Desain UI Dashboard & Landing Page

### 6.1 Dashboard (`apps/dashboard`)
- Menu baru di Sidebar (grup `Produk`): **Paket Bundling** (`/dashboard/product-bundle`).
- Halaman manajemen bundle:
  - Form buat/edit paket:
    - Nama Paket, Deskripsi, Badge Opsional
    - **Builder Item Bundle:** pilih varian produk + jumlah (bisa tambah 2, 3, atau lebih item).
    - **Kalkulator Harga Real-time di Form:**
      - `Total Harga Normal: Rp 95.000` *(otomatis dijumlah)*
      - Input `Harga Bundle: Rp 85.000`
      - Preview langsung: `Buyer Hemat Rp 10.000 (10.5%)` + indikator stok saat ini.
    - Toggle `Aktif` & `Boleh Pakai Kode Promo`.
  - Daftar paket bundle dengan status stok, jumlah terjual, dan drag-and-drop urutan.

### 6.2 Landing Page (`apps/landingpage`)
1. **Section / Filter di `/product` & Homepage:**
   - Banner atau tab **"Paket Bundling Hemat"** yang menampilkan card bundle berisi:
     - Badge `HEMAT Rp 10.000`
     - Daftar isi (`Netflix Bulanan` + `Disney+ Bulanan`)
     - Harga normal dicoret + harga bundle besar + tombol **"Beli Bundle"**
2. **Halaman Detail Bundle (`/bundle/[slug]` atau modal pilihan paket):**
   - Penjelasan lengkap masing-masing layanan yang didapat dalam 1 paket, total penghematan, dan tombol checkout.
3. **Widget Cross-Sell di Halaman Produk (`/product/[slug]`):**
   - Jika produk yang sedang dilihat termasuk dalam 1+ paket bundle aktif, tampilkan kotak rekomendasi **"Lebih Hemat Pakai Bundling!"** di bawah pilihan varian.
4. **Halaman `/redeem` & `/success`:**
   - Mendukung kode `BND-...` secara mulus: setelah bayar atau saat redeem 1 kode `BND-...`, langsung tampil daftar akun semua layanan (misal Kartu Akun Netflix + Kartu Akun Disney+) lengkap dengan tombol copy & panduan login masing-masing.

---

## 7. Tahapan Implementasi yang Disarankan

Jika ingin dikerjakan bertahap agar cepat rilis dan aman di production:

- **Tahap 1 (Core Bundling — MVP):**
  1. Migration & model `product_bundle`, `product_bundle_item`, `bundle_order` + relasi di `voucher`.
  2. CRUD Paket Bundling di Dashboard (`/dashboard/product-bundle`).
  3. Checkout, DOKU webhook, dan Redeem `BND-...` di API + tampilan bundle di `/product` & `/redeem`.
- **Tahap 2 (Boost Konversi):**
  1. Widget rekomendasi *"Lebih Hemat Pakai Bundling"* di `/product/[slug]`.
  2. Section khusus Paket Bundling di Homepage & laporan omzet bundle di Dashboard.

---

## 8. Pertanyaan Sebelum Mulai Implementasi

Kalau konsep di atas sudah cocok, beri tahu preferensimu untuk 3 detail ini sebelum mulai coding:
1. **Saat Redeem Bundle:** Lebih suka **1 kode `BND-...`** yang otomatis mengaktifkan semua layanan sekaligus di `/redeem`, atau dapat **banyak kode `VC-...` terpisah**?
2. **Pengiriman WhatsApp:** Cukup kirim **1 pesan berisi kode `BND-...` + link redeem**, atau ingin langsung mencantumkan daftar child voucher-nya juga?
3. **Kode Promo Diskon:** Paket bundling **tidak bisa digabung** kode promo diskon (default aman), kecuali kode promo **saldo refund** tetap bisa dipakai — setuju?
