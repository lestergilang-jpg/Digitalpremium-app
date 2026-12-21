# Rencana Fitur Apresiasi Saldo Wallet untuk Ulasan Pembeli (`Review-to-Earn`)

Dokumen ini berisi evaluasi ide, skema bonus, proteksi anti-penyalahgunaan (*anti-abuse*), ide pengembangan tambahan untuk mendongkrak repeat order, serta rencana implementasi teknis di codebase (`apps/api`, `apps/landingpage`, dan opsional `apps/dashboard`).

---

## 1. Evaluasi Ide & Dampak Bisnis

Konsep memberikan reward **saldo wallet** (*closed-loop store credit*) kepada pembeli yang menulis ulasan terverifikasi adalah strategi yang **sangat efektif** untuk toko produk digital:

1. **Zero Cash Outflow (Uang Tidak Keluar dari Toko)**
   - Saldo reward tidak bisa ditarik menjadi uang tunai; saldo hanya bisa dibelanjakan kembali di storefront kamu.
   - Karena `CartDrawer` sudah mendukung **Split Payment (Saldo + QRIS DOKU)**, bonus kecil seperti Rp 100 – Rp 1.000 akan langsung terasa sebagai *"potongan instan"* pada checkout berikutnya dan mendorong buyer melakukan Top Up atau QRIS baru.
2. **Efek Psikologis (*Endowment Effect*)**
   - Pembeli yang di akunnya tertera saldo **Rp 500** atau **Rp 1.400** cenderung merasa *"sayang kalau tidak dipakai"* sehingga peluang repeat order naik signifikan dibanding akun bersaldo Rp 0.
3. **Biaya Akuisisi Social Proof Sangat Murah (~1%–2%)**
   - Dengan skema tier Rp 100 – Rp 1.000, rata-rata biaya reward hanya sekitar **1% – 2%** dari harga jual, jauh lebih murah daripada diskon kode promo umum (5%–10%), sekaligus menghasilkan aset permanen berupa ratusan/ribuan **Ulasan Terverifikasi** yang menaikkan tingkat konversi pengunjung baru.

---

## 2. Normalisasi Skema Tier Reward (Batas Tegas Anti-Overlap)

Agar tidak terjadi kerancuan di angka batas (`10.000`, `15.000`, `20.000`, `35.000`, `50.000`), aturan harga bayar bersih (`paidAmount`) dirapikan sebagai berikut:

| Harga Bayar Bersih (`paidAmount`) | Reward Saldo Wallet | Rasio Efektif |
| :--- | :---: | :---: |
| `Rp 0` *(Gratis / 100% Promo)* | **Rp 0** | Tidak dapat reward |
| `Rp 1` – `Rp 9.999` (`< Rp 10rb`) | **Rp 100** | ~1,0% – 2,0% |
| `Rp 10.000` – `Rp 14.999` | **Rp 200** | ~1,3% – 2,0% |
| `Rp 15.000` – `Rp 19.999` | **Rp 300** | ~1,5% – 2,0% |
| `Rp 20.000` – `Rp 34.999` | **Rp 400** | ~1,1% – 2,0% |
| `Rp 35.000` – `Rp 49.999` | **Rp 500** | ~1,0% – 1,4% |
| `>= Rp 50.000` *(Rp 50rb ke atas)* | **Rp 1.000** | <= 2,0% |

> **Cara Menghitung `paidAmount` di Backend (Penting!)**:
> Jangan pakai harga katalog `product_variant.price` mentah, melainkan **harga yang benar-benar dibayar**:
> `COALESCE(v.allocated_price, GREATEST(0, pv.price - COALESCE(v.discount_amount, 0)))`
> Dengan begitu, jika pembeli memakai kode promo diskon Rp 5.000, tier reward otomatis mengikuti nilai bayar bersihnya—dan pesanan Rp 0 tidak bisa diubah menjadi saldo wallet.

---

## 3. Aturan Proteksi Anti-Abuse (Wajib Ada Sebelum Rilis)

Tanpa proteksi ini, fitur reward bisa dimanfaatkan untuk spam atau kebocoran saldo:

1. **Sekali Seumur Hidup per `voucher_id` (`Idempotency Key`)**
   - Kita sudah mendukung fitur **Edit / Tulis Ulang Ulasan**. Reward **hanya** dicairkan saat ulasan pertama kali memenuhi syarat (`idempotencyKey = "review-reward:" + voucher.id` dan kolom `product_review.reward_granted_at IS NULL`). Mengedit ulasan tidak akan pernah memberi bonus kedua kalinya.
