# Dokumentasi Analisis Celah, Bug, & Edge Cases — Pengaturan Profil & Sinkronisasi Storefront

Dokumen ini merangkum hasil penelusuran kode pada fitur **Customer Account / Profil & WhatsApp / Sinkronisasi Pesanan Guest / Ulasan** di `apps/api` dan `apps/landingpage`, lengkap dengan analisis skenario dan checklist perbaikan (*to-do*).

---

## 1. Perilaku Sistem Saat Ini terhadap Perubahan Profil

### A. Jika User Mengubah Nama Tampilan (`full_name`) Berkali-kali
- Nama baru langsung tersimpan di `customer_account.full_name`.
- Halaman produk (`/product/[slug]`) dan testimoni (`/public/reviews/testimonials`) mengambil nama penulis ulasan lewat `JOIN customer_account ca ON ca.id = pr.customer_account_id`, sehingga **nama pada semua ulasan lama otomatis ikut berubah** mengikuti nama profil terbaru.
- Pesanan baru berikutnya memakai nama baru tersebut sebagai `buyer_name`, sedangkan kolom `voucher.buyer_name` pada transaksi lama tetap menyimpan nama saat transaksi dibuat.

### B. Jika User Mengubah Nomor WhatsApp (`whatsapp`) Berkali-kali
- **Sinkronisasi pesanan guest sebelumnya TIDAK hilang**, melainkan **menumpuk permanen**.
- `syncGuestVouchersByPhone()` mengisi kolom `voucher.customer_account_id` secara permanen. Jika user berpindah dari nomor `0811...` ke `0822...`, pesanan milik `0811...` tetap menempel di akunnya, lalu pesanan guest milik `0822...` ikut ditambahkan ke akun yang sama.
- Jika nomor baru sudah dipakai di `customer_account` Google lain (`WHERE whatsapp = :wa AND id <> :id`), backend menolak dengan `400 Bad Request` (*"Nomor WhatsApp ini sudah ditautkan ke akun Google lain."*).
- **Namun**, jika nomor baru tersebut belum pernah dipakai akun Google mana pun (masih murni pembeli *guest* dengan `customer_account_id IS NULL`), backend langsung mengklaim seluruh pesanan `PAID` nomor tersebut ke akun yang sedang login.

---

## 2. Daftar Temuan Celah Keamanan, Bug, & Edge Cases

### [CRITICAL] 1. Pencurian / Pengambilalihan Pesanan Guest Tanpa Verifikasi Kepemilikan No. HP
- **Lokasi**: `apps/api/src/modules/storefront/storefront.service.ts` (`updateCustomerProfile`, `syncGuestVouchersByPhone`)
- **Penyebab**: User yang login dengan akun Google apa pun dapat mengganti nomor WhatsApp ke nomor orang lain yang dulu belanja sebagai *guest* (`customer_account_id IS NULL`).
- **Dampak**:
  1. Pelaku bisa melihat riwayat kode voucher pembeli lain di tab **Pesanan & Ulasan**.
  2. Jika ada voucher milik korban yang statusnya masih **`UNUSED`** (belum diredeem), pelaku bisa **langsung klik Redeem dan mengambil akun/produknya**.
  3. Pelaku mendapat hak menulis / mengedit **ulasan terverifikasi** atas pembelian korban.
  4. Pemilik nomor asli (*guest*) di masa depan akan **ditolak saat mencoba menautkan nomornya sendiri** karena nomornya telanjur diklaim akun pelaku.

### [HIGH] 2. Penumpukan Permanen Pesanan Multi-Nomor & Tidak Ada Batas Ganti Nomor
- **Lokasi**: `apps/api/src/modules/storefront/storefront.service.ts` (`updateCustomerProfile`, `getCustomerPurchases`)
- **Penyebab**: Tidak ada pembatasan berapa kali user boleh mengubah `whatsapp`, maupun mekanisme penguncian (*lock*) setelah nomor pernah tersinkron dengan data *guest*.
- **Dampak**: Satu akun bisa dipakai "panen" menggabungkan riwayat beberapa nomor telepon berbeda secara permanen.

