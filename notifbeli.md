# Konsep Fitur Live Purchase Notification ("Social Proof" Pembelian Terkini)

Dokumen ini berisi konsep desain, psikologi konversi, serta rancangan teknis implementasi **Notifikasi Pembelian Real-Time** (*Live Sales Pop / Social Proof Toast*) pada `apps/landingpage`, yang terhubung langsung dengan data transaksi nyata di backend (`apps/api`) dan pengaturan di `apps/dashboard`.

---

## 1. Tujuan & Psikologi Konversi (FOMO)

Saat pengunjung baru membuka website, sering kali mereka ragu atau menunda checkout. Dengan menampilkan notifikasi kecil berisi aktivitas pembelian nyata dari pelanggan lain, pengunjung merasakan 3 efek psikologis:
1. **Social Proof (Kepercayaan Instan):** Melihat ada pelanggan lain yang baru saja sukses membeli membuat pengunjung yakin toko aktif, aman, dan proses otomatisnya berjalan.
2. **Urgency & Scarcity (Takut Kalah Cepat):** Ketika muncul notif bahwa varian populer (atau item Flash Sale) baru saja dibeli dan stok/kuotanya menipis, pengunjung terdorong untuk segera checkout sebelum kehabisan.
3. **Discovery (Menemukan Produk Laris):** Pengunjung yang bingung mau beli apa langsung tahu produk & varian mana yang sedang paling banyak diburu, lalu bisa klik notifnya untuk langsung menuju produk tersebut.

---

## 2. Konsep Tampilan & Pengalaman Pengguna (UX)

### A. Format Pesan Notifikasi
Hindari kalimat yang terlalu panjang. Gunakan format 2–3 baris yang padat dan mudah dibaca sekilas:

- **Pembelian Varian Reguler:**
  > **Gilang P.** baru saja membeli
  > **Netflix - Harian**
  > *2 menit yang lalu • Sisa stok 4 lagi*

- **Pembelian Paket Bundle:**
  > **Rizky A.** baru saja membeli
  > **Paket Drama Asia Lengkap** *(Bundle)*
  > *Baru saja • Lebih hemat!*

- **Pembelian dari Flash Sale (Urgency Maksimal):**
  > ⚡ **Siti N.** baru saja mengamankan Flash Sale
  > **Netflix - Mingguan**
  > *Baru saja • Tersisa 1 kuota lagi!*

- **Opsional: Pembelian dari Shopee / Channel Lain:**
  > **Pembeli Shopee** baru saja membeli
  > **CapCut - 7 Hari**
  > *5 menit yang lalu*

### B. Interaksi & Navigasi
- **Clickable Toast:** Jika pengunjung mengklik kartu notifikasi, arahkan langsung ke `/product/{product_slug}?variant={variant_id}` (atau `/product` jika bundle), sehingga rasa FOMO langsung tersalur ke halaman checkout.
- **Tombol Tutup (`X`):** Pengunjung yang merasa terganggu bisa menekan tombol **`X`** di pojok notif; status dismiss disimpan di `sessionStorage` sehingga notif tidak muncul lagi selama sesi tab tersebut.
- **Pause on Hover:** Saat kursor diarahkan ke kartu notif (di desktop), timer auto-hide berhenti sementara agar pengunjung sempat membaca atau mengklik.

### C. Ritme Kemunculan (Anti-Spam)
Agar tidak terasa agresif atau mengganggu pembacaan:
1. **Initial Delay:** Tunggu **4–6 detik** setelah halaman terbuka (dan tunggu sampai Popup Flash Sale ditutup/tidak aktif).
2. **Durasi Tampil:** Muncul dengan animasi halus (*slide-in*) selama **5 detik**.
3. **Jeda Antar Notif:** Hilang selama **10–15 detik**, lalu munculkan item pembelian berikutnya secara bergiliran (*carousel queue*).
4. **Auto-Pause Saat Sibuk:** Otomatis disembunyikan jika:
   - Modal **Flash Sale Popup** sedang terbuka.
   - Modal **Checkout** / **Bundle Checkout** / **QRIS** sedang terbuka.
   - Pengunjung berada di halaman `/success`, `/redeem`, atau `/l/`.

### D. Penempatan Posisi yang Aman (Tidak Bertabrakan UI Lain)
Di `apps/landingpage` saat ini sudah ada elemen melayang lain:
- Kanan bawah (`right-8 bottom-8`): **WhatsApp Floating**.
- Kiri bawah (`bottom-6 left-4 md:left-6`): **Mini Pill Flash Sale** (saat popup Flash Sale ditutup).
- Mobile bottom bar di `/product/[slug]`: tombol sticky **`Lanjutkan Pembayaran`** (`bottom-0`).

