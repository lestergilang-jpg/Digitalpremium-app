# Konsep & Rancangan Implementasi Sistem Flash Sale

Dokumen ini berisi konsep produk dan blueprint teknis fitur **Flash Sale** untuk **API (`apps/api`)**, **Dashboard Admin (`apps/dashboard`)**, dan **Landing Page (`apps/landingpage`)**, mendukung item **Varian Produk Satuan** maupun **Paket Bundling**.

---

## 1. Rekomendasi Konsep & Pengalaman Pengguna (UX)

### A. Struktur Campaign + Multi-Item
Daripada membuat timer terpisah-pisah per produk, gunakan model **1 Campaign Flash Sale berisi N Item**:
- **Campaign (`flash_sale`):** punya nama (mis. *"Flash Sale Harian"*), waktu mulai (`start_at`), durasi/waktu selesai (`end_at`), status aktif (`is_active`), dan aturan promo (`allow_promo`).
- **Item (`flash_sale_item`):** setiap campaign bisa diisi **beberapa varian produk** (mis. *Netflix - Harian* Rp 5.100 -> Rp 4.000) **sekaligus Paket Bundle** (mis. *Entertainment Pack* Rp 90.100 -> Rp 79.000).

### B. Popup Penawaran + Slider & Tombol Tutup (`X`)
1. **Kapan Muncul:**
   - Otomatis muncul ~800ms setelah pengunjung membuka website jika ada minimal **1 item flash sale aktif** dan stoknya > 0.
   - **Dikecualikan** di halaman transaksional (`/success`, `/redeem`, `/l/[code]`) agar tidak mengganggu customer yang sedang bayar atau klaim voucher.
2. **Tombol Silang (`X`) & Pengingat Mini:**
   - Pengunjung bisa klik **`X`** di pojok kanan atas popup atau tombol *"Lewati / Nanti saja"* untuk menutup popup dan lanjut menjelajah web seperti biasa.
   - Status tutup disimpan di `sessionStorage` (berdasarkan `campaignId` & `updated_at`), sehingga tidak terus muncul ulang saat customer berpindah halaman di sesi yang sama.
   - *(Opsional Nilai Tambah):* Setelah ditutup, tampilkan floating pill kecil di pojok layar (mis. `⚡ Flash Sale • 01:45:20`) agar jika customer berubah pikiran, popup bisa dibuka lagi dengan 1 klik.
3. **Slider / Carousel Otomatis untuk >= 2 Produk:**
   - Jika terdapat 2 atau lebih item (varian maupun bundle) dalam flash sale aktif:
     - Popup menampilkan **tombol panah kiri/kanan** (`<` / `>`), dukungan **geser/swipe** di HP, dan **dot indicator** (`1 / 3`).
     - Auto-slide halus tiap ~5 detik dan otomatis berhenti (*pause*) saat cursor diarahkan ke popup.
4. **Isi Setiap Kartu Slide Popup:**
   - Badge `⚡ FLASH SALE` + **Countdown Timer** live (`JJ:MM:DD`)
   - Label tipe item (`Varian Satuan` atau `Paket Bundling`)
   - Nama Produk & Varian (atau daftar isi paket jika Bundle)
   - Harga normal dicoret (`Rp 5.100`) -> Harga Flash Sale menonjol (`Rp 4.000`) + badge hemat (`Hemat Rp 1.100 / -22%`)
   - Info kelangkaan (*urgency*): sisa kuota flash sale atau sisa stok real
   - Tombol **`Beli Sekarang`** -> langsung menutup popup dan membuka `<CheckoutModal />` (untuk varian) atau `<BundleCheckoutModal />` (untuk bundle) dengan harga flash sale terpasang!