### [MEDIUM] 3. Tidak Ada Rate Limit Per-Route pada `PATCH /public/customer/me`
- **Lokasi**: `apps/api/src/modules/storefront/storefront.controller.ts` (`updateMe`)
- **Penyebab**: Endpoint `PATCH /public/customer/me` hanya mengandalkan global `RateLimitGuard` (batas tinggi) dan belum dipasangi `@RateLimit(...)` ketat per-route.
- **Dampak**: Mempermudah skrip otomatis mencoba menebak puluhan hingga ratusan nomor HP dalam waktu singkat (*phone enumeration*).

### [MEDIUM] 4. Auto-Link `whatsapp` dari Tabel CRM Saat Login Pertama Tanpa Konfirmasi
- **Lokasi**: `apps/api/src/modules/storefront/storefront.service.ts` (`upsertGoogleCustomer`)
- **Penyebab**: Saat user login pertama kali, sistem mencari kecocokan email di tabel `customer` (CRM) dan otomatis menyalin `wa_e164` ke `customer_account.whatsapp`, lalu menyinkronkan pesanan WA tersebut.
- **Dampak**: Jika di data CRM lama pernah ada salah input atau nomor reseller/admin tercatat pada email tersebut, akun Google baru itu otomatis mengunci nomor WA tersebut.

### [LOW] 5. `crm_customer_id` Lama Tidak Ikut Ter-update Saat No. WA Diganti
- **Lokasi**: `apps/api/src/modules/storefront/storefront.service.ts` (`updateCustomerProfile`)
- **Penyebab**: Query update memakai `crm_customer_id = COALESCE(crm_customer_id, :crmCustomerId)`.
- **Dampak**: Jika user awalnya salah memasukkan No. HP (yang kebetulan cocok dengan satu data CRM) lalu memperbaiki ke No. HP aslinya, `crm_customer_id` tetap menunjuk ke record CRM yang salah.

### [LOW] 6. Validasi `full_name` Masih Terlalu Longgar
- **Lokasi**: `apps/api/src/modules/storefront/dto/storefront.dto.ts` (`UpdateCustomerProfileDto`)
- **Penyebab**: `full_name` hanya memakai `@IsOptional()`, `@IsString()`, dan `@MaxLength(120)`—belum ada validasi panjang minimal (mis. `@MinLength(2)`) setelah `.trim()`, dan belum memblokir nama kosong/spasi saja atau kata terlarang (mis. meniru nama `Admin` / `CS`).
- **Dampak**: User bisa mengubah nama menjadi 1 karakter atau karakter spasi, yang ikut tampil pada halaman ulasan produk publik.

### [LOW] 7. Batas `LIMIT 50` pada Daftar Pesanan Member
- **Lokasi**: `apps/api/src/modules/storefront/storefront.service.ts` (`getCustomerPurchases`)
- **Penyebab**: Query daftar pesanan masih hardcoded `LIMIT 50` tanpa pagination atau parameter `limit`/`offset`.
- **Dampak**: Pelanggan loyal (*repeat buyer*) yang memiliki >50 transaksi (atau gabungan dari pesanan guest) tidak dapat melihat pesanan lamanya yang ke-51 ke atas.

### [LOW] 8. Penanganan String Kosong `whatsapp: ""` pada API Langsung
- **Lokasi**: `apps/api/src/modules/storefront/storefront.service.ts` (`updateCustomerProfile`, `normalizeWhatsapp`)
- **Penyebab**: Jika request API langsung mengirim `{ whatsapp: "" }`, `dto.whatsapp !== undefined` bernilai `true` dan `normalizeWhatsapp("")` mengembalikan `null`, atau pada karakter pendek melempar error `Nomor WhatsApp tidak valid` alih-alih diabaikan/divalidasi eksplisit.

---

## 3. Opsi Strategi Perbaikan

### Opsi A — Verifikasi OTP WhatsApp *(Paling Aman, Direkomendasikan untuk Production)*
1. Saat user mengisi atau mengubah No. WhatsApp, kirim **OTP 6 digit** ke WhatsApp tujuan menggunakan `WhatsappService`.
2. Nomor baru tersimpan dan menyinkronkan pesanan *guest* **hanya setelah OTP terverifikasi**.
3. User tidak mungkin bisa mengklaim nomor orang lain karena OTP hanya diterima oleh pemilik nomor asli.

