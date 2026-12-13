# Blueprint Implementasi: Kalkulator Refund (`/{tenant}/refundkalkulator`)

Dokumen ini berisi spesifikasi teknis dan rencana implementasi halaman **Kalkulator Refund** pada aplikasi `apps/landingpage` beserta dukungan endpoint publik di `apps/api`.

- **Target URL Publik:** `https://{tenant}.digitalpremium.id/refundkalkulator` *(otomatis mendukung custom domain tenant & parameter `?code=KODE_VOUCHER`)*
- **URL Development Lokal:** `http://localhost:3001/refundkalkulator?tenant={tenant}`
- **Workspace Terdampak:** `apps/api`, `apps/landingpage` *(dan opsional `packages/shared-types` untuk kontrak response)*

---

## 1. Aturan Bisnis & Rumus Perhitungan

### 1.1 Rumus Utama

```text
Total Refund = Harga Beli × Sisa Durasi ÷ Total Durasi Premium × Service Fee
```

Atau secara matematis:

$$\text{Total Refund} = \left\lfloor \text{Harga Beli} \times \frac{\text{Sisa Durasi}}{\text{Total Durasi Premium}} \times \text{Service Fee} \right\rfloor$$

### 1.2 Ketentuan Service Fee
- Nilai **Service Fee (pengali)** ditetapkan **fix `0.5`** untuk setiap varian produk (buyer menerima 50% dari nilai prorata sisa masa aktif).

> **Keputusan Final:**
> - Service fee: **fix `0.5`** untuk semua varian.
> - Pembulatan sisa durasi: **dibulatkan ke atas (`Math.ceil`)**, dibatasi maksimal `total_duration_days`.
> - Status voucher yang dihitung: **hanya voucher `USED`** (yang sudah diredeem dan masa aktifnya belum habis).
> - Navigasi: tautan di **Footer** + akses langsung `/{tenant}/refundkalkulator`.

### 1.3 Contoh Simulasi Perhitungan
| Komponen | Contoh 1 (Varian 30 Hari) | Contoh 2 (Varian 7 Hari / 1 Minggu) |
|---|---|---|
| Harga Beli | Rp 17.000 | Rp 17.000 |
| Total Durasi Premium | 30 hari | 7 hari |
| Sisa Durasi | 20 hari | 4 hari |
| Service Fee (Fix) | `0.5` | `0.5` |
| Rumus | `17.000 × 20 ÷ 30 × 0.5` | `17.000 × 4 ÷ 7 × 0.5` |
| **Total Refund** | **Rp 5.666** | **Rp 4.857** |

---

## 2. Sumber Data Otomatis dari Database (`apps/api`)

Saat buyer memasukkan **kode voucher** (`voucher.id`), seluruh komponen rumus diambil otomatis dari database tenant (multi-schema PostgreSQL) tanpa buyer perlu mengisi harga atau durasi secara manual:

| Variabel Rumus | Sumber Tabel & Kolom | Aturan Pengambilan & Fallback |
|---|---|---|
| **Harga Beli** (`purchase_price`) | `transaction.total_price` *(via `voucher.transaction_id`)* | 1. Prioritas utama: `Number(voucher.transaction.total_price)` jika transaksi ada dan `> 0` (sudah mencerminkan harga aktual setelah diskon promo / harga manual / Shopee).<br>2. Fallback: `Math.max(0, Number(variant.price) - Number(voucher.discount_amount \|\| 0))`. |
| **Total Durasi Premium** (`total_duration_days`) | `product_variant.duration` | Di database, kolom `product_variant.duration` bertipe `BIGINT` dalam satuan **milidetik** (mengacu pada `PublicService.redeemVoucher`: `Date.now() + Number(variant.duration)`).<br>Konversi ke hari: `Math.max(1, Math.round(Number(variant.duration) / 86_400_000))`. |
| **Tanggal Berakhir** (`expired_at`) | `account_user.expired_at` *(via `voucher.transaction_item.user`)* | 1. Prioritas utama: `account_user.expired_at` (paling akurat jika admin pernah memindahkan/memperpanjang akun user).<br>2. Fallback: `voucher.expired_at` (diisi saat redeem). |
| **Sisa Durasi** (`remaining_duration_days`) | Dihitung dari `expired_at - NOW()` | `diffMs = new Date(expiredAt).getTime() - Date.now()`.<br>- Jika `diffMs <= 0` → `0` hari.<br>- Jika `diffMs > 0` → `Math.min(totalDurationDays, Math.ceil(diffMs / 86_400_000))` *(dibulatkan ke atas)*. |
| **Service Fee** (`service_fee`) | Konstanta fix `0.5` | Fix `0.5` pada setiap varian produk. |