2. **Wajib Tulis Komentar Berkualitas (Minimal 15 Karakter) & Tidak Kosong**
   - Jika user hanya memberi bintang atau mengetik `"oke"` / `"."`, ulasan tetap tersimpan, **tetapi saldo bonus tidak cair** sampai komentar diisi minimal **15 karakter huruf/angka** (boleh dilengkapi di edit ulasan pertama kali selama `reward_granted_at` masih `NULL`!).
   - Ini menjamin halaman produk penuh ulasan yang benar-benar meyakinkan calon pembeli lain.
3. **Wajib Voucher Sudah Diredeem (`status = 'USED'`)**
   - Bonus baru cair jika voucher sudah berstatus `USED` (pembeli benar-benar sudah membuka/menggunakan produknya, bukan asal mengulas sebelum klaim).
4. **Tanggal Cut-off Transaksi Baru (`created_at >= tanggal_aktif_fitur`)**
   - **Sangat disarankan**: hanya transaksi yang dibuat **setelah** fitur reward diaktifkan (atau maksimal H-7) yang berhak mendapat reward. Tujuannya agar puluhan ribu transaksi lama dari mode guest yang baru tersinkronisasi tidak mendadak mengklaim bonus secara massal (*retroactive drain*).
5. **Batas Harian per Akun (*Daily Cap*)**
   - Batasi misalnya maksimal **5x reward ulasan per hari per akun** (atau batas nominal Rp 5.000/hari), untuk mencegah spam jika ada pembeli/reseller melakukan puluhan transaksi kecil sekaligus.
6. **Penarikan Balik / Clawback Saat Admin Sembunyikan Ulasan Spam**
   - Jika admin menyembunyikan (`is_hidden = true`) ulasan spam/mengada-ada lewat moderasi, admin bisa diberi opsi mencabut bonus *(atau minimal menandai review spam agar tidak jadi contoh buruk)*.

---

## 4. Ide Tambahan yang Lebih Kuat untuk Mendongkrak Sales

Selain reward per ulasan di atas, berikut beberapa ide pelengkap yang memanfaatkan infrastruktur yang sudah ada di repo ini:

### Ide A — Badge Insentif Langsung di Tombol & Kartu Produk *(Paling Efektif)*
- **Di Kartu Produk & Detail Produk (`/product/[slug]`)**: tampilkan badge halus seperti **`Beli & Ulas → Cashback Saldo s/d Rp 1.000`** agar calon pembeli tahu ada bonus tambahan sejak sebelum checkout.
- **Di Tab `Pesanan & Ulasan` (`/account`)**: tombol **Tulis Ulasan** langsung menampilkan nominal spesifik yang akan didapat, misalnya **`Tulis Ulasan (+Rp 500)`**! Angka pasti jauh lebih memicu klik dibanding tulisan generik.

### Ide B — Event "Double Reward" Saat Promo / Gajian (`tenant_setting`)
- Simpan konfigurasi tier & pengali (`multiplier`, misal `1x` normal atau `2x` pas event tanggal kembar 12.12 / gajian) di `tenant_setting` dengan key `STOREFRONT_REVIEW_REWARD_CONFIG`.
- Kamu bisa menyalakan/mematikan atau menaikkan bonus kapan saja dari dashboard tanpa perlu edit kode atau deploy ulang.

### Ide C — Bonus Tambahan untuk Pembeli Pertama (*First Review Booster*)
- Ulasan pertama sepanjang sejarah akun Google tersebut mendapat ekstra bonus (misalnya **+Rp 500 ekstra** sekali seumur hidup akun) supaya pembeli baru langsung merasakan sensasi punya saldo di web kamu, sehingga langsung ketagihan pakai **Split Payment** di order kedua.

### Ide D — Pengingat Halus di Halaman `/redeem` & `/success`
- Setelah pembeli sukses me-redeem voucher di `/redeem`, tampilkan banner kecil:
  *"Produk sudah aktif? Bagikan pengalamanmu di Akun Saya dan dapatkan bonus saldo **+Rp 300**!"* (dengan link langsung ke `/account?tab=orders`).

---

## 5. Rencana Implementasi Teknis