Oleh karena itu, posisi terbaik untuk **Live Purchase Notification** adalah:
- **Desktop (`md:` ke atas):** **Kiri bawah** (`left-6 bottom-6`), dan otomatis bergeser naik ke `bottom-20 left-6` apabila Mini Pill Flash Sale sedang tampil di kiri bawah.
- **Mobile (`< md`):** **Atas layar tepat di bawah Navbar** (`top-20 left-3 right-3` atau `bottom-24 left-3` kecuali di `/product/[slug]`). Opsi `top-20` di mobile paling aman karena tidak pernah menutupi tombol beli di bawah maupun tombol WhatsApp.

---

## 3. Keamanan & Privasi Data Customer

Data pembeli tidak boleh diekspos mentah ke publik. Lakukan **sanitasi nama** di sisi backend (`PublicService`) sebelum dikirim ke API publik:
- **Jangan pernah kirim** `buyer_email`, `buyer_whatsapp`, `payment_id`, atau kode voucher di response API.
- **Mode Masking Nama** (bisa dipilih di Dashboard):
  1. **Nama Depan + Inisial (Disarankan):** `"Gilang Pratama"` → **`Gilang P.`**, `"Budi"` → **`Budi`** (atau **`Bu***`** jika hanya 1 kata pendek).
  2. **Sensor Bintang:** `"Gilang Pratama"` → **`Gi***g P***`**.
  3. **Anonim Total:** **`Customer Terverifikasi`** / **`Pembeli Baru`**.
- **Panjang Waktu Data:** Ambil transaksi yang benar-benar sukses (`PAID`) dalam **24 jam terakhir** (atau minimal 10–15 transaksi sukses terbaru) dengan format waktu relatif (*"Baru saja"*, *"3 menit lalu"*, *"1 jam lalu"*). Jika data terlalu lama (> 24–72 jam), jangan tampilkan teks waktu yang basi (cukup *"Baru-baru ini"* atau filter sesuai konfigurasi *freshness*).

---

## 4. Sumber Data Nyata di Database Tenant

Berdasarkan struktur tabel yang sudah ada di `apps/api`, data pembelian asli bisa diambil dari 3 sumber (tanpa membuat tabel baru):

1. **`voucher` (Web / Landing Reguler & Flash Sale)**
   - Kondisi: `payment_status = 'PAID'` dan `bundle_order_id IS NULL`.
   - Join ke `product_variant` → `product` untuk mendapatkan `product_name`, `product_slug`, `variant_name`, plus `flash_sale_item_id` untuk deteksi label Flash Sale.
   - Ambil `buyer_name`, `updated_at` / `created_at`.

2. **`bundle_order` (Pembelian Paket Bundle)**
   - Kondisi: `payment_status = 'PAID'`.
   - Join ke `product_bundle` untuk mendapatkan `bundle.name`, `bundle.slug`, plus `flash_sale_item_id`.

3. **`transaction` + `transaction_item` (Opsional: Penjualan Shopee / Bot / Manual)**
   - Sangat berguna jika toko juga ramai order dari **Shopee** atau channel lain di luar web (`platform != 'landing'`), sehingga pengunjung web tetap melihat keramaian transaksi asli secara konsisten.
   - Bisa di-toggle ON/OFF dari Dashboard admin agar pemilik toko bebas menentukan apakah notif hanya dari order website atau mencakup semua channel.

---

## 5. Rancangan Teknis Implementasi

### A. Backend (`apps/api`)
1. **Endpoint Publik Baru di `PublicController` (`apps/api/src/modules/public/public.controller.ts`)**
   - `GET /public/recent-purchases`
   - Header `Cache-Control: no-store, no-cache, must-revalidate` (atau cache in-memory ringan 10 detik per tenant agar tetap hemat query DB saat traffic ramai).
   - Response JSON (hanya field aman tanpa PII):
     ```json
     [
       {
         "id": "v_12345",
         "display_name": "Gilang P.",
         "source": "landing",
         "item_type": "VARIANT",
         "product_name": "Netflix",
         "variant_name": "Harian",
         "product_slug": "netflix",
         "variant_id": "12",
         "is_flash_sale": true,
         "remaining_stock": 3,
         "purchased_at": "2026-12-16T14:35:00.000Z"
       }
     ]
     ```