### 2.1 Penanganan Status Voucher (Edge Cases)
| Kondisi Voucher | `eligible` | Sisa Durasi | Total Refund | Pesan ke Buyer |
|---|---|---|---|---|
| `status === 'USED'` & `payment_status === 'PAID'` & `diffMs > 0` | `true` | `Math.min(total, Math.ceil(diffMs / 1 hari))` | Hasil rumus | *Memenuhi syarat estimasi refund.* |
| `status === 'USED'` & `diffMs <= 0` | `false` | `0` hari | `0` | *Masa aktif layanan premium sudah habis.* |
| `status === 'UNUSED'` | `false` | `0` hari | `0` | *Voucher belum diredeem. Kalkulator refund hanya berlaku untuk voucher yang sudah digunakan (USED).* |
| `status === 'PENDING'` / `payment_status !== 'PAID'` | `false` | `0` | `0` | *Pembayaran voucher belum selesai.* |
| `status === 'EXPIRED'` | `false` | `0` | `0` | *Voucher sudah kedaluwarsa.* |
| Kode voucher tidak ditemukan | HTTP `404` | — | — | *Kode voucher tidak ditemukan.* |

---

## 3. Desain Backend (`apps/api`)

### 3.1 Alasan Membuat Endpoint Baru (Bukan Memakai `GET /public/voucher/:code`)
Endpoint lama `GET /public/voucher/:code` mengembalikan data sensitif akun (`email`, `password`, `profile_name`, `access_token`). Untuk kalkulator refund, kita **wajib membuat endpoint terpisah** yang hanya mengembalikan data non-sensitif agar kredensial akun dan data pribadi buyer (`buyer_email`, `buyer_whatsapp`) tidak bocor.

Selain itu, seluruh perhitungan dilakukan di **backend** sebagai *single source of truth* agar angka tidak dapat dimanipulasi dari sisi browser.

### 3.2 Spesifikasi Endpoint
- **Method & Path:** `GET /public/refund-calculator/:code`
- **Decorator:** `@PublicRoute()` (di dalam `PublicController`, file `apps/api/src/modules/public/public.controller.ts`)
- **Resolusi Tenant:** Menggunakan helper `this.getTenantId(host, xTenantId, xForwardedHost)` yang sudah ada di `PublicController`.
- **Normalisasi Input:** `code.trim().toUpperCase()` (atau query case-insensitive via `Op.iLike` jika diperlukan).

### 3.3 Contoh Response JSON (`200 OK`)

```json
{
  "voucher_code": "VC-M12ABC34",
  "status": "USED",
  "payment_status": "PAID",
  "eligible": true,
  "ineligible_reason": null,
  "product_name": "CapCut Pro",
  "variant_name": "1 Bulan Private",
  "purchase_price": 17000,
  "original_price": 17000,
  "discount_amount": 0,
  "total_duration_days": 30,
  "used_duration_days": 10,
  "remaining_duration_days": 20,
  "started_at": "2026-12-03T07:00:00.000Z",
  "expired_at": "2027-01-02T07:00:00.000Z",
  "service_fee": 0.5,
  "raw_refund": 5666.666666666667,
  "total_refund": 5666,
  "formula_breakdown": {
    "purchase_price": 17000,
    "remaining_duration_days": 20,
    "total_duration_days": 30,
    "service_fee": 0.5,
    "expression": "17.000 × 20 ÷ 30 × 0.5"
  },
  "calculated_at": "2026-12-13T07:00:00.000Z"
}
```

### 3.4 File yang Dimodifikasi di `apps/api`
1. **`apps/api/src/modules/public/public.controller.ts`**
   - Tambahkan route `@Get('refund-calculator/:code')` yang memanggil `this.publicService.calculateRefundByVoucher(tenantId, code)`.
2. **`apps/api/src/modules/public/public.service.ts`**
   - Tambahkan method `calculateRefundByVoucher(tenantId: string, code: string)`:
     - Query `Voucher` dengan relasi:
       - `ProductVariant` (`include: [Product]`)
       - `Transaction` (untuk `total_price`)
       - `TransactionItem` (`include: [AccountUser]` untuk `expired_at` & `created_at`)
     - Ambil `service_fee` (default `0.5`, cek `tenant_setting` key `REFUND_SERVICE_FEE`).
     - Hitung `purchasePrice`, `totalDurationDays`, `remainingDurationDays`, `usedDurationDays`, `rawRefund`, `totalRefund`, serta `eligible` & `ineligible_reason`.
     - Pastikan **tidak** mengembalikan `account.email`, `account.account_password`, `access_token`, `buyer_email`, maupun `buyer_whatsapp`.

### 3.5 Psedocode Service (`calculateRefundByVoucher`)