### A. Database & Schema (`apps/api/src/modules/storefront/storefront-schema.sql.ts`)
Tambahkan 2 kolom pada tabel `product_review`:
```sql
ALTER TABLE "${schema}"."product_review"
  ADD COLUMN IF NOT EXISTS "reward_amount" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "reward_granted_at" TIMESTAMP WITH TIME ZONE NULL;
```
*(Sertakan juga file migrasi Umzug baru di `apps/api/migrations/tenant/` untuk konsistensi production.)*

### B. Helper Penghitung Tier & Konfigurasi (`storefront.service.ts`)
1. Buat fungsi murni `calculateReviewRewardAmount(paidAmount: number, config?): number`:
   - Default config (dapat di-override oleh `tenant_setting` key `STOREFRONT_REVIEW_REWARD_CONFIG`):
     - `enabled: true`
     - `min_comment_length: 15`
     - `require_used_status: true`
     - `daily_reward_limit: 5`
     - `eligible_after_iso`: timestamp aktif fitur (opsional, agar pesanan lama sebelum fitur rilis tidak bisa di-farm)
     - `tiers`:
       - `< 10000` -> `100`
       - `10000 .. 14999` -> `200`
       - `15000 .. 19999` -> `300`
       - `20000 .. 34999` -> `400`
       - `35000 .. 49999` -> `500`
       - `>= 50000` -> `1000`
2. Tambahkan tipe transaksi `'REVIEW_REWARD'` pada `creditWalletInTx()`.

### C. Proses Pencairan Atomik di `createReview()` (`storefront.service.ts`)
Di dalam transaksi `createReview()` yang sama:
1. Hitung `paidAmount` voucher dari `COALESCE(v.allocated_price, GREATEST(0, pv.price - COALESCE(v.discount_amount, 0)))`.
2. Cek seluruh syarat kelayakan reward:
   - Belum pernah dapat reward (`reward_granted_at IS NULL`)
   - Status voucher `USED` (`v.status === 'USED'`)
   - Tanggal transaksi memenuhi cut-off (`v.created_at >= eligible_after_iso`, bila diaktifkan)
   - Komentar bersih minimal `15` karakter huruf/angka
   - Belum melewati batas harian (`COUNT(*) FROM product_review WHERE customer_account_id = :id AND reward_granted_at >= DATE_TRUNC('day', NOW()) < daily_reward_limit`)
3. Jika lolos semua & `rewardAmount > 0`:
   - Panggil `await this.creditWalletInTx(tx, { customerId, amount: rewardAmount, type: 'REVIEW_REWARD', referenceType: 'PRODUCT_REVIEW', referenceId: v.id, idempotencyKey: 'review-reward:' + v.id, description: 'Bonus Ulasan Produk (' + v.id + ')' })`.
   - Simpan `reward_amount = rewardAmount` dan `reward_granted_at = NOW()` pada `product_review`.
4. Return `reward_granted: rewardAmount` ke frontend agar UI langsung memunculkan perayaan/toast: *"Terima kasih! Ulasan terbit & bonus saldo +Rp 500 telah masuk ke dompet Anda."*

### D. Integrasi API & Frontend (`apps/landingpage`)
1. **`getCustomerPurchases()` (`storefront.service.ts`)**:
   - Sertakan field:
     - `estimated_review_reward`: nominal potensi bonus (misal `300`)
     - `review_reward_eligible`: boolean apakah pembelian ini memenuhi syarat klaim bonus (`paid`, `used`, belum dapat reward, masuk tanggal cut-off)
     - `review.reward_amount`: nominal bonus yang sudah diterima jika sudah cair
2. **Tab `Pesanan & Ulasan` & Modal Ulasan (`apps/landingpage/src/app/account/page.tsx`)**:
   - Tombol tampil menjadi **`Tulis Ulasan (+Rp 300)`** saat berhak mendapat bonus.
   - Di dalam Modal Ulasan, tampilkan banner informasi:
     - Jika memenuhi syarat: *"Tulis komentar min. 15 karakter untuk otomatis mendapatkan **+Rp 300 Saldo Dompet**!"* (dengan indikator live progress karakter `8/15 karakter`).
     - Jika belum di-redeem (`status === 'UNUSED'`): *"Redeem voucher terlebih dahulu agar berhak mengklaim bonus ulasan."*
   - Setelah submit berhasil dan `reward_granted > 0`, panggil `refreshProfile()` agar saldo dompet di Header & Navbar langsung bertambah saat itu juga!
3. **Halaman `/redeem` (`apps/landingpage/src/app/redeem/page.tsx`)**:
   - Setelah voucher sukses diredeem, tampilkan ajakan singkat untuk memberi ulasan & klaim bonus saldo di `/account?tab=orders` (jika fitur login member aktif).

