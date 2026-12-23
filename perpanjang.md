# Rancangan Implementasi: Fitur Perpanjang Akun Netflix (Auto Transfer Profil + Auto Hapus PIN)

Saya sudah **100% paham** maksud Anda, dan kabar baiknya **mesin inti Netflix-nya sebagian besar sudah ada di codebase Anda** ([account.service.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/account.service.ts), [netflix-http.helper.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/netflix-http.helper.ts), dan [netflix-pin-http.helper.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/netflix-pin-http.helper.ts)):
- Deteksi PIN profil (`fetchNetflixProfilePins`)
- Hapus / pasang PIN profil (`updateNetflixProfilePin` / `updateNetflixProfilePinHttp`)
- Hapus profil slot 2–5 di akun tujuan (`removeNetflixProfileHttp`)
- Buat sesi sekunder agar akun lama tidak ter-logout (`mintSecondaryNetflixSessionViaNftoken`)
- Transfer profil antar akun Netflix (`transferNetflixProfileHttp` & `transferNetflixProfile`)

Yang belum ada adalah **jembatan sisi Storefront Pembeli** untuk menghubungkan order lama member Google dengan order baru secara otomatis dari Checkout → Redeem → Eksekusi Transfer.

---

## 1. Alur Lengkap yang Dialami Pembeli (Customer Journey)

### Syarat Utama
- Fitur **Perpanjang Akun** hanya muncul jika pembeli **sudah login Google** (`customer !== null`) dan memiliki order Netflix yang **belum melewati jatuh tempo** (`expired_at > NOW()`).
- **Varian yang Berlaku**: Khusus varian Netflix **Mingguan** dan **Bulanan** saja (baik sebagai order sumber maupun order tujuan). Varian **Harian** dan **Sharing Bulanan** **tidak** mendukung perpanjang otomatis (hanya Beli Baru).
- **Batas Waktu Ketat**: Wajib diperpanjang **sebelum jatuh tempo (`NOW() < expired_at`)**. Begitu lewat meski hanya **1 jam atau 1 hari**, opsi perpanjang otomatis terkunci dan pembeli diarahkan untuk **Beli Baru**.
- **Auto Restore PIN**: Jika profil lama terkunci PIN, PIN dihapus sementara untuk syarat transfer Netflix lalu **otomatis dipasang ulang** dengan PIN yang sama di akun baru.