```ts
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_SERVICE_FEE = 0.5;

// 1. Cari voucher di schema tenantId
const normalizedCode = code.trim();
const voucher = await this.voucherRepository.findOne({
  where: { id: { [Op.iLike]: normalizedCode } },
  include: [
    {
      model: ProductVariant,
      as: 'product_variant',
      include: [{ model: Product, as: 'product' }],
    },
    { model: Transaction, as: 'transaction' },
    {
      model: TransactionItem,
      as: 'transaction_item',
      include: [{ model: AccountUser, as: 'user' }],
    },
  ],
  transaction,
});

if (!voucher) {
  throw new NotFoundException('Kode voucher tidak ditemukan');
}

// 2. Ambil service fee (default fix 0.5)
const feeSetting = await this.tenantSettingRepository.findOne({
  where: { key: 'REFUND_SERVICE_FEE' },
  transaction,
});
const parsedFee = feeSetting ? Number(feeSetting.value) : Number.NaN;
const serviceFee = !Number.isNaN(parsedFee) && parsedFee > 0 && parsedFee <= 1
  ? parsedFee
  : DEFAULT_SERVICE_FEE;

// 3. Tentukan harga beli & total durasi (hari)
const variant = voucher.product_variant;
const originalPrice = Number(variant?.price ?? 0);
const discountAmount = Number(voucher.discount_amount ?? 0);
const txnPrice = Number(voucher.transaction?.total_price ?? 0);
const purchasePrice = txnPrice > 0
  ? txnPrice
  : Math.max(0, originalPrice - discountAmount);

const totalDurationMs = Number(variant?.duration ?? 0);
const totalDurationDays = Math.max(1, Math.round(totalDurationMs / MS_PER_DAY));

// 4. Tentukan sisa durasi & kelayakan berdasarkan status voucher
const now = Date.now();
const accountUser = (voucher.transaction_item as any)?.user;
const startedAt = accountUser?.created_at ?? voucher.used_at ?? null;
const expiredAt = accountUser?.expired_at ?? (voucher.status === 'USED' ? voucher.expired_at : null);

let remainingDurationDays = 0;
let eligible = false;
let ineligibleReason: string | null = null;

if (voucher.payment_status !== 'PAID' || voucher.status === 'PENDING') {
  ineligibleReason = 'Voucher belum dibayar.';
} else if (voucher.status === 'EXPIRED') {
  ineligibleReason = 'Voucher sudah kadaluarsa sebelum diredeem.';
} else if (voucher.status === 'UNUSED') {
  remainingDurationDays = totalDurationDays;
  eligible = true;
} else if (voucher.status === 'USED') {
  if (!expiredAt) {
    ineligibleReason = 'Data masa aktif akun tidak ditemukan.';
  } else {
    const diffMs = new Date(expiredAt).getTime() - now;
    if (diffMs <= 0) {
      remainingDurationDays = 0;
      ineligibleReason = 'Masa aktif layanan premium sudah habis.';
    } else {
      remainingDurationDays = Math.min(
        totalDurationDays,
        Math.floor(diffMs / MS_PER_DAY),
      );
      if (remainingDurationDays <= 0) {
        ineligibleReason = 'Sisa masa aktif kurang dari 1 hari.';
      } else {
        eligible = true;
      }
    }
  }
}

const usedDurationDays = Math.max(0, totalDurationDays - remainingDurationDays);
const rawRefund = eligible
  ? (purchasePrice * remainingDurationDays) / totalDurationDays * serviceFee
  : 0;
const totalRefund = Math.floor(rawRefund);
```

---

## 4. Desain Frontend (`apps/landingpage`)

### 4.1 Route & Struktur File
- **File baru:** `apps/landingpage/src/app/refundkalkulator/page.tsx`
- Menggunakan pola layout & styling yang konsisten dengan `apps/landingpage/src/app/redeem/page.tsx`:
  - Dibungkus `<Suspense>` untuk `useSearchParams()` (agar kompatibel dengan `next build` di Next.js 16).
  - Menggunakan `<Navbar />` dan `<Footer />` yang sudah ada.
  - Menggunakan CSS variables tema tenant (`bg-background`, `text-foreground`, `bg-primary`, `border-border`, `bg-muted/50`) sehingga otomatis menyesuaikan warna & dark/light mode tiap tenant.
  - Menggunakan `api` client dari `@/lib/api` (otomatis mengirim header `x-tenant-id` dari subdomain `{tenant}.digitalpremium.id` atau query `?tenant=`).
  - Menggunakan `formatCurrency` dari `@/lib/format`.

### 4.2 Alur & Komponen UI Halaman `/refundkalkulator`

1. **Hero Section**
   - Badge kecil: ikon `Calculator` + teks `KALKULATOR REFUND`.
   - Judul: `Hitung Estimasi Refund.`
   - Subjudul: `Masukkan kode voucher Anda untuk menghitung estimasi nominal refund secara otomatis dan transparan.`

2. **Form Pencarian Kode Voucher**
   - Input teks `placeholder="VC-XXXXXXXX"` (auto-uppercase & trim spasi, mendukung query `?code=...` untuk auto-hitung langsung saat link dibuka).
   - Tombol submit **"Hitung Refund"** dengan loading spinner (`Loader2`).
   - Error handling menggunakan `toast.error(...)` dari `sonner` + alert inline jika voucher tidak ditemukan.