---

## 6. Checklist Implementasi (`Review-to-Earn`)

- [x] Tambah kolom `reward_amount` & `reward_granted_at` di `storefront-schema.sql.ts` + migrasi Umzug (`20261221170000_add_review_reward_columns.ts`)
- [x] Tambah tipe `'REVIEW_REWARD'` di `creditWalletInTx()` dan helper kalkulasi tier `calculateReviewRewardAmount()` (`review-reward.util.ts`)
- [x] Implementasikan pencairan reward atomik + anti-abuse (min. 15 karakter, `USED` status, cut-off date, daily cap, idempotency, + bonus ulasan pertama) di `createReview()`
- [x] Kembalikan `estimated_review_reward`, `review_reward_eligible`, & `GET /public/customer/review-reward-config` di `StorefrontController`/`StorefrontService`
- [x] Update UI tombol **`Tulis Ulasan (+Rp ...)`**, counter karakter di modal ulasan, dan auto-refresh saldo di `account/page.tsx` + badge cashback di `product-grid.tsx` & `product/[slug]/page.tsx`
- [x] Tambah banner ajakan ulasan berhadiah saldo setelah redeem di `redeem/page.tsx`
- [x] Pengaturan `STOREFRONT_REVIEW_REWARD_CONFIG` di Dashboard Admin (`apps/dashboard/src/routes/dashboard/setting/index.tsx`) agar nominal tier & event *Double Reward* bisa diatur tanpa ubah kode

---

## 7. Upgrade V2: Pemisahan **Saldo Dompet** vs **Poin** + Pilihan Durasi **1x / 2x / 3x**

### A. Mengapa Ide Ini Jauh Lebih Bagus?
1. **Akuntansi & Legalitas Lebih Bersih (Saldo Top Up ≠ Poin Promosi)**:
   - **Saldo Dompet (`wallet_balance`)**: murni uang asli hasil Top Up (atau refund Split Payment) yang berlaku selamanya.
   - **Poin (`points_balance`)**: murni bonus loyalitas dari ulasan (`1 Poin = Rp 1` potongan harga saat checkout). Tidak tercampur dengan uang tunai top-up di mutasi maupun pembukuan.
2. **Psikologi Urgensi (*Time-Boxed FOMO*)**:
   - Pembeli bebas memilih saat mengirim ulasan:
     - **Opsi 1 — 1x Poin (Lifetime)**: nilai normal (`100` – `1.000` Poin), tidak pernah hangus. Cocok untuk pembeli santai.
     - **Opsi 2 — 2x Poin (Berlaku 7 Hari)**: nilai **2 kali lipat** (`200` – `2.000` Poin), otomatis hangus dalam **7 hari**.
     - **Opsi 3 — 3x Poin (Berlaku 3 Hari)**: nilai **3 kali lipat** (`300` – `3.000` Poin), otomatis hangus dalam **3 hari** *(sangat efektif memicu pembeli balik belanja paket mingguan/bulanan berikutnya dalam < 72 jam!)*.
   - **Unit Economics Aman**: Toko hanya memberi potongan 3x lipat kepada pelanggan yang **benar-benar melakukan repeat order dalam 3 hari**. Jika tidak dipakai dalam 3 hari, poin hangus otomatis dan biaya promosi = **Rp 0**.

---

### B. Tabel Skema Poin V2 (Berdasarkan Harga Bayar Bersih)

| Harga Bayar Bersih | 1x (Lifetime) | 2x (Berlaku 7 Hari) | 3x (Berlaku 3 Hari) |
| :--- | :---: | :---: | :---: |
| `Rp 0` *(Gratis 100% Promo)* | `0 Poin` | `0 Poin` | `0 Poin` |
| `Rp 1` – `Rp 9.999` | `100 Poin` | `200 Poin` | `300 Poin` |
| `Rp 10.000` – `Rp 14.999` | `200 Poin` | `400 Poin` | `600 Poin` |
| `Rp 15.000` – `Rp 19.999` | `300 Poin` | `600 Poin` | `900 Poin` |
| `Rp 20.000` – `Rp 34.999` | `400 Poin` | `800 Poin` | `1.200 Poin` |
| `Rp 35.000` – `Rp 49.999` | `500 Poin` | `1.000 Poin` | `1.500 Poin` |
| `>= Rp 50.000` | `1.000 Poin` | `2.000 Poin` | `3.000 Poin` |

