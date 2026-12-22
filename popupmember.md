# Rencana Implementasi & Ide: Popup Ajakan Gabung Member (`MemberInvitePopup`)

Dokumen ini merancang alur, arsitektur teknis, dan ide optimasi konversi (*Conversion Rate Optimization*) untuk **Popup Utama Ajakan Member Google** yang terkoordinasi rapi dengan **Popup Flash Sale** (`FlashSalePopup`).

---

## 1. Alur Logika Utama (Anti Tabrakan Popup)

Saat ini di [layout.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/app/layout.tsx), `FlashSalePopup` langsung terbuka otomatis `450ms` setelah halaman dimuat. Jika kita menambahkan popup baru tanpa koordinator, dua popup akan muncul bertumpuk dan mengganggu pembeli.

Dengan mekanisme **Priority Gate (Gerbang Prioritas)**:

```text
Pengunjung membuka website
        │
        ▼
Cek Halaman (bukan /success, /redeem, /l/, /auth/callback, /account)
        │
        ▼
Tunggu `useCustomerAuth().isLoading === false`  ← Penting! Agar user login tidak kena kedipan popup
        │
        ├──► SUDAH LOGIN (`customer !== null`)
        │        └─► Popup Member TIDAK MUNCUL
        │            └─► Langsung izinkan FlashSalePopup (jika ada promo aktif & belum di-dismiss)
        │
        └──► BELUM LOGIN / GUEST (`customer === null`)
                 │
                 ├──► Sudah klik "Gamau diskon..." di sesi/cooldown ini?
                 │        └─► YA  → Popup Member skip → Izinkan FlashSalePopup tampil
                 │        └─► BELUM → TAMPILKAN `MemberInvitePopup` (POPUP UTAMA)
                 │                     │
                 │                     ├──► Klik "Masuk Google & Klaim Diskon"
                 │                     │        └─► Redirect OAuth Google (`returnPath` ke halaman saat ini)
                 │                     │        └─► Setelah balik & login → Popup Member tidak muncul lagi
                 │                     │
                 │                     └──► Klik "Gamau diskon, saya mau order sebagai tamu aja"
                 │                              └─► Tutup `MemberInvitePopup` + simpan penanda
                 │                              └─► Trigger jeda 350ms → MUNCULKAN `FlashSalePopup`
```

---

## 2. Mengapa Popup Ini Akan Efektif? (Jual Benefit Nyata yang Sudah Ada)

Alih-alih ajakan generik *"Daftar sekarang"*, popup langsung menyorot **benefit riil** yang memang sudah berjalan di sistem Anda saat ini:

1. **Bonus Top Up Pertama +20% Poin Belanja Lifetime** *(hingga 50.000 Poin, dinamis mengikuti setting Dashboard `STOREFRONT_TOPUP_BONUS_CONFIG`)*.
2. **Diskon Member Otomatis Semua Produk** *(Naik level dari Reguler → Prioritas → Solitaire tanpa kode promo manual)*.
3. **Review-to-Earn hingga 3x Poin + Ekstra +500 Poin Ulasan Pertama** *(1 Poin = Rp 1 potongan belanja)*.
4. **Bayar 0 Detik pakai Saldo Dompet & Riwayat Voucher Tersimpan Otomatis** *(tidak takut lupa kode voucher atau salah ketik email)*.

---

## 3. Desain Tampilan & Copywriting Popup

### Struktur Kartu Modal (`MemberInvitePopup`)
- **Badge Atas**: `KHUSUS MEMBER GOOGLE • GRATIS 3 DETIK`
- **Headline**: `Jangan Checkout Harga Normal! Gabung Member & Nikmati Diskon Otomatis`
- **Sub-headline**: `Masuk 1 klik pakai akun Google Anda untuk membuka semua keuntungan member:`
- **List 3–4 Poin Benefit Ringkas** (ikon berwarna + teks jelas):
  - **Bonus Top Up Pertama +20% Poin Lifetime** (1 Poin = Rp 1)
  - **Diskon Otomatis Naik Level** (Prioritas 1% & Solitaire 2% di semua produk)
  - **Bonus Ulasan hingga 3x Poin** + ekstra **+500 Poin** ulasan pertama
  - **Riwayat Order & Voucher Aman** tersinkronisasi otomatis
- **Tombol Utama (Primary CTA — mencolok, besar)**:
  `Masuk Google & Dapatkan Diskon` (pakai `GoogleLoginButton` yang redirect balik ke halaman yang sedang dilihat pengunjung).
- **Tombol Penolakan (Secondary Action — sesuai permintaan)**:
  `Gamau diskon, saya mau order sebagai tamu aja`
  *(Gaya link/ghost button di bawah CTA utama, tetap mudah diklik di HP maupun desktop, tanpa tombol `X` yang membingungkan—atau tombol `X` dianggap sama dengan menolak agar alur tetap berlanjut ke Flash Sale).*

---

## 4. Ide Menarik Tambahan (Supaya Konversi Maksimal & Tidak Mengganggu)

1. **Cegah "Flash" Popup untuk Member yang Sudah Login (`authLoading` Guard)**
   Saat halaman baru dibuka/di-refresh, `useCustomerAuth` butuh beberapa ratus milidetik untuk memvalidasi sesi token/cookie. `MemberInvitePopup` **wajib menunggu `isLoading === false`** sebelum memutuskan tampil. Dengan begitu, member yang sudah login tidak akan pernah melihat popup muncul lalu hilang tiba-tiba.

2. **Tampilkan Benefit Secara Dinamis (Bukan Teks Statis)**
   Ambil ringkasan dari API publik yang sudah ada / endpoint setting publik agar kalau admin mengubah bonus top up (misal dari 20% jadi 30%) atau diskon level (misal Solitaire jadi 5%) di Dashboard, teks di popup otomatis menyesuaikan tanpa perlu ubah kode frontend.