3. **Result Card (Animasi `framer-motion`)**
   - **Header Produk & Status:**
     - Nama Produk & Varian (misal `CapCut Pro — 1 Bulan`).
     - Badge Status (`Memenuhi Syarat`, `Voucher Belum Diredeem`, `Masa Aktif Habis`, `Belum Dibayar`, `Kadaluarsa`).
   - **Banner Nominal Total Refund (Highlight Utama):**
     - Menampilkan angka besar `Rp 5.666` (atau `Rp 0` jika tidak memenuhi syarat beserta kotak pesan `ineligible_reason`).
     - Subteks rumus ringkas: `Rp 17.000 × 20 ÷ 30 × 0.5`.
   - **Progress Bar Durasi:**
     - Bar visual sisa durasi vs durasi terpakai (`Sisa 20 dari 30 hari`).
     - Informasi tanggal aktif (`Mulai` & `Berakhir`) dalam format lokal `id-ID`.
   - **Tabel / Grid Rincian Perhitungan:**
     - Harga Beli (`Rp ...`) — jika ada diskon promo, tampilkan catatan harga asli & diskon.
     - Sisa Durasi (`20 hari`)
     - Total Durasi Premium (`30 hari`)
     - Service Fee (`0.5` / fix)
     - **Total Estimasi Refund** (`Rp ...`)
   - **Tombol Aksi:**
     - **Salin Ringkasan** → menyalin teks rincian refund ke clipboard (untuk dikirim ke CS/admin).
     - **Ajukan Refund via WhatsApp** → membuka `https://wa.me/{whatsapp_number}?text=...` (nomor diambil dari `useSettings(tenantId).whatsapp_number`) dengan pesan otomatis berisi kode voucher, produk, sisa durasi, dan estimasi refund.

4. **Card Ketentuan & Rumus Refund**
   - Menampilkan penjelasan singkat rumus:
     `Harga Beli × Sisa Durasi ÷ Total Durasi Premium × Service Fee (0.5) = Total Refund`
   - Disclaimer bahwa angka di halaman ini adalah estimasi otomatis berdasarkan data voucher aktif, pencairan refund **wajib menggunakan DANA** (karena nominal di bawah Rp 10.000 tidak dapat ditransfer melalui bank), dan pencairan akhir tetap melalui verifikasi admin.

### 4.3 Integrasi Navigasi
- **`apps/landingpage/src/components/footer.tsx`**: Tambahkan link `Kalkulator Refund` → `/refundkalkulator` pada bagian **Bantuan** (tidak ditambahkan ke Navbar atas).

---

## 5. Rencana Pengujian & Verifikasi

### 5.1 Unit Test Backend (`apps/api`)
Buat unit test untuk `calculateRefundByVoucher` mencakup:
1. Voucher `USED` aktif → menghitung `Math.floor(purchasePrice * remainingDays / totalDays * 0.5)` dengan tepat.
2. Voucher `USED` dengan harga beli dari `transaction.total_price` yang berbeda dari `variant.price` (misal pakai promo/manual) → memakai `transaction.total_price`.
3. Voucher `USED` yang sudah expired (`expired_at < now`) → `eligible: false`, `total_refund: 0`.
4. Voucher `UNUSED` & `PAID` → `remaining_duration_days === total_duration_days`, `eligible: true`.
5. Voucher `PENDING` / `EXPIRED` → `eligible: false`, `total_refund: 0`.
6. Kode voucher tidak ada → melempar `NotFoundException (404)`.
7. Memastikan response **tidak mengandung** `password`, `email`, `access_token`, `buyer_email`, atau `buyer_whatsapp`.

### 5.2 Verifikasi Manual di Lokal
1. Jalankan API (`pnpm --filter @volvecapital/api start:dev`) dan Landing Page (`pnpm --filter landingpage dev`).
2. Buka `http://localhost:3001/refundkalkulator?tenant=paytronik`.
3. Uji dengan:
   - Kode voucher `USED` yang masih aktif → pastikan harga beli, sisa hari, total hari, service fee `0.5`, dan hasil refund cocok dengan rumus.
   - Kode voucher yang sudah expired → tampil status masa aktif habis dan `Rp 0`.
   - Kode voucher acak tidak valid → tampil pesan error voucher tidak ditemukan.
   - URL dengan query `?code=KODE_VOUCHER&tenant=paytronik` → otomatis menghitung saat halaman dibuka.
   - Mode dark/light & tampilan mobile (responsive).
4. Jalankan `pnpm --filter @volvecapital/api test` dan `pnpm --filter landingpage build` untuk memastikan tidak ada error TypeScript maupun Next.js build.

---

## 6. Status Konfirmasi

- [x] **Service Fee:** Fix `0.5` untuk semua varian.
- [x] **Pembulatan Sisa Durasi:** Dibulatkan ke atas (`Math.ceil`).
- [x] **Filter Status Voucher:** Hanya voucher `USED` yang dihitung refund-nya.
- [x] **Navigasi:** Ditampilkan di Footer + akses langsung `/refundkalkulator`.

---

## 7. Fase 2: Opsi Klaim Refund Menjadi Kode Promo Bersaldo (Multi-Use 30 Hari)

Fitur lanjutan ini memberikan **2 pilihan metode refund** bagi buyer setelah melihat hasil perhitungan di `/refundkalkulator`:

1. **Ajukan Refund Menjadi Kode Promo Bersaldo (Approval Admin)** — buyer mengajukan konversi refund dengan verifikasi WA/email + mengisi kendala akun, lalu masuk ke panel **Approval Refund Kode Promo** di Dashboard Voucher (`voucher-generator`). Setelah admin klik **Approve**, sistem otomatis menerbitkan kode promo bersaldo `RFD-XXXXXXXX` (berlaku **30 hari**, multi-pakai sampai saldo habis), menandai voucher `REFUNDED`, dan menonaktifkan akun lama.
2. **Tarik Refund Uang via Admin (DANA)** — mengajukan pencairan uang ke admin lewat WhatsApp (wajib menggunakan **DANA** karena nominal di bawah Rp 10.000 tidak dapat ditransfer melalui bank).

---

### 7.1 Aturan Bisnis Kode Promo Refund Bersaldo

| Aturan | Ketentuan |
|---|---|
| **Format Kode** | `RFD-XXXXXXXX` (8 karakter alfanumerik acak uppercase, unik per tenant). |
| **Masa Berlaku** | **30 hari** sejak tanggal klaim (`end_date = NOW() + 30 hari`). |
| **Cakupan Produk** | Semua produk & varian milik tenant (`product_variant_id = null`, `min_purchase = 0`). |
| **Mekanisme Saldo (Multi-Use)** | Jika nominal refund **lebih besar** dari harga produk yang dibeli, potongan = harga produk (**bayar Rp 0**), dan **sisa saldo tetap tersimpan** di kode promo yang sama untuk transaksi berikutnya hingga saldo `Rp 0` atau melewati 30 hari. |
| **Anti Double-Refund** | 1 voucher hanya bisa direfund **1 kali**. Setelah diklaim menjadi kode promo, status voucher berubah menjadi **`REFUNDED`** dan akun lama (`account_user`) otomatis dinonaktifkan (`status = 'expired'`, `expired_at = NOW()`). |
| **Verifikasi Kepemilikan** | Sebelum klaim otomatis diproses, buyer wajib memverifikasi kepemilikan voucher (mencocokkan **4 digit terakhir nomor WhatsApp** atau **email** yang tercatat pada voucher) + mencentang konfirmasi penonaktifan akun lama. |

#### Contoh Alur Saldo Berjalan (Multi-Use)
Misal buyer punya refund sebesar **Rp 9.000** → diklaim menjadi kode promo **`RFD-9K2M7X`** (saldo awal `Rp 9.000`, berlaku 30 hari):

1. **Transaksi 1 — Beli Produk A seharga Rp 7.000:**
   - Potongan promo: `min(9.000, 7.000) = Rp 7.000`
   - Total bayar: **`Rp 0`** → **bypass DOKU**, voucher Produk A langsung terbit (`PAID` & `UNUSED`).
   - Sisa saldo `RFD-9K2M7X`: `9.000 - 7.000 =` **`Rp 2.000`** (masih aktif!).
2. **Transaksi 2 — Beli Produk B seharga Rp 15.000:**
   - Potongan promo: `min(2.000, 15.000) = Rp 2.000`
   - Total bayar: **`Rp 13.000`** → dibayar lewat DOKU seperti biasa.
   - Saat checkout dibuat, saldo `Rp 2.000` di-**reserve** (`remaining_balance = 0`).
   - Jika pembayaran sukses → status `USED`, `is_active = false` (saldo habis).
   - Jika buyer batal / order expired → saldo `Rp 2.000` **otomatis dikembalikan** (`RELEASED`) ke `RFD-9K2M7X`!

---

### 7.2 Perubahan Skema Database (Migration di `apps/api/migrations/tenant/`)

Buat 1 migration tenant baru untuk menambahkan dukungan saldo berjalan dan pencatatan refund secara atomik:

#### A. Tambahan Kolom pada Tabel `promo_code`
| Kolom | Tipe | Default | Keterangan |
|---|---|---|---|
| `is_balance_mode` | `BOOLEAN NOT NULL` | `false` | `true` untuk kode promo bersaldo hasil refund; promo biasa tetap `false`. |
| `initial_balance` | `DECIMAL(10, 2) NULL` | `null` | Nominal saldo awal saat diterbitkan (untuk riwayat & tampilan). |
| `remaining_balance` | `DECIMAL(10, 2) NULL` | `null` | Sisa saldo aktif yang tersedia saat ini. |
| `source_voucher_id` | `VARCHAR NULL UNIQUE` | `null` | Referensi ke `voucher.id` asal (unique constraint mencegah double-generate). |