### C. Sinkronisasi Harga di Halaman Katalog & Keamanan Checkout
- **Konsisten di `/product` & `/product/[slug]`:** Produk/bundle yang sedang flash sale juga menampilkan badge `⚡ FLASH SALE`, countdown ringkas, harga coret, dan harga flash sale di halaman katalog & detail produk (supaya customer tidak bingung jika melihat harga berbeda antara popup dan halaman `/product`).
- **Harga Dihitung Ulang di Server (Anti-Manipulasi):** Backend tidak mempercayai harga dari browser. Saat `POST /public/payment/create` atau `POST /public/bundle/payment/create`, server memeriksa apakah varian/bundle tersebut punya item flash sale aktif (`is_active = true`, `NOW() BETWEEN start_at AND end_at`, stok > 0, dan `quota = 0 OR sold_count < quota`), lalu otomatis memakai **harga flash sale** sebagai `grossAmount`.
- **Kombinasi Kode Promo:**
  - `allow_promo = false` (default): tidak bisa digabung dengan kode promo diskon reguler supaya tidak terjadi dobel diskon.
  - **Kode promo saldo refund (`is_balance_mode: true`) tetap bisa dipakai** karena merupakan saldo hak refund pembeli (termasuk checkout Rp 0).
- **Refund Kalkulator Akurat:** Harga riil sesudah diskon flash sale dicatat di `voucher.allocated_price` (baik untuk pembelian varian satuan saat flash sale maupun prorata pada bundle flash sale), sehingga `/refundkalkulator` menghitung berdasarkan harga yang benar-benar dibayar buyer (`Rp 4.000`, bukan `Rp 5.100`).

---

## 2. Skema Database (`apps/api/migrations/tenant/...`)

Menambahkan 2 tabel tenant baru (serta kolom opsional di `voucher`/`bundle_order` untuk melacak konversi):

### A. Tabel `flash_sale`
| Kolom | Tipe | Keterangan |
| :--- | :--- | :--- |
| `id` | `BIGSERIAL PK` | ID campaign |
| `title` | `VARCHAR(150) NOT NULL` | Judul popup/campaign (mis. `Flash Sale Malam`) |
| `description` | `TEXT NULL` | Subjudul singkat di popup (opsional) |
| `start_at` | `TIMESTAMPTZ NOT NULL` | Waktu mulai (default `NOW()`) |
| `end_at` | `TIMESTAMPTZ NOT NULL` | Waktu berakhir (`start_at + duration_hours`) |
| `is_active` | `BOOLEAN NOT NULL DEFAULT true` | Saklar on/off manual |
| `allow_promo` | `BOOLEAN NOT NULL DEFAULT false` | Izinkan gabung kode promo diskon reguler |
| `created_at` | `TIMESTAMPTZ` | Waktu dibuat |
| `updated_at` | `TIMESTAMPTZ` | Waktu diperbarui |

### B. Tabel `flash_sale_item`
| Kolom | Tipe | Keterangan |
| :--- | :--- | :--- |
| `id` | `BIGSERIAL PK` | ID item |
| `flash_sale_id` | `BIGINT FK -> flash_sale.id (CASCADE)` | Induk campaign |
| `item_type` | `VARCHAR(20) NOT NULL` | `'VARIANT'` atau `'BUNDLE'` |
| `product_variant_id` | `BIGINT NULL FK -> product_variant.id (CASCADE)` | Diisi jika `item_type = 'VARIANT'` |
| `product_bundle_id` | `BIGINT NULL FK -> product_bundle.id (CASCADE)` | Diisi jika `item_type = 'BUNDLE'` |
| `discount_type` | `VARCHAR(20) NOT NULL` | `'FIXED_PRICE'`, `'PERCENT'`, atau `'FIXED_AMOUNT'` |
| `discount_value` | `INTEGER NOT NULL` | Nilai input admin (mis. `4000`, `20`, atau `1100`) |
| `flash_price` | `INTEGER NOT NULL` | Harga final terhitung (mis. `4000`) |
| `quota` | `INTEGER NOT NULL DEFAULT 0` | Batas unit terjual di flash sale (`0` = ikuti stok real) |
| `sold_count` | `INTEGER NOT NULL DEFAULT 0` | Counter unit terjual selama campaign |
| `sort_order` | `INTEGER NOT NULL DEFAULT 0` | Urutan tampil pada slider popup |