*(Catatan: Ekstra ulasan pertama `+500` bisa diset menjadi `+500 Poin Lifetime` terpisah agar tidak ikut hangus, atau ikut opsi durasi sesuai pengaturan di Dashboard.)*

---

### C. Arsitektur Database: Kenapa Harus `point_lot` (Bukan 1 Angka Saja)?
Karena tiap poin milik 1 user bisa punya tanggal kadaluarsa berbeda-beda (sebagian hangus 3 hari, sebagian 7 hari, sebagian Lifetime), sistem harus menyimpan **lot/batch poin** agar pemotongan adil dan akurat:

1. **Tabel `point_lot`**:
   - `id` (UUID PK)
   - `customer_account_id` (UUID FK)
   - `source_type` (`REVIEW_REWARD`, `FIRST_REVIEW_BONUS`, `ADMIN_ADJUSTMENT`)
   - `source_reference_id` (misal `voucher_id`, dengan unique index per `(source_type, source_reference_id)` untuk idempotency!)
   - `multiplier_choice` (`1` | `2` | `3`)
   - `amount_initial` (BIGINT > 0)
   - `amount_remaining` (BIGINT >= 0)
   - `status` (`ACTIVE`, `DEPLETED`, `EXPIRED`)
   - `expires_at` (`TIMESTAMPTZ NULL` — `NULL` untuk Lifetime, `NOW() + 7 days`, `NOW() + 3 days`)
   - `created_at`, `updated_at`
2. **Tabel `point_ledger`** *(mutasi poin terpisah dari `wallet_ledger`)*:
   - `id`, `customer_account_id`, `point_lot_id`, `type` (`EARN`, `REDEEM`, `HOLD`, `REVERSAL`, `EXPIRE`), `direction` (`CREDIT` | `DEBIT`), `amount`, `balance_before`, `balance_after`, `reference_id`, `idempotency_key` (UNIQUE), `description`, `created_at`.
3. **Tabel `storefront_order` & `voucher` + `product_review`**:
   - `product_review`: tambah kolom `reward_duration_choice` (`'LIFETIME' | '7D' | '3D'`) dan `reward_expires_at` (`TIMESTAMPTZ NULL`).
   - `storefront_order` & `voucher`: tambah kolom `points_used` (`BIGINT DEFAULT 0`) dan `points_hold_snapshot` (`JSONB` berisi daftar `{ lot_id, amount }` agar kalau Split Payment dibatalkan/expired, poin kembali persis ke lot asalnya masing-masing!).

---

### D. Aturan Penggunaan Poin (`FEFO` & Perlindungan Margin)

1. **Pemotongan Otomatis Urut Kadaluarsa Tercepat (*FEFO — First-Expired First-Out*)**:
   - Saat user mencentang **"Gunakan Poin"** di checkout:
     `SELECT * FROM point_lot WHERE customer_account_id = :id AND status = 'ACTIVE' AND amount_remaining > 0 AND (expires_at IS NULL OR expires_at > NOW()) ORDER BY expires_at ASC NULLS LAST, created_at ASC FOR UPDATE`
   - Poin **3 Hari** otomatis terpakai duluan → lalu **7 Hari** → terakhir **Lifetime**.
2. **Kombinasi Pembayaran 3 Lapis (*Triple Stack*)**:
   - `Total Tagihan` → dikurangi **Poin (`points_used`)** → dikurangi **Saldo Dompet (`wallet_amount_used`)** → sisanya dibayar via **QRIS DOKU**.
   - Pembeli tetap bisa memakai 100% Saldo Top Up, Poin saja, atau gabungan keduanya!
3. **Kontrol Batas Pemakaian Poin *(Saran Tambahan untuk Jaga Margin)***:
   - Tambahkan setting di Dashboard: **`max_points_discount_percent`** (misalnya default `100%` atau bisa dibatasi misal maksimal `50%` dari total belanja jika ingin selalu ada uang masuk minimal 50%), serta **`min_order_for_points`** (misal minimal belanja Rp 0 / Rp 5.000).
4. **Banner Pengingat Poin Segera Hangus *(Urgency Trigger)***:
   - Tampilkan alert oranye/merah halus di Navbar Dropdown, Kartu Member `/account`, dan `CartDrawer` jika ada lot poin yang akan hangus `< 48 jam`:
     *"⚠ **600 Poin** akan hangus dalam 2 hari lagi — pakai sekarang di checkout!"*