#### B. Tabel Baru `refund_record`
Mencatat riwayat refund per voucher agar 1 voucher tidak pernah bisa direfund 2 kali (baik ke promo maupun ke DANA).

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | `UUID PRIMARY KEY` | ID unik record refund |
| `voucher_id` | `VARCHAR NOT NULL UNIQUE` | FK ke `voucher.id` (hard guard anti double-refund) |
| `method` | `VARCHAR(20) NOT NULL` | `'PROMO_CODE'` atau `'DANA'` |
| `status` | `VARCHAR(20) NOT NULL` | `'COMPLETED'`, `'PENDING'`, `'REJECTED'` |
| `refund_amount` | `INTEGER NOT NULL` | Nominal refund terkunci saat klaim |
| `promo_code_id` | `UUID NULL` | FK ke `promo_code.id` (jika `method = 'PROMO_CODE'`) |
| `note` | `TEXT NULL` | Catatan opsional |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Timestamp |

#### C. Tabel Baru `promo_balance_usage` (Ledger Reserve / Commit / Release)
Mencegah celah *double-spend* (buyer membuka beberapa checkout paralel memakai sisa saldo yang sama sebelum pembayaran lunas).

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | `UUID PRIMARY KEY` | ID transaksi saldo |
| `promo_code_id` | `UUID NOT NULL` | FK ke `promo_code.id` |
| `voucher_id` | `VARCHAR NOT NULL` | FK ke `voucher.id` order baru yang memakai saldo |
| `transaction_id` | `VARCHAR NOT NULL` | ID transaksi checkout (`INV-...`) |
| `amount_used` | `DECIMAL(10, 2) NOT NULL` | Nominal saldo yang dipotong pada order ini |
| `status` | `VARCHAR(20) NOT NULL` | `'RESERVED'` (menunggu bayar), `'USED'` (lunas/Rp 0), `'RELEASED'` (order expired/gagal → saldo balik) |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Timestamp |

#### D. Status Baru pada Model `Voucher`
- Tambahkan `'REFUNDED'` ke union type `VoucherStatus` di `apps/api/src/database/models/voucher.model.ts`:
  ```ts
  export type VoucherStatus = 'PENDING' | 'UNUSED' | 'USED' | 'EXPIRED' | 'REFUNDED';
  ```

---

### 7.3 Rancangan Backend (`apps/api`)

#### 1. Endpoint Baru: Klaim Refund Jadi Kode Promo
- **Method & Path:** `POST /public/refund-calculator/:code/claim-promo`
- **Body DTO (`ClaimRefundPromoDto`):**
  ```json
  {
    "verification": "7255"
  }
  ```
  *(Buyer memasukkan 4 digit terakhir nomor WA **atau** email yang terdaftar pada voucher.)*
- **Alur Transaksi Atomik (`PublicService.claimRefundAsPromo`):**
  1. Buka DB transaction di schema `tenantId`.
  2. Kunci baris voucher dengan `lock: transaction.LOCK.UPDATE` (`SELECT ... FOR UPDATE`) agar request paralel tidak lolos bersamaan.
  3. Validasi:
     - Voucher ditemukan & belum ada di `refund_record` & `voucher.status === 'USED'`.
     - Cocokkan `dto.verification` dengan 4 digit terakhir `voucher.buyer_whatsapp` (setelah strip karakter non-angka) **atau** case-insensitive match dengan `voucher.buyer_email`. Jika tidak cocok → `400 BadRequestException('Verifikasi nomor WhatsApp / email tidak cocok')`.
     - Hitung ulang `calculateRefund(...)` → pastikan `eligible === true` dan `total_refund > 0`.
  4. Generate kode unik `RFD-XXXXXXXX` (cek collision di `promo_code`), lalu insert `promo_code`:
     - `type: 'FIXED'`
     - `value: result.total_refund`
     - `is_balance_mode: true`
     - `initial_balance: result.total_refund`
     - `remaining_balance: result.total_refund`
     - `source_voucher_id: voucher.id`
     - `max_usage: 0` *(tidak dibatasi jumlah transaksi selama `remaining_balance > 0`)*
     - `min_purchase: 0`
     - `product_variant_id: null`
     - `start_date: now`
     - `end_date: now + 30 hari`
     - `is_active: true`
  5. Insert `refund_record` (`method: 'PROMO_CODE'`, `status: 'COMPLETED'`, `refund_amount: result.total_refund`, `promo_code_id`).
  6. Update `voucher.status = 'REFUNDED'`.
  7. Nonaktifkan `account_user` terkait (`status: 'expired'`, `expired_at: now`) agar akun lama tidak dapat digunakan kembali.
  8. Commit transaction.
  9. *(Non-blocking)* Kirim pesan WhatsApp berisi kode promo `RFD-XXXXXXXX`, nominal saldo, dan tanggal kedaluwarsa (30 hari) ke `voucher.buyer_whatsapp`.
  10. Kembalikan response:
      ```json
      {
        "promo_code": "RFD-8X9K2M4P",
        "initial_balance": 9000,
        "remaining_balance": 9000,
        "expires_at": "2027-01-12T07:00:00.000Z",
        "voucher_code": "VC-M12ABC34",
        "message": "Refund berhasil dikonversi menjadi kode promo!"
      }
      ```