### C. Pelacakan Penjualan di `voucher` & `bundle_order`
- Tambah `flash_sale_item_id BIGINT NULL` pada tabel `voucher` dan `bundle_order` (plus pastikan `voucher.allocated_price` terisi untuk varian satuan saat flash sale agar refund kalkulator menggunakan harga bayar aktual).
- `sold_count` pada `flash_sale_item` bertambah otomatis saat transaksi `PAID` (baik free checkout Rp 0 maupun DOKU notify/status check `SUCCESS`).

---

## 3. Rencana Implementasi Per Workspace

### 3.1 Backend API (`apps/api`)
1. **Migrasi & Model Sequelize:**
   - `FlashSale`, `FlashSaleItem` + registrasi di `database.const.ts`, `postgres.provider.ts`, `repository.provider.ts`.
   - Relasi ke `ProductVariant` (+ `Product`) dan `ProductBundle` (+ `ProductBundleItem`).
2. **Helper Perhitungan Harga (`flash-sale-pricing.util.ts` + unit test Jest):**
   - `computeFlashSalePrice(basePrice, discountType, discountValue)`:
     - `FIXED_PRICE`: `Math.max(0, Math.min(basePrice, discountValue))`
     - `PERCENT`: `Math.max(0, Math.round(basePrice * (1 - discountValue / 100)))` (bisa dibulatkan ratusan/satuan bersih)
     - `FIXED_AMOUNT`: `Math.max(0, basePrice - discountValue)`
   - Menghitung `savings_amount` & `savings_percent`.
3. **Modul Dashboard (`apps/api/src/modules/flash-sale/`):**
   - `GET /flash-sale`: daftar semua campaign (status live/terjadwal/berakhir, total terjual, daftar item & stok live).
   - `POST /flash-sale`: buat campaign dengan input **durasi dalam jam (`duration_hours`)** atau `end_at`, daftar item varian/bundle + tipe & nilai diskon. Validasi agar tidak ada varian/bundle yang bentrok di dua campaign aktif pada rentang waktu yang sama.
   - `PATCH /flash-sale/:id`, `PATCH /flash-sale/:id/toggle`, `DELETE /flash-sale/:id`.
4. **Public & Checkout Integration (`apps/api/src/modules/public/`):**
   - `GET /public/flash-sale/active`: mengembalikan campaign flash sale aktif saat ini + item yang valid (`stock > 0` dan `quota === 0 || sold_count < quota`), lengkap dengan `normal_price`, `flash_price`, `end_at`, dan daftar isi item jika `BUNDLE`.
   - `GET /public/product` & `GET /public/bundle`: menyisipkan metadata opsional `flash_sale` (harga flash sale, harga coret, `end_at`, `flash_sale_item_id`) jika varian atau bundle tersebut sedang masuk flash sale aktif.
   - `POST /public/payment/create` & `POST /public/bundle/payment/create`:
     - Cek flash sale aktif untuk `product_variant_id` / `bundle_id`; jika berlaku, pakai `flash_price` sebagai `grossAmount`, simpan `flash_sale_item_id`, isi `allocated_price`, dan cek aturan `allow_promo` (promo saldo refund `is_balance_mode` tetap diizinkan).
     - Increment `flash_sale_item.sold_count` secara aman saat payment terkonfirmasi `PAID` (baik Rp 0 maupun DOKU `SUCCESS`).