### Skenario Contoh Nyata (Sesuai Kasus Anda)
1. **Order Pertama (21 Nov)**: Customer A login Google dan beli **Netflix Bulanan** → mendapat `vum.anezuma@gmail.com` (**Profil B** — *lihat catatan Penting #1 di bawah soal Slot 1/Owner vs Slot 2–5*). Customer A menonton sampai 18 Des, riwayat tontonan & My List menumpuk, dan mungkin memasang **PIN 1234** di profilnya.
2. **Mau Perpanjang (sebelum/sekitar jatuh tempo 21 Des)**:
   - Customer A membuka halaman produk **Netflix** (`/product/netflix`) atau klik tombol **"Perpanjang Akun"** di halaman `/account` → tab **Pesanan & Ulasan**.
   - Di halaman produk Netflix, selain memilih varian paket (mis. **Bulanan**), muncul pilihan baru:
     - ○ **Beli Akun Baru** *(proses normal seperti sekarang)*
     - ● **Perpanjang & Bawa Profil Lama** *(otomatis tampilkan daftar akun/profil Netflix aktif milik Customer A, misalnya: `vum.anezuma@gmail.com • Profil B • Berakhir 21 Des`)*
3. **Checkout & Pembayaran**:
   - Customer A membayar seperti biasa (QRIS / Saldo Dompet / Poin / Diskon Member Level).
   - Data permintaan perpanjangan (*source voucher / source account / source profile*) disimpan pada order/voucher baru (`renewal_source_voucher_id`, `renewal_source_account_id`, `renewal_source_profile_id`).
4. **Setelah Lunas (`PAID`) → Proses Auto-Redeem & Auto-Transfer di Belakang Layar**:
   1. Sistem mengalokasikan slot di **Akun Baru** sesuai stok tersedia (misal: `awina.nobu.gati@gmail.com`, slot kosong **Profil C**).
   2. Sistem memeriksa profil live di **Akun Lama (`vum.anezuma@gmail.com`)**:
      - Menemukan GUID profil milik Customer A (`source_profile_guid`) dan cek apakah terkunci **PIN**.
      - **Jika ada PIN** (misal `1234`): simpan PIN lama tersebut sementara, lalu **hapus PIN otomatis** agar diizinkan Netflix melakukan transfer.
   3. Sistem memeriksa slot live di **Akun Baru (`awina.nobu.gati@gmail.com`)**:
      - Jika di Netflix live Akun Baru terisi 5/5 profil (atau slot **Profil C** hasil alokasi masih berisi profil kosong bawaan), sistem **otomatis menghapus `Profil C`** di `awina.nobu.gati@gmail.com` agar kapasitas menjadi `< 5`. *(Hanya slot milik voucher Customer A ini yang dihapus — slot pembeli lain B/D/E aman tidak tersentuh!)*
   4. Sistem menjalankan **`transferNetflixProfileHttp`** (pakai sesi sekunder `nftoken`): memindahkan **Profil Lama** milik Customer A dari `vum.anezuma@gmail.com` ke `awina.nobu.gati@gmail.com`!
   5. **Auto-Pasang Ulang PIN**: Jika tadi Profil Lama memakai PIN `1234`, setelah transfer ke `awina.nobu.gati@gmail.com` selesai, sistem otomatis menemukan profil hasil transfer di Akun Baru dan **memasang ulang PIN `1234`** via `updateNetflixProfilePinHttp`!
   6. **Selesai**: Halaman `/redeem` menampilkan progres real-time hingga status **"Perpanjangan & Transfer Profil Selesai!"** beserta email, password `awina.nobu.gati@gmail.com`, dan status PIN yang sudah dipasang kembali.

---

## 2. Hal Kritis & Aturan Netflix yang Wajib Diperhatikan

### Kritis #1: Aturan Slot 1 (`Owner`) vs Slot 2–5 (`non-Owner`) — Akun Lama vs Akun Baru
Berdasarkan alur HTTP Netflix ([transferprofil.md](file:///d:/coding/Digitalpremium-app/transferprofil.md) & `transferNetflixProfile` di [account.service.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/account.service.ts)):
- **Di Akun Lama (Sumber) — BOLEH Semua Slot (Termasuk `Owner` / Slot 1!)**:
  - Baik profil **Slot 2–5 (`Transfer Profil`)** maupun **Slot 1 (`Owner` via `Salin Profil`)** di Netflix **sama-sama bisa dimigrasikan** ke akun baru (`transferNetflixProfileHttp` mendukung keduanya).
  - Jadi **semua pembeli Netflix** (termasuk yang dulu mendapat Profil A / `Owner` di akun lamanya) tetap **bisa Perpanjang & Bawa Profil Lama** ke akun baru!
- **Di Akun Baru (Tujuan) — DILARANG Memberi Slot 1 (`Owner`) untuk Perpanjangan**:
  - Karena profil slot tujuan di Akun Baru **wajib dihapus dulu** di Netflix sebelum menerima transfer profil lama, sedangkan **Slot 1 (`Owner`) di Netflix tidak bisa dihapus**, maka order **Perpanjang (`RENEW_TRANSFER`) tidak boleh mendapat Slot 1 (`Owner`)** di Akun Baru!
  - **Aturan Alokasi Stok Khusus Perpanjangan**:
    1. Saat mencari akun & slot tujuan di Akun Baru, sistem **wajib melewati / mengecualikan Slot 1 (`Owner`)** (hanya memilih **Slot 2–5 / non-Owner** yang masih kosong dan `allow_generate = true`).
    2. Jika pada varian tersebut semua stok yang tersisa **tinggal 1 slot yaitu Slot 1 (`Owner`) saja** (tidak ada slot non-Owner yang kosong di akun mana pun), maka **untuk mode Perpanjang stok dianggap HABIS**:
       - Halaman produk/checkout menonaktifkan atau menampilkan info stok Perpanjang sedang habis, dan saat redeem menolak mengalokasikan Slot 1 Owner dengan pesan: *"Stok slot khusus Perpanjang sedang habis — silakan hubungi admin untuk restock akun baru (atau pilih Beli Baru)"*.
       - Kirim notifikasi/alert ke **Dashboard Admin** bahwa stok slot perpanjangan (non-Owner) habis dan admin perlu restock akun baru.
       - *(Sisa Slot 1 `Owner` tersebut tetap bisa dijual untuk order **Beli Baru** normal, tidak terbuang!)*

### Kritis #2: Bagaimana Jika Customer Mengganti Nama Profilnya di Aplikasi Netflix?
Contoh: saat beli pertama DB memberi nama slot `B`, lalu di aplikasi Netflix pembeli me-rename profilnya menjadi `"Budi"`.
- Jika kita cuma mencocokkan nama (`"B" === "Budi"`), pencarian profil gagal!
   - **Solusi Akurat & Aman**:
     - Simpan **`netflix_profile_guid`** & **`slot_index` (`0` = Owner, `1..4` = Slot 2..5)** atau penanda **`is_owner`** pada tabel `account_profile`.
     - Dengan menyimpan `slot_index` / `is_owner`, sistem tahu persis **mana Slot 1 (`Owner`) yang harus dilewati pada Akun Baru**, dan tetap akurat menemukan profil lama milik Customer A (Slot 1 maupun Slot 2–5) walaupun user me-rename namanya menjadi `"Budi"`, tanpa menyentuh profil pembeli lain!

### Kritis #3: Urutan Slot di Akun Baru (Jangan Sampai Hapus Profil Pembeli Lain!)
Di Akun Baru `awina.nobu.gati@gmail.com` bisa saja profil A/B sudah dipakai pembeli lain.
- Karena mekanisme alokasi stok (`redeemSingleVoucherInTransaction`) sudah memilih `chosenProfile` (misal **Profil C**) yang `activeUsers < max_user` dan menguncinya untuk Customer A:
- Yang dihapus di Akun Baru **wajib spesifik `Profil C` (`profile2Guid` / GUID slot yang baru dibeli Customer A)**, bukan sembarang slot.
- Setelah transfer selesai, `awina.nobu.gati@gmail.com` menerima profil baru hasil transfer milik Customer A (nama/avatar mengikuti profil lama Customer A). Maka pada `account_profile` di DB, kita tetap mengikat `account_user` baru ke `chosenProfile` dan memperbarui `metadata` / `netflix_profile_guid` slot tersebut agar bila bulan depan Customer A perpanjang lagi ke Akun ke-3, riwayatnya tetap nyambung!

### Kritis #4: Jangan Jalankan Transfer di Dalam Request Checkout/Redeem Biasa (Pakai Background Job + Live Polling)
Proses lengkap *(Cek akun lama + Hapus PIN + Hapus Profil C di akun baru + Transfer 6 langkah Moneyball + Pasang ulang PIN)* butuh waktu **5–15 detik** dan melibatkan koneksi eksternal ke server Netflix.
- Jika dijalankan langsung di HTTP request `/public/voucher/redeem` (sinkron), browser/Cloudflare berisiko **timeout** atau user menekan tombol berkali-kali.
- **Arsitektur yang Tepat**:
  1. Endpoint redeem mengunci stok `chosenAccount` + `chosenProfile` di DB secara cepat (<200ms) dan membuat record job **`renewal_transfer_job`** berstatus `PENDING` / `PROCESSING`.
  2. Worker background di `apps/api` mengeksekusi step-by-step di luar transaksi database (seperti pola `transferNetflixProfile`), sambil memperbarui kolom `current_step` dan `status` job.
  3. Frontend (`/redeem` & `/account`) melakukan polling ringan setiap 1,5–2 detik untuk menampilkan progress bar yang rapi kepada pembeli:
     - *Menyiapkan Akun Baru...*
     - *Memeriksa & Melepas PIN Profil Lama...*
     - *Menyiapkan Slot Profil di Akun Baru...*
     - *Mentransfer Profil & Riwayat Tontonan...*
     - *Selesai! Akun Siap Dipakai.*
  4. **Bagaimana jika gagal di tengah jalan?** (mis. cookie akun lama expired / akun baru kena limit / On Hold):
     - Saldo/uang customer tetap aman karena **Akun Baru (`awina.nobu.gati@gmail.com`) sudah dialokasikan ke vouchernya**.
     - Status job menjadi `FAILED` dengan `error_message` yang jelas + notifikasi ke Admin Dashboard, dan tersedia tombol **"Coba Transfer Ulang"** (baik bagi customer untuk error sementara maupun bagi Admin setelah memperbarui cookie).

### Kritis #5: Aturan Varian (Semua Kecuali Harian) & Batas Waktu Ketat Jatuh Tempo
1. **Filter Varian Non-Harian**:
   - Baik **order lama** yang mau diperpanjang maupun **varian baru** yang dipilih saat checkout harus merupakan produk Netflix dan **bukan varian Harian** (pengecekan: nama varian tidak mengandung `harian` / `daily` dan durasi varian > 2 hari, atau ditandai eksplisit pada konfigurasi varian).
   - Varian **Harian** tetap tampil normal dengan mode **Beli Baru** saja tanpa opsi perpanjang.
2. **Batas Waktu Ketat `expired_at > NOW()` (Telat 1 Jam = Hangus Hak Perpanjang)**:
   - Di halaman `/account` dan `/product/netflix`:
     - Selama `expired_at > NOW()` (termasuk sebelum tanggal jatuh tempo, misal beli 21 Nov berlaku s/d 21 Des 14:00, diperpanjang 21 Des 13:50 masih **bisa**), tampil badge countdown mendesak:
       > *"Perpanjang & bawa profil sebelum **21 Des 14:00** (telat 1 jam saja profil lama tidak bisa ditransfer)"*
     - Begitu `NOW() >= expired_at`, order lama otomatis dianggap **kedaluwarsa** untuk perpanjangan (`eligible: false`, alasan: *"Sudah melewati jatuh tempo — silakan Beli Baru"*).
   - **Validasi Checkout & Edge Case Pembayaran Menit Terakhir**:
     - Saat membuat tagihan (`createCheckout` / `checkoutWithWallet`), backend menolak mode `RENEW_TRANSFER` jika `source_account_user.expired_at <= NOW()`.
     - Untuk checkout QRIS yang dibuat *sebelum* `expired_at`, jika terbayar (`PAID`) tepat sebelum jatuh tempo, proses transfer tetap berjalan meskipun antrean job dieksekusi beberapa detik kemudian.
3. **Perhitungan Masa Aktif Akun Baru**:
   - Karena stok akun baru punya `subscription_expiry` tetap (~7 hari Mingguan / ~27–30 hari Bulanan sejak akun dibuat), masa aktif order perpanjangan mulai dihitung saat redeem (`NOW() + variant.duration`), dan di UI checkout dijelaskan transparan masa aktif barunya.
   - *(Opsional tambahan)*: Anda tetap bisa memberi **ekstra Poin Belanja** untuk member yang perpanjang sebelum jatuh tempo sebagai insentif tambahan.

### Kritis #6: Cara Aman Menemukan Profil Baru & Pasang Ulang PIN Setelah Transfer
1. Saat `oldPin` ditemukan di Akun Lama:
   - Simpan `oldPin` terenkripsi sementara (atau di payload job yang **langsung dikosongkan (`NULL`)** begitu step `RESTORING_PIN` selesai atau job gagal final — **jangan menyimpan PIN pelanggan secara permanen di log/DB**!).
2. Setelah `transferNetflixProfileHttp` ke Akun Baru selesai:
   - Tunggu ~1,5 detik lalu panggil `fetchSimpleSetupPage(targetCookie)` / `fetchNetflixProfilesSummary(targetCookie)` pada Akun Baru.
   - Bandingkan daftar profil Akun Baru sebelum transfer vs sesudah transfer untuk mengidentifikasi **GUID profil baru** hasil transfer secara akurat (yaitu GUID non-Owner baru yang muncul setelah transfer, atau cocok dengan nama profil sumber).
   - Panggil `updateNetflixProfilePinHttp` pada GUID profil baru tersebut dengan `oldPin`.
   - Jika sukses → set `pin_restored = true` dan hapus `oldPin` sementara. Jika langkah pasang ulang PIN kebetulan gagal karena rate limit Netflix → transfer profil tetap **COMPLETED** dan halaman `/redeem` memberi info agar user memasang PIN di Netflix.

---

## 3. Ide Tambahan Biar Fitur Ini Jadi Mesin Penjualan Berulang

1. **Pengingat Menjelang Jatuh Tempo & Tombol "Perpanjang Profil Ini" 1 Klik di `/account`**:
   - Di tab **Pesanan & Ulasan** (`/account`), pada order Netflix non-Harian yang masih aktif (`expired_at > NOW()`), tampilkan countdown + tombol **"🔄 Perpanjang & Bawa Profil"** (makin disorot saat `<= 7 hari` menjelang jatuh tempo agar buyer terdorong perpanjang **sebelum telat**!).
   - Klik tombol tersebut langsung membuka `/product/netflix?renew_from=<voucher_id>` dengan mode **Perpanjang** terpilih otomatis.
2. **Alasan Psikologis (*Loss Aversion*) yang Kuat di UI Checkout**:
   - Tampilkan pesan singkat di kartu pilih mode:
     > *"Bawa riwayat tontonan, Continue Watching & My List ke akun baru! Wajib perpanjang sebelum jatuh tempo — jika telat, profil lama tidak bisa dibawa."*
3. **Auto-Restore PIN Tanpa Repot**:
   - Customer tidak perlu input ulang PIN di Netflix karena sistem otomatis menyimpan sementara, melepas sebelum transfer, dan **memasang kembali PIN yang sama** di akun baru.

---

## 4. Rancangan Teknis per Layer (Jika Disetujui untuk Dikerjakan)

### A. Database Migration (Tenant Schema)
1. Tambah kolom opsional pada `account_profile`:
   - `netflix_profile_guid VARCHAR(64) NULL`, `slot_index SMALLINT NULL` (`0` = Slot 1 Owner, `1..4` = Slot 2–5), dan `is_owner BOOLEAN NOT NULL DEFAULT FALSE` (jika belum tersinkron, fallback identifikasi Slot 1 = profile `id` terkecil per `account_id` / nama profil Owner dari `fetchSimpleSetupPage`).
2. Tambah kolom pada `voucher`:
   - `renewal_mode VARCHAR(20) NOT NULL DEFAULT 'NEW'` (`'NEW'` | `'RENEW_TRANSFER'`)
   - `renewal_source_voucher_id VARCHAR(80) NULL`
   - `renewal_source_account_id UUID NULL`
   - `renewal_source_profile_id UUID NULL`
3. Buat tabel `netflix_renewal_job`:
   - `id UUID PRIMARY KEY`
   - `voucher_id VARCHAR(80) NOT NULL UNIQUE`
   - `customer_account_id UUID NOT NULL`
   - `source_account_id UUID NOT NULL`
   - `source_profile_id UUID NOT NULL`
   - `source_profile_guid VARCHAR(64) NULL`
   - `target_account_id UUID NOT NULL`
   - `target_profile_id UUID NOT NULL`
   - `target_profile_guid VARCHAR(64) NULL`
   - `status VARCHAR(30)` (`QUEUED` | `RUNNING` | `COMPLETED` | `FAILED`)
   - `current_step VARCHAR(60)` (`ALLOCATED` | `CHECKING_SOURCE` | `REMOVING_PIN` | `PREPARING_TARGET` | `TRANSFERRING` | `RESTORING_PIN` | `DONE`)
   - `pin_removed BOOLEAN DEFAULT FALSE`
   - `pin_restored BOOLEAN DEFAULT FALSE`
   - `temp_encrypted_pin TEXT NULL` *(hanya terisi sementara jika profil lama ber-PIN; wajib di-set `NULL` segera setelah `RESTORING_PIN` selesai atau gagal final)*
   - `deleted_target_profile_name VARCHAR(120) NULL`
   - `error_message TEXT NULL`
   - `attempts INTEGER DEFAULT 0`
   - `created_at`, `updated_at`, `completed_at`

### B. Backend (`apps/api`)
1. **`StorefrontService` (`apps/api/src/modules/storefront/`)**:
   - Endpoint `GET /public/customer/netflix-renewable-orders` (butuh `CustomerAuthGuard`): mengembalikan daftar order Netflix non-Harian ter-redeem milik user yang **masih aktif (`expired_at > NOW()`)** (memuat `voucher_id`, `product_name`, `variant_name`, `account_email`, `profile_name`, `expired_at`, `eligible`, `ineligible_reason`).
   - Dukung parameter opsional pada `createCheckout` / `checkoutWithWallet` (`renewal_mode?: 'NEW' | 'RENEW_TRANSFER'`, `renewal_source_voucher_id?: string`) — validasi ketat bahwa:
     - Customer login Google,
     - Varian yang dibeli **bukan Harian**,
     - Order sumber milik `customer_account_id` yang sama, bukan Harian, dan **`expired_at > NOW()`** *(semua slot sumber boleh, baik Slot 1 Owner via Salin Profil maupun Slot 2–5 via Transfer Profil)*,
     - **Cek Ketersediaan Slot Non-Owner**: Pastikan minimal ada 1 slot **Slot 2–5 (non-Owner)** kosong pada stok akun varian tujuan (selain `renewal_source_account_id`); jika semua akun tinggal **Slot 1 (`Owner`)** saja, tolak checkout mode Perpanjang sebagai **stok Perpanjang habis** (`restock_needed`) agar tidak gagal di tengah jalan!
2. **`PublicService` (`apps/api/src/modules/public/public.service.ts`)**:
   - Di `redeemSingleVoucherInTransaction`:
     - Jika `voucher.renewal_mode === 'RENEW_TRANSFER'`:
       - Pastikan tidak memilih `chosenAccount.id === voucher.renewal_source_account_id` (akun baru harus berbeda dari akun sumber).
       - Filter kandidat `chosenProfile` **HANYA yang bukan Slot 1 / Owner** (`!profile.is_owner`, `slot_index >= 1` / bukan `account_profile` urutan pertama per akun).
       - Jika tidak ada satu pun slot non-Owner yang tersedia (meskipun masih ada Slot 1 Owner), **anggap stok habis**, lempar error + catat notifikasi agar admin segera **restock akun baru**.
     - Buat baris `netflix_renewal_job` status `QUEUED`, lalu setelah `transaction.commit()` langsung picu eksekutor async `NetflixRenewalService.processJob(tenantId, jobId)`.
   - Endpoint `GET /public/voucher/:code/renewal-status` untuk polling progres transfer di halaman `/redeem`.
3. **`NetflixRenewalService` (modul baru / bagian dari `account` + `storefront`)**:
   - Menggunakan fungsi yang **sudah tersedia** di `account.service.ts` / `netflix-http.helper.ts`:
     1. Resolusi `sourceProfileGuid` (dari DB `netflix_profile_guid` / `slot_index` / pencocokan nama pada `fetchSimpleSetupPage(sourceCookie)` — **baik `ownerGuid` untuk Salin Profil maupun `profile1Guid..profile4Guid` untuk Transfer Profil diizinkan**).
     2. Cek PIN sumber via `fetchNetflixProfilePins`; jika terkunci, simpan sementara `oldPin` (terenkripsi), lalu hapus PIN di Akun Lama via `updateNetflixProfilePin(tenantId, sourceAccountId, { profileGuid, pin: '' })`.
     3. Resolusi `targetProfileGuid` pada `targetAccountId` (`chosenProfile` yang dijamin Slot 2–5 non-Owner), cek live count via `fetchNetflixProfilesSummary(targetCookie)`. Pastikan bukan `targetSummary.ownerGuid`, simpan snapshot daftar GUID profil Akun Baru sebelum transfer (`beforeGuids`), lalu jika slot `>= 5` atau GUID slot tujuan masih aktif di Netflix, hapus spesifik slot `targetProfileGuid` via `removeNetflixProfileHttp`.
     4. Buat sesi sekunder `mintSecondaryNetflixSessionViaNftoken` pada akun sumber, lalu jalankan `transferNetflixProfileHttp(transferCookie, sourceProfileGuid, targetEmail, targetPassword)`.
     5. **Auto-Pasang Ulang PIN**: jika `oldPin` ada, tunggu ~1,5 detik, cek `fetchSimpleSetupPage(targetCookie)` / `fetchNetflixProfilesSummary(targetCookie)`, temukan GUID profil baru hasil transfer (GUID non-Owner baru yang sebelumnya tidak ada di `beforeGuids` / cocok nama profil), lalu panggil `updateNetflixProfilePinHttp` untuk memasang `oldPin` kembali! Segera hapus `temp_encrypted_pin` (`NULL`).
     6. Perbarui `account_user` lama & `account_profile` metadata (`netflix_profile_guid` baru), invalidate `netflixDetailsCache` kedua akun, dan tandai job `COMPLETED`.
   - **Per-Account Lock / Antrean Aman**: Memakai mekanisme lock & cooldown anti-spam yang sama dengan `netflixTransferInFlight` agar dua user tidak membentur API Netflix di akun yang sama dalam waktu bersamaan.

### C. Frontend Storefront (`apps/landingpage`)
1. **`apps/landingpage/src/app/product/[slug]/page.tsx` & `checkout-modal.tsx`**:
   - Jika `customer` sudah login Google & produk adalah Netflix & **varian terpilih bukan Harian** & `renewableOrders.length > 0`:
     - Tampilkan selector **"Pilih Mode Order: Beli Baru vs Perpanjang Akun Lama"** beserta dropdown/kartu pilihan akun & profil lama yang masih aktif (`expired_at > NOW()`), lengkap dengan countdown jatuh tempo.
   - Jika varian yang dipilih adalah **Harian**, sembunyikan/nonaktifkan mode perpanjang dengan keterangan singkat *"Perpanjang otomatis hanya tersedia untuk paket selain Harian"*.
2. **`apps/landingpage/src/app/redeem/page.tsx`**:
   - Jika voucher punya `renewal_job`, tampilkan kartu stepper status transfer otomatis (live polling tiap 2 detik) lengkap dengan status auto-hapus/pasang-ulang PIN & tombol coba ulang bila gagal sementara.
3. **`apps/landingpage/src/app/account/page.tsx`**:
   - Tambah tombol cepat **"Perpanjang & Bawa Profil"** pada kartu pesanan Netflix non-Harian milik member yang masih aktif (dan tampilkan badge terkunci jika sudah lewat jatuh tempo).

### D. Dashboard Admin (`apps/dashboard`)
1. **Monitor Renewal Transfer Jobs** (bisa di tab/bagian halaman Akun Netflix atau Transaksi):
   - Admin bisa melihat daftar job perpanjangan (`QUEUED` / `RUNNING` / `COMPLETED` / `FAILED`), melihat alasan gagal (misal cookie akun lama expired), dan klik **"Retry Transfer"** setelah memperbarui cookie.

---

## 5. Ringkasan Jawaban & Ketentuan Final
1. **Varian yang boleh perpanjang**: Khusus varian Netflix **Mingguan** dan **Bulanan** saja (`Harian` & `SHARING BULANAN` tidak termasuk).
2. **Batas waktu perpanjangan**: **Maksimal sebelum jam & tanggal jatuh tempo (`NOW() < expired_at`)** — lewat 1 jam otomatis tidak bisa perpanjang agar customer selalu perpanjang sebelum expired.
3. **Penanganan PIN**: PIN profil lama otomatis dilepas saat transfer lalu **otomatis dipasang ulang** dengan PIN yang sama di akun baru.
4. **Aturan Slot Sumber vs Slot Tujuan (`Owner` vs `Non-Owner`)**:
   - **Akun Lama (Sumber)**: Profil **Slot 1 (`Owner`)** tetap **bisa diperpanjang & dimigrasikan** ke akun baru via **Salin Profil** (`transferNetflixProfileHttp` sudah mendukung ini).
   - **Akun Baru (Tujuan)**: Order perpanjangan **dilarang mendapat Slot 1 (`Owner`)** (hanya boleh mendapat **Slot 2–5** agar profil default-nya bisa dihapus dulu). Jika stok tersisa di DB tinggal **Slot 1 (`Owner`)** saja, sistem menganggap **stok Perpanjang HABIS** dan meminta admin **restock akun baru terlebih dahulu** (sementara sisa Slot 1 tersebut tetap bisa dijual sebagai **Beli Baru**).