2. **Query di `PublicService` (`apps/api/src/modules/public/public.service.ts`)**
   - Baca pengaturan tenant dari `tenant_setting` (tanpa perlu migrasi tabel baru):
     - `PURCHASE_NOTIF_ENABLED` (`'true'` / `'false'`, default `'true'`)
     - `PURCHASE_NOTIF_INCLUDE_MARKETPLACE` (`'true'` / `'false'`, default `'true'`)
     - `PURCHASE_NOTIF_MASK_MODE` (`'INITIAL'` | `'ASTERISK'` | `'ANONYMOUS'`, default `'INITIAL'`)
   - Jika `PURCHASE_NOTIF_ENABLED === 'false'`, langsung kembalikan `{ enabled: false, items: [] }`.
   - Gabungkan `voucher` (`PAID`), `bundle_order` (`PAID`), dan (jika diaktifkan) `transaction` (`platform != 'landing'`), urutkan dari terbaru (`ORDER BY purchased_at DESC`), ambil maksimal **15 item**.
   - Lampirkan info `remaining_stock` jika stok varian ≤ `5` agar notif bisa memicu urgensi tambahan (*"Sisa stok tinggal 3!"*).
   - Helper terpisah `maskBuyerName(rawName, mode)` dengan unit test Jest.

### B. Dashboard Admin (`apps/dashboard`)
Tambahkan bagian pengaturan **"Notifikasi Pembelian Live (Social Proof)"** di halaman **Pengaturan / Settings** (menggunakan `tenant_setting` yang sudah ada):
- **Toggle Aktifkan Notif Pembelian di Landing Page** (`ON / OFF`).
- **Toggle Sertakan Order Marketplace / Shopee** (`ON / OFF`) — biar notif tetap ramai walau transaksi datang dari Shopee.
- **Pilihan Format Sensor Nama Pembeli** (`Gilang P.` / `Gi***g` / `Anonim`).
- **Interval Jeda Kemunculan** (misal pilihan: `10 detik`, `15 detik`, `25 detik`).
- **Live Preview Kartu Notif** langsung di halaman Settings agar admin bisa melihat tampilannya sebelum disimpan.

### C. Landing Page (`apps/landingpage`)
1. **Hook `useRecentPurchases(tenantId)`** (`apps/landingpage/src/hooks/use-recent-purchases.ts`)
   - Fetch `GET /public/recent-purchases` saat halaman dibuka, plus `refetchInterval: 45_000` (45 detik) agar pembeli yang benar-benar baru membayar di detik-detik terakhir otomatis masuk ke antrean notif tanpa reload halaman.
2. **Komponen `<LivePurchaseNotification />`** (`apps/landingpage/src/components/live-purchase-notification.tsx`)
   - Memakai `mounted` hydration guard (wajib di Next.js agar bebas hydration mismatch).
   - Mengelola timer rotasi item, tombol `X` (`sessionStorage`), *hover pause*, dan auto-hide saat modal Flash Sale/Checkout terbuka atau pada route `/success`, `/redeem`, `/l/`.
   - Dipasang di `apps/landingpage/src/app/layout.tsx` di dalam `<Providers>` bersama `<WhatsAppFloating />` dan `<FlashSalePopup />`.

---

## 6. Opsi Pengembangan Lanjutan (Opsional / Fase 2)

Jika nanti traffic sudah sangat tinggi dan ingin notifikasi benar-benar muncul **di detik yang sama (0 detik delay)** saat webhook DOKU menerima pembayaran `PAID`:
- Memanfaatkan `SocketGateway` (`apps/api/src/modules/socket/socket.gateway.ts`) untuk memancarkan event WebSocket `purchase-completed` (payload tersanitasi) ke pengunjung yang sedang online di tenant tersebut.
- Untuk fase awal, **HTTP polling tiap 45 detik + queue rotasi 15 pembeli terbaru** sudah cukup instan, jauh lebih ringan di server, dan tidak membebani koneksi WebSocket publik.

---

## 7. Ringkasan Checklist Pengerjaan (Jika Disetujui)

1. Tambah helper sanitasi nama & unit test di `apps/api/src/modules/public/`.
2. Tambah endpoint `GET /public/recent-purchases` di `PublicController` + `PublicService`.
3. Tambah section pengaturan **Notif Pembelian Live** di Dashboard Settings (`tenant_setting`).
4. Buat hook `useRecentPurchases` dan komponen `<LivePurchaseNotification />` di `apps/landingpage` lalu pasang di `layout.tsx`.
5. Verifikasi typecheck/build (`api`, `dashboard`, `landingpage`) dan test tampilan desktop + mobile.