### 3.2 Dashboard Admin (`apps/dashboard`)
1. **Menu Sidebar Baru:** **`Flash Sale`** (ikon `Zap`, permission `product.view` / `product.edit`).
2. **Halaman Kelola Flash Sale (`/dashboard/flash-sale`):**
   - **Form Buat / Edit Campaign:**
     - Judul campaign (mis. *"Flash Sale Harian"*).
     - **Pengatur Durasi Jam:** Tombol preset cepat (`1 Jam`, `3 Jam`, `6 Jam`, `12 Jam`, `24 Jam`) + input angka **Berapa Jam** (`duration_hours`) yang otomatis menghitung `end_at` dari `start_at` (atau pilih tanggal/jam mulai untuk penjadwalan).
     - **Pemilih Produk & Bundle:** Dropdown/picker untuk memilih **Varian Produk** maupun **Paket Bundle**, menentukan mode diskon (**Harga Jadi `Rp`**, **Diskon `%`**, atau **Potongan `Rp`**), kuota batas unit (`0` = tanpa batas khusus), serta **live preview** harga normal -> harga flash sale & persentase hemat.
     - Urutan item di popup bisa digeser (*drag & drop* atau naik/turun).
     - Switch **Aktif** & **Izinkan Kode Promo Reguler**.
   - **Daftar Campaign:** Status badge (**Sedang Berjalan** + sisa waktu, **Terjadwal**, **Berakhir**, **Nonaktif**), ringkasan jumlah item & total terjual, tombol toggle aktif/nonaktif, edit, dan hapus.

### 3.3 Landing Page (`apps/landingpage`)
1. **Hook (`use-flash-sale.ts`):**
   - Fetch `/public/flash-sale/active` dengan `staleTime: 0` & `refetchOnMount: 'always'` agar perubahan flash sale di dashboard langsung muncul tanpa jeda cache.
2. **Komponen Popup Slider (`flash-sale-popup.tsx`):**
   - Render di `apps/landingpage/src/app/layout.tsx` (hanya muncul setelah `mounted` agar bebas hydration mismatch, dan otomatis disembunyikan di `/success`, `/redeem`, `/l/`).
   - **Header:** Badge `⚡ FLASH SALE` + Countdown timer real-time + Tombol Silang (`X`).
   - **Body Slider:** Tampil kartu produk/bundle saat ini; jika `items.length >= 2`, tampilkan panah geser `<` / `>`, dot indicator, dan dukungan swipe.
   - **CTA:** Klik **`Beli Sekarang`** menutup popup lalu membuka `<CheckoutModal />` (varian) atau `<BundleCheckoutModal />` (bundle) dengan harga promo flash sale yang sudah terpasang.
   - **Re-open Pill:** Jika customer menutup popup lewat `X`, muncul tombol kecil mengambang `⚡ Flash Sale` (dengan sisa waktu) untuk membuka kembali penawaran kapan saja di sesi tersebut.
3. **Badge & Harga Flash Sale di Katalog (`/product` & `/product/[slug]`):**
   - Menampilkan badge `⚡ FLASH SALE`, harga normal dicoret, dan harga flash sale pada varian/bundle yang sedang aktif agar konsisten dengan popup, dan `<CheckoutModal />` / `<BundleCheckoutModal />` menampilkan rincian diskon flash sale tersebut.

---

## 4. Rencana Verifikasi Setelah Implementasi
1. **Unit Test Jest (`@volvecapital/api`):** uji perhitungan harga (`FIXED_PRICE`, `PERCENT`, `FIXED_AMOUNT`), pembulatan, batas kuota, serta alokasi prorata refund pada bundle flash sale.
2. **Uji Alur End-to-End Lokal:**
   - Buat campaign flash sale berisi **1 varian satuan** (mis. Netflix Harian `5100 -> 4000`) + **1 paket bundle** dengan durasi jam tertentu di Dashboard.
   - Buka landing page -> pastikan popup muncul, slider bisa digeser antar item, tombol `X` menutup popup & tidak muncul lagi setelah pindah halaman (kecuali klik mini-badge), countdown berjalan.
   - Klik **Beli Sekarang** -> pastikan nominal checkout & invoice DOKU (atau free checkout saldo refund) memakai harga `4000`, `sold_count` bertambah setelah `PAID`, dan `/refundkalkulator` memakai harga beli aktual `4000`.
3. **Typecheck & Build:** verifikasi `@volvecapital/api`, `@volvecapital/dashboard`, dan `landingpage` lulus `tsc --noEmit` dan production build.