3. **Smart Cooldown (Tidak Meneror Pengunjung dalam Hari yang Sama)**
   Simpan status klik `"Gamau diskon, saya mau order sebagai tamu aja"` tidak hanya di `sessionStorage`, tapi opsional juga di `localStorage` dengan timestamp cooldown (misalnya **12 jam** atau **1x per sesi browser**, bisa dipilih dari Dashboard). Jadi pengunjung yang sedang bolak-balik melihat halaman produk dalam waktu berdekatan tidak merasa terganggu, sementara besoknya saat berkunjung lagi dia tetap diajak kembali.

4. **Integrasi Mulus dengan `FlashSalePopup`**
   - Selama `MemberInvitePopup` masih terbuka (atau menunggu giliran muncul), `FlashSalePopup` menahan diri (`awaitingMemberGate`).
   - Begitu guest menekan `"Gamau diskon, saya mau order sebagai tamu aja"`, `MemberInvitePopup` langsung dispatch event internal (misal `window.dispatchEvent(new CustomEvent('storefront:member-invite-resolved'))`).
   - `FlashSalePopup` menangkap event tersebut, menunggu `350ms` agar animasi tutup selesai rapi, lalu memunculkan popup Flash Sale!
   - Jika suatu saat admin tidak mengaktifkan Flash Sale, maka setelah klik tombol penolakan pengunjung langsung bebas menjelajahi website.

5. **Kontrol Penuh dari Dashboard Admin (`Pengaturan Toko`) — Opsional**
   Menambahkan kartu **Popup Ajakan Member** di `apps/dashboard/src/routes/dashboard/setting/index.tsx` (`STOREFRONT_MEMBER_POPUP_CONFIG`) berisi:
   - Toggle **Aktif / Nonaktif** popup
   - **Delay Muncul (detik)** (default `0.6` detik)
   - **Cooldown Tampil Ulang (jam)** (`0` = per sesi tab saja, `12` / `24` = tampil ulang setelah X jam)
   - Custom **Judul Popup** & **Teks Tombol Penolakan** (default: `"Gamau diskon, saya mau order sebagai tamu aja"`)

6. **Jaga Performa & Halaman Sensitif**
   Popup otomatis **tidak muncul** di halaman berikut agar tidak mengganggu alur penting:
   - `/auth/callback` (sedang memproses login Google)
   - `/success` (baru selesai bayar)
   - `/redeem` (sedang klaim voucher)
   - `/l/` (shortlink redirect)
   - `/account` (sudah punya tampilan ajakan login Google khusus)

7. **Tracking Efektivitas (Analytics Ringan)**
   Opsional: hitung metrik sederhana (berapa pengunjung melihat popup, berapa yang klik `Masuk Google`, berapa yang memilih `Order sebagai tamu`) sehingga owner bisa mengevaluasi tingkat konversi popup.

---

## 5. Rencana Implementasi Teknis (Jika Disetujui untuk Dikerjakan)

| Area | File Target | Perubahan yang Dilakukan |
| :--- | :--- | :--- |
| **Koordinasi State / Gate** | `apps/landingpage/src/hooks/use-popup-gate.ts` *(baru)* atau `providers.tsx` | Menyimpan status apakah `MemberInvitePopup` masih harus tampil (`pending` / `resolved`), membaca `customer` + `isLoading` + `authConfig.google_enabled` + `sessionStorage`/`localStorage`. |
| **Komponen Popup Member** | `apps/landingpage/src/components/member-invite-popup.tsx` *(baru)* | Modal animasi Framer Motion responsif HP & desktop (dark/light mode friendly), menampilkan benefit dinamis, CTA `GoogleLoginButton`, dan tombol `"Gamau diskon, saya mau order sebagai tamu aja"`. |
| **Koordinasi Flash Sale** | [flash-sale-popup.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/flash-sale-popup.tsx) | Menunda pembukaan `FlashSalePopup` sampai `memberGateResolved === true` (baik karena sudah login, sudah pernah dismiss di sesi ini, atau baru saja klik tombol penolakan). |
| **Mount Global** | [layout.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/app/layout.tsx) | Memasang `<MemberInvitePopup />` tepat di atas `<FlashSalePopup />`. |
| **Config Backend & Dashboard** *(opsional)* | [storefront.service.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/storefront/storefront.service.ts), [setting/index.tsx](file:///d:/coding/Digitalpremium-app/apps/dashboard/src/routes/dashboard/setting/index.tsx) | Mengembalikan config popup member & ringkasan benefit di `/public/customer/auth/config` + form edit di Dashboard Setting. |

---

## 6. Skenario Uji Setelah Implementasi
1. **Guest pertama kali buka website** (belum login, ada Flash Sale aktif) → hanya `MemberInvitePopup` yang muncul lebih dulu, `FlashSalePopup` belum muncul.
2. **Guest klik `"Gamau diskon, saya mau order sebagai tamu aja"`** → `MemberInvitePopup` menutup, jeda ~350ms lalu `FlashSalePopup` muncul.
3. **Refresh halaman oleh guest yang sama** → `MemberInvitePopup` tidak muncul lagi selama sesi/cooldown aktif.
4. **Guest klik tombol Masuk Google & selesai login** → diarahkan balik ke website; pada kunjungan & refresh berikutnya `MemberInvitePopup` tidak pernah muncul selama masih login.
5. **Buka halaman `/success` atau `/redeem` dalam kondisi belum login** → `MemberInvitePopup` tidak muncul mengganggu halaman transaksi.