5. **Cron Kedaluwarsa Poin Otomatis (`@Cron(EVERY_5_MINUTES)`)**:
   - Poin yang melewati `expires_at` otomatis diubah ke `status = 'EXPIRED'`, `amount_remaining = 0`, dan dicatat di `point_ledger` sebagai `EXPIRE` agar riwayat jelas & transparan.
   - Jika `storefront_order` Split Payment (yang memakai `points_used`) dibatalkan atau kadaluarsa, poin dikembalikan ke lot aslinya (selama `expires_at` lot belum lewat).
6. **Aturan Migrasi dari V1 (`wallet_balance` Rp 600 saat ini)**:
   - Ubah `createReview()` supaya **tidak lagi mengisi `wallet_balance`** (`wallet_ledger`), melainkan mengisi **`point_lot` + `point_ledger`**.
   - Saldo Top Up existing di `wallet_balance` tetap utuh 100% sebagai **Saldo Dompet**.

---

### E. Ide Pengembangan Lanjutan untuk Ekosistem Poin
1. **Checkout Toggle "Pakai Poin Saya" di Satuan & Keranjang**:
   - Di `CheckoutModal` dan `CartDrawer`, tampilkan ringkasan terpisah:
     - `[x] Gunakan 1.200 Poin (-Rp 1.200)` *(otomatis memotong poin 3 hari duluan)*
     - Pilihan bayar sisa tagihan: **Saldo Dompet** / **Split (Saldo + QRIS)** / **QRIS DOKU**.
2. **Poin untuk Misi Lain (Tanpa Mengubah Struktur)**:
   - Karena sudah berbasis `point_lot` (`source_type`), nanti mudah sekali menambah cara dapat poin selain ulasan:
     - **Misi Repeat Order**: Beli 3x dalam sebulan → bonus `+500 Poin (7 Hari)`.
     - **Bonus Top Up**: Top Up >= Rp 100.000 → dapat `+500 Poin (7 Hari)` *(membuat orang mau top-up besar!)*.
3. **Kunci Pilihan Durasi Saat Submit Ulasan**:
   - Pilihan `1x Lifetime`, `2x (7 Hari)`, atau `3x (3 Hari)` hanya dipilih sekali saat klaim poin ulasan; saat edit ulasan nanti, pilihan tidak bisa diubah ulang.

---

### F. Checklist Implementasi V2 (Saldo Top Up vs Poin)

- [x] Buat tabel `point_lot`, `point_ledger`, dan kolom `points_used` / `points_hold_snapshot` di `storefront_order` + `voucher` serta `reward_duration_choice` / `reward_expires_at` di `product_review` (`storefront-schema.sql.ts` + migrasi `20261221180000_create_storefront_points_tables.ts`)
- [x] Pisahkan summary **Saldo Dompet** vs **Total Poin Aktif** (+ rincian lot yang akan segera hangus) di `GET /public/customer/me` dan `GET /public/customer/points`
- [x] Update `createReview()` & DTO (`reward_option: 'LIFETIME' | '7D' | '3D'`) agar mengisi `point_lot` (bukan `wallet_balance`) dengan masa aktif `NULL` / `+7 hari` / `+3 hari` (+ lot terpisah Lifetime untuk `+500` ekstra ulasan pertama)
- [x] Implementasikan `debitPointsFefoInTx()` & `refundPointsHoldInTx()` (urutan FEFO + rollback saat Split Payment / single order batal/gagal/expired)
- [x] Integrasikan pemakaian Poin (`use_points: boolean`) ke `checkoutCart()` (`CartDrawer`) dan `createPayment()` (`CheckoutModal`)
- [x] Tambahkan Cron kadaluarsa `point_lot` + entri `EXPIRE` di `point_ledger`
- [x] Update UI:
  - [x] Modal Ulasan: 3 kartu pilihan visual (**1x Lifetime**, **2x · 7 Hari**, **3x · 3 Hari** dengan badge *"3x • Terbaik"*)
  - [x] Header `/account` & Navbar: tampilkan **Saldo Dompet (`Rp`)** dan **Poin (`... Poin`)** terpisah + badge peringatan poin hampir hangus
  - [x] Tab **Poin Belanja** di `/account` (menampilkan sisa hari tiap lot 3D/7D/Lifetime & riwayat mutasi poin)
  - [x] Dashboard Admin Settings: tambah pengaturan batas diskon poin maksimal (`max_points_discount_percent`, default `100%`) & min. belanja pakai poin (`min_order_for_points`)