### Opsi B — Pengamanan Ketat Tanpa OTP *(Cepat & Praktis)*
1. **Kunci Perubahan Nomor WA (*Lock after sync / 1x edit*)**: Setelah nomor WA terisi dan pernah dipakai sinkronisasi/transaksi, user tidak bisa mengubah nomor WA sendiri berkali-kali (harus hubungi Admin).
2. **Lindungi Voucher `UNUSED`**: Sinkronisasi via nomor WA tanpa OTP **dilarang menarik voucher `UNUSED`** (atau hanya menarik voucher dengan status `USED` agar voucher aktif yang belum diredeem tidak bisa dicuri; klaim voucher `UNUSED` tetap melalui email terverifikasi Google).
3. **Rate Limit Ketat**: Batasi `PATCH /public/customer/me` (misal 5–10 request per 15 menit).

---

## 4. Checklist Progress Perbaikan *(Opsi B Dipilih)*

### Keamanan & Sinkronisasi Nomor WhatsApp
- [x] Putuskan mekanisme verifikasi nomor WA (**Dipilih: Opsi B — Lock 1x + Guard Voucher `UNUSED` tanpa OTP WA**)
- [x] Cegah klaim voucher `UNUSED` milik guest lain hanya berdasarkan input nomor WA tanpa verifikasi kepemilikan (`syncGuestVouchersByPhone` dibatasi `status = 'USED'`)
- [x] Tambahkan `@RateLimit({ limit: 8, windowSeconds: 900 })` pada endpoint `PATCH /public/customer/me`
- [x] Perbarui kebijakan ganti nomor WA dengan kolom `whatsapp_locked` (terkunci otomatis setelah tersinkron atau setelah 1x perubahan nomor)
- [x] Nonaktifkan auto-isi `wa_e164` dari CRM saat `upsertGoogleCustomer` (nomor WhatsApp hanya terisi setelah diinput langsung oleh user)

### Integritas Data & Validasi
- [x] Perbarui logika `crm_customer_id` di `updateCustomerProfile()` agar ikut sinkron ketika nomor WA baru diisi/diubah
- [x] Perketat validasi `UpdateCustomerProfileDto` & `assertAllowedDisplayName()`: trim `full_name`, minimal 2 karakter huruf/angka, dan blokir kata resmi (`Admin`, `CS`, `Owner`, `Support`, `Official`, dll.)
- [x] Tangani `whatsapp: ""` di backend agar konsisten (`Transform` mengubah string kosong menjadi `undefined`)

### Skalabilitas & UX
- [x] Tambahkan pagination (`limit`/`offset`, `has_more`) pada `getCustomerPurchases()` & tombol **"Muat Lebih Banyak"** di tab **Pesanan & Ulasan**
- [x] Tampilkan badge **`Terkunci`** dan disable input nomor WA pada profil saat `whatsapp_locked = true` beserta panduan hubungi admin
- [ ] Uji skenario edge case end-to-end di browser lokal (ubah nama, coba klaim guest `UNUSED`, coba ubah nomor setelah terkunci, hit rate limit, tombol Muat Lebih Banyak, Split Payment batal/expired)

### Audit Tambahan — Dompet, Split Payment, Keranjang (`CART-*`), & Checkout Tunggal
- [x] Auto-refund `SPLIT_HOLD` untuk `storefront_order` `PENDING` yang kadaluarsa (>65 menit) lewat cron 5 menit (`@Cron(CronExpression.EVERY_5_MINUTES)`) dan saat user membuka `/account`
- [x] Endpoint & tombol **Batalkan & Kembalikan Saldo** (`POST /public/customer/orders/:orderNumber/cancel`) serta tombol **Lanjut Bayar** untuk `CART-*` dan `TOPUP-*` yang masih `PENDING`
- [x] Perbaiki `allocated_price` anak voucher bundle di `checkoutCart()` memakai `allocateBundleVoucherPrices` dan cegah `incrementSoldCount()` Flash Sale berlipat ganda pada `BUNDLE` di `processCartOrderNotify()`
- [x] Sinkronkan resolusi profil customer (`name`, `email`, `whatsapp`, cek `ACTIVE`) pada checkout satuan `createPayment()` melalui `resolveCustomerForCheckoutInTx`
- [x] Pertahankan pilihan metode pembayaran user di `CartDrawer` saat mengubah jumlah item & sesuaikan `FRONTEND_URL=http://localhost:3001` di `.env` lokal