#### 2. Update `GET /public/refund-calculator/:code`
- Tambahkan cek `refund_record` (relasi ke `promo_code`).
- Jika voucher berstatus `REFUNDED`, kembalikan `eligible: false`, `ineligible_reason: 'Voucher ini sudah direfund.'`, serta metadata non-sensitif `refund_info: { method, refunded_at, refund_amount, promo_remaining_balance, promo_expires_at }` *(kode promo tidak langsung ditampilkan sebelum verifikasi, atau tampilkan versi termasking `RFD-****2M4P`)*.

#### 3. Update `PromoService.validate` (`apps/api/src/modules/promo/promo.service.ts`)
- Jika `promoCode.is_balance_mode === true`:
  - Cek `Number(promoCode.remaining_balance) > 0`; jika `<= 0` → lempar `BadRequestException('Saldo kode promo sudah habis')`.
  - Hitung potongan dari `remaining_balance` (bukan `value`):
    ```ts
    const availableBalance = Number(promoCode.remaining_balance || 0);
    discountAmount = Math.min(availableBalance, totalPurchase);
    ```
  - Sertakan field tambahan pada response validasi:
    ```ts
    is_balance_mode: true,
    remaining_balance: availableBalance,
    remaining_after_purchase: Math.max(0, availableBalance - discountAmount),
    ```

#### 4. Update Checkout `PublicService.createPayment` (`apps/api/src/modules/public/public.service.ts`)
Ini adalah bagian paling krusial untuk mendukung **saldo berjalan** & **checkout Rp 0**:

1. **Row Lock & Reserve Saldo saat Checkout:**
   - Jika promo bertipe `is_balance_mode`:
     - Kunci baris `promo_code` dengan `FOR UPDATE`.
     - Hitung ulang `availableBalance = Number(promoCode.remaining_balance)` di dalam transaction.
     - `discountAmount = Math.min(availableBalance, variant.price)`.
     - `grossAmount = Math.max(0, variant.price - discountAmount)`.
     - **Langsung kurangi** `remaining_balance = availableBalance - discountAmount` (jika `=== 0`, set `is_active = false`).
2. **Cabang A — Checkout Gratis (`grossAmount === 0`, Saldo Promo ≥ Harga Produk):**
   - **Lewati DOKU Checkout sepenuhnya!**
   - Buat `Transaction` (`total_price: 0`, `platform: 'landing'`, `net_profit: 0`).
   - Buat `TransactionItem`.
   - Buat `Voucher` langsung dengan `status: 'UNUSED'`, `payment_status: 'PAID'`, `promo_code_id`, `discount_amount`.
   - Insert `promo_balance_usage` dengan `status: 'USED'`, `amount_used: discountAmount`.
   - Increment `promo_code.current_usage = current_usage + 1`.
   - Commit transaction, kirim voucher via WA/email, dan return:
     ```json
     {
       "order_id": "INV-...",
       "is_free_checkout": true,
       "voucher_code": "VC-...",
       "payment_url": null,
       "promo_remaining_balance": 2000
     }
     ```
3. **Cabang B — Sisa Bayar > 0 (`grossAmount > 0`):**
   - **Catatan Minimum DOKU:** Jika merchant DOKU memiliki nominal minimum pembayaran (misal QRIS `Rp 1.000` / VA `Rp 10.000`) dan `0 < grossAmount < MIN_DOKU_AMOUNT`, batasi potongan sementara pada order tersebut agar `grossAmount >= MIN_DOKU_AMOUNT` (sisa saldo yang tidak terpotong tetap aman di `remaining_balance`!) atau tampilkan informasi minimum pembayaran.
   - Lanjutkan `requestDokuCheckout(dokuPayload)` dengan `amount: grossAmount`.
   - Insert `promo_balance_usage` dengan `status: 'RESERVED'`, `amount_used: discountAmount`.
   - Jika `requestDokuCheckout` gagal/throw error → transaction otomatis rollback sehingga `remaining_balance` kembali utuh!

#### 5. Commit & Release Saldo pada Webhook & Cron
- **`PublicService.handlePaymentNotify` (saat DOKU mengirim status `PAID`):**
  - Jika `promo_balance_usage` berstatus `'RESERVED'` ada untuk voucher tersebut → update menjadi `'USED'`, increment `promo_code.current_usage`.
- **`VoucherService.autoExpireVouchers` (cron saat voucher `PENDING` kedaluwarsa / tidak dibayar):**
  - Cari semua `promo_balance_usage` berstatus `'RESERVED'` yang terhubung ke voucher yang baru saja di-expire.
  - Kembalikan saldo secara atomik:
    ```sql
    UPDATE promo_code
    SET remaining_balance = remaining_balance + :amountUsed,
        is_active = CASE WHEN (end_date IS NULL OR end_date > NOW()) THEN true ELSE is_active END
    WHERE id = :promoCodeId;
    ```
  - Update `promo_balance_usage.status = 'RELEASED'`.

---

### 7.4 Rancangan Frontend (`apps/landingpage`)

#### 1. Update Halaman `/refundkalkulator` (`apps/landingpage/src/app/refundkalkulator/page.tsx`)
Saat `result.eligible === true`, ganti area tombol tunggal menjadi **2 Kartu Pilihan Metode Refund**:

- **Pilihan 1 — Tukar Jadi Kode Promo (Instan • 30 Hari • Bisa Dipakai Berkali-kali):**
  - Deskripsi: *"Langsung jadi kode promo senilai Rp X.XXX. Berlaku 30 hari untuk semua produk dan bisa dipakai berulang sampai saldo habis."*
  - Tombol **"Klaim Jadi Kode Promo"** → membuka modal verifikasi singkat:
    - Input **4 digit terakhir nomor WhatsApp atau Email pembelian**.
    - Checkbox persetujuan penonaktifan akun lama.
    - Tombol konfirmasi **"Konfirmasi & Buat Kode Promo"**.
  - Setelah sukses → tampil **Kartu Kode Promo Aktif**:
    - Kode besar `RFD-XXXXXXXX` + tombol **Salin Kode**.
    - Info **Saldo Tersedia** & **Berlaku hingga** (tanggal +30 hari).
    - Tombol **"Belanja Produk Sekarang"** → mengarah ke `/product`.
- **Pilihan 2 — Refund Uang ke DANA (via Admin WhatsApp):**
  - Banner info wajib **DANA** (nominal di bawah Rp 10.000 tidak dapat ditransfer lewat bank).
  - Tombol **Salin Ringkasan** & **Ajukan Refund DANA via WhatsApp**.

#### 2. Update Checkout Modal (`apps/landingpage/src/components/checkout-modal.tsx`)
- Saat buyer memasukkan kode promo bertipe `is_balance_mode`:
  - Tampilkan ringkasan saldo transparan:
    - `Saldo Promo: Rp 9.000`
    - `Dipakai di pesanan ini: Rp 7.000`
    - `Sisa saldo setelah bayar: Rp 2.000`
- Jika `totalBayar === 0`:
  - Ubah label tombol checkout menjadi **"Klaim Gratis dengan Saldo Promo"**.
  - Saat response mengembalikan `is_free_checkout: true`, langsung redirect ke `/success?order_id=...` (atau tampilkan kode voucher langsung) tanpa membuka popup/halaman DOKU.

---

### 7.5 Keamanan & Anti-Abuse

1. **Verifikasi Kepemilikan:** Klaim promo wajib mencocokkan 4 digit terakhir WA / email buyer agar orang lain yang kebetulan mengetahui kode voucher tidak dapat mencuri refund.
2. **Row-Level Lock (`FOR UPDATE`) + Unique Constraint:** `refund_record.voucher_id UNIQUE` dan `promo_code.source_voucher_id UNIQUE` menjamin 1 voucher mustahil diklaim 2x meski diserang request paralel.
3. **Pencabutan Akses Akun Lama:** Akun lama langsung ditandai `expired` di `account_user` saat kode promo diterbitkan (opsional: kirim notifikasi/log ke dashboard admin jika akun sharing perlu rotasi password).
4. **Reserve-Commit-Release Saldo:** Saldo promo dikunci sejak checkout `PENDING` dan otomatis dikembalikan jika order tidak dibayar, mencegah celah 1 saldo dipakai di banyak checkout bersamaan.

---

### 7.6 Checklist Implementasi & Pengujian Fase 2

- [ ] Migration tenant: tambah kolom `is_balance_mode`, `initial_balance`, `remaining_balance`, `source_voucher_id` di `promo_code`, buat tabel `refund_record` & `promo_balance_usage`.
- [ ] Update model Sequelize: `PromoCode`, `Voucher` (`'REFUNDED'`), tambah model `RefundRecord` & `PromoBalanceUsage` + daftarkan di `postgres.provider.ts` & `repository.provider.ts`.
- [ ] Backend endpoint `POST /public/refund-calculator/:code/claim-promo` + update `GET /public/refund-calculator/:code`.
- [ ] Update `PromoService.validate`, `PublicService.createPayment` (reserve saldo + bypass DOKU untuk Rp 0), `handlePaymentNotify` (commit), dan `VoucherService.autoExpireVouchers` (release saldo).
- [ ] Frontend `/refundkalkulator`: 2 opsi refund + modal verifikasi klaim kode promo + kartu hasil kode promo.
- [ ] Frontend `checkout-modal.tsx`: tampilan saldo promo berjalan + alur checkout Rp 0 tanpa DOKU.
- [ ] Unit & integration test:
  1. Klaim promo gagal jika verifikasi WA/email salah.
  2. Klaim promo sukses 1x → klaim ulang voucher yang sama ditolak (`REFUNDED`).
  3. Saldo Rp 9.000 dipakai beli Rp 7.000 → total bayar Rp 0 (bypass DOKU), voucher langsung `PAID`, sisa saldo = Rp 2.000.
  4. Sisa saldo Rp 2.000 dipakai beli Rp 15.000 → bayar DOKU Rp 13.000; jika expired → saldo Rp 2.000 kembali; jika paid → sisa saldo Rp 0 & `is_active = false`.
  5. Promo expired setelah 30 hari ditolak saat checkout.

