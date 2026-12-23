# Rancangan Fitur Web Push Notification & Reminder Langganan (`notifuser.md`)

Dokumen ini merancang implementasi **Web Push Notification (PWA + VAPID Push API)** agar pelanggan yang login Google di storefront (`apps/landingpage`) bisa menerima **notifikasi langsung di System UI HP** (lock screen / notification bar, sama seperti notifikasi aplikasi native), **tanpa perlu publish aplikasi ke Play Store / App Store** dan **100% gratis** (tanpa Firebase/OneSignal berbayar).

---

## 1. Tujuan & Use-Case Utama

1. **Reminder Masa Aktif Langganan Hampir Habis (Primary):**
   - Mengingatkan user sebelum akun/langganannya jatuh tempo (misal H-1 atau H-6 jam sebelum `expired_at`).
   - Jika produk mendukung fitur **Perpanjang & Bawa Profil** (seperti Netflix Mingguan/Bulanan), tap notifikasi langsung membuka halaman perpanjangan agar customer tidak telat dan tidak kehilangan profilnya.
2. **Reminder Poin Belanja Hampir Hangus (FOMO):**
   - Mengingatkan user yang punya lot poin berdurasi (3 hari / 7 hari) sebelum hangus (misal H-24 jam / H-6 jam).
3. **Notifikasi Transaksional Real-Time (High-Value Bonus):**
   - **Pembayaran QRIS Lunas & Akun Siap:** Jika user menutup tab setelah scan QRIS, HP langsung berbunyi ketika webhook DOKU masuk.
   - **Perpanjangan / Reset Netflix Selesai:** Memberi tahu user begitu proses transfer profil otomatis `netflix_renewal_job` selesai dan akun baru sudah siap dipakai.

---

## 2. Perilaku Lintas Platform (Android vs iPhone vs Desktop)

| Platform | Syarat agar Muncul di System UI HP/PC | Catatan UX |
| --- | --- | --- |
| **Android** (Chrome, Edge, Samsung Internet, Brave) | Langsung bisa dari browser biasa cukup dengan klik **"Izinkan Notifikasi"**. | Tetap masuk ke panel notifikasi HP meskipun tab/browser sudah ditutup total. |
| **iPhone / iPad** (iOS 16.4+) | User wajib melakukan **Share → Add to Home Screen** terlebih dahulu, lalu membuka web dari ikon Home Screen tersebut dan klik izinkan. | Safari biasa tanpa *Add to Home Screen* tidak mendukung Web Push (aturan Apple). UI harus mendeteksi iOS Safari non-standalone dan menampilkan panduan 2 langkah bergambar. |
| **Desktop** (Windows / macOS Chrome, Edge, Firefox) | Langsung bisa dari browser biasa. | Muncul di Windows Action Center / macOS Notification Center. |

> **Aturan Emas Browser:** Jangan memanggil `Notification.requestPermission()` secara otomatis saat halaman baru dibuka! Browser modern akan langsung memblokir/menyembunyikan prompt-nya. Prompt izin harus dipicu oleh **klik user** pada tombol/banner kontekstual (di `/account` atau `/success` setelah checkout).

---

## 3. Arsitektur & Integrasi ke Sistem Saat Ini

Saat ini `apps/api` sudah memiliki `ExpiryReminderService` (`apps/api/src/modules/cron/expiry-reminder.service.ts`) yang berjalan setiap jam `10:00 WIB` (`@Cron('0 10 * * *')`) untuk mencari data `account_user` yang mendekati `expired_at` dan mengirim email.

Kita tidak membangun cron dari nol — cukup memperluas sistem yang sudah ada:

```text
[Cron / Event Trigger (apps/api)]
   ├─ ExpiryReminderService (Langganan H-24j / H-6j)
   ├─ PointExpiryReminderCron (Poin berdurasi H-24j)
   └─ Realtime Events (DOKU Paid / Netflix Renewal Done)
           │
           ▼
   [WebPushService] ──(VAPID E2EE Payload)──▶ [Push Service Browser (FCM / Mozilla / Apple APNs)]
                                                         │
                                                         ▼
                                               [Service Worker: public/sw.js]
                                                         │
                                                         ▼
                                          [Notifikasi Muncul di System UI HP]
                                                         │ (Tap Notification)
                                                         ▼
                                   [Buka /account atau /product/:slug?renew=VC-XXX]
```

---

## 4. Desain Database (`apps/api`)

Tambahkan tabel di schema tenant (via `STOREFRONT_DDL_STATEMENTS` dan file migration `migrations/tenant/`):

### A. `customer_push_subscription`
Menyimpan endpoint perangkat per user (1 customer bisa mendaftarkan beberapa device sekaligus, misal HP Android + Laptop).

```sql
CREATE TABLE IF NOT EXISTS "${schema}"."customer_push_subscription" (
  "id"                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE CASCADE,
  "endpoint"            TEXT NOT NULL UNIQUE,
  "p256dh"              TEXT NOT NULL,
  "auth"                TEXT NOT NULL,
  "device_label"        VARCHAR(120) NULL, -- contoh: "Chrome on Android", "PWA on iPhone"
  "user_agent"          TEXT NULL,
  "is_active"           BOOLEAN NOT NULL DEFAULT TRUE,
  "fail_count"          INTEGER NOT NULL DEFAULT 0,
  "last_success_at"     TIMESTAMP WITH TIME ZONE NULL,
  "last_used_at"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "created_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updated_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_${schema}_push_sub_customer_active"
  ON "${schema}"."customer_push_subscription" ("customer_account_id", "is_active")
  WHERE "is_active" = TRUE;
```

### B. `customer_push_log` (Anti-Duplikat & Audit Pengiriman)
Mengapa perlu log terpisah dan **tidak menumpang** di kolom `account_user.is_reminder_sent`?
- Kolom `is_reminder_sent` saat ini dipakai oleh Email Reminder jam 10:00 WIB. Jika user baru mengaktifkan Web Push siang hari atau kita ingin kirim push reminder di dua jendela waktu (misal H-1 dan H-6 jam sebelum jatuh tempo), memisahkan log push per `(notification_type, reference_id, window_key)` mencegah email & push saling memblokir atau spam.

```sql
CREATE TABLE IF NOT EXISTS "${schema}"."customer_push_log" (
  "id"                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE CASCADE,
  "notification_type"   VARCHAR(50) NOT NULL, -- 'SUBSCRIPTION_EXPIRING', 'POINTS_EXPIRING', 'RENEWAL_DONE', 'ORDER_PAID'
  "reference_id"        VARCHAR(120) NOT NULL, -- misal account_user.id / point_lot.id / voucher.id
  "window_key"          VARCHAR(40) NOT NULL DEFAULT 'DEFAULT', -- misal 'H_24', 'H_6', 'INSTANT'
  "title"               VARCHAR(160) NOT NULL,
  "body"                TEXT NOT NULL,
  "target_url"          TEXT NULL,
  "sent_count"          INTEGER NOT NULL DEFAULT 0,
  "failed_count"        INTEGER NOT NULL DEFAULT 0,
  "created_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_${schema}_push_log_idempotent"
  ON "${schema}"."customer_push_log" ("notification_type", "reference_id", "window_key");
```

### C. Kolom Preferensi di `customer_account` (Opsional / Fase 2)
```sql
ALTER TABLE "${schema}"."customer_account"
  ADD COLUMN IF NOT EXISTS "push_opt_in_expiry" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS "push_opt_in_points" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS "push_opt_in_promo" BOOLEAN NOT NULL DEFAULT FALSE;
```

---

## 5. Rancangan Backend (`apps/api`)

### A. Dependency & Environment Variables
Pasang library standar Web Push Node.js (tanpa vendor eksternal):
```bash
pnpm --filter @volvecapital/api add web-push
pnpm --filter @volvecapital/api add -D @types/web-push
```

Generate VAPID key pair sekali saja saat setup (`npx web-push generate-vapid-keys`), lalu tambahkan ke `apps/api/.env`:
```env
VAPID_SUBJECT=mailto:admin@digitalpremium.id
VAPID_PUBLIC_KEY=Bxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
VAPID_PRIVATE_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```
> **Penting:** Jika `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` belum diisi di `.env`, service berjalan dalam mode non-aktif secara aman (graceful skip) agar tidak membuat server crash saat booting.

### B. `WebPushService` (`apps/api/src/modules/storefront/web-push.service.ts`)
Tugas utama:
1. **`getPublicConfig()`:** Mengembalikan `{ enabled: boolean, vapidPublicKey: string | null }`.
2. **`upsertSubscription(tenantId, customerId, dto, userAgent)`:**
   - Menyimpan/memperbarui row di `customer_push_subscription`.
   - Jika `endpoint` yang sama sebelumnya terdaftar ke `customer_account_id` lain (misal ganti akun Google di HP yang sama), **timpa kepemilikannya** ke `customer_account_id` terbaru agar tidak nyasar ke akun lama.
3. **`removeSubscription(tenantId, customerId, endpoint)`:**
   - Menghapus/menonaktifkan subscription saat user klik matikan notif atau **Logout**.
4. **`sendToCustomer(tenantId, customerId, payload, options?)`:**
   - Jika `idempotency` diisi (`notificationType`, `referenceId`, `windowKey`), lakukan insert `ON CONFLICT DO NOTHING` ke `customer_push_log` lebih dulu untuk menjamin anti-dobel.
   - Ambil semua `customer_push_subscription` yang `is_active = TRUE`.
   - Kirim paralel dengan `webpush.sendNotification(..., { TTL: 86400, urgency: 'high' })`.
   - **Auto-Cleanup:** Jika browser push server merespons HTTP `410 Gone` atau `404 Not Found` (user sudah mencabut izin / clear data browser), langsung set `is_active = FALSE` atau hapus row tersebut. Jika error sementara (network/429), naikkan `fail_count`; nonaktifkan jika `fail_count >= 5`.

### C. Endpoint API di `StorefrontPublicController`
Semua endpoint manajemen subscription wajib memakai `@UseGuards(CustomerAuthGuard)`:

| Method | Route | Fungsi |
| --- | --- | --- |
| `GET` | `/public/customer/push/config` | Cek apakah fitur push aktif + ambil `vapidPublicKey` & status perangkat aktif milik user (opsional auth / guard). |
| `POST` | `/public/customer/push/subscribe` | Daftarkan `PushSubscription` (`endpoint`, `keys.p256dh`, `keys.auth`, `device_label`). |
| `POST` | `/public/customer/push/unsubscribe` | Hapus/cabut subscription untuk endpoint browser saat ini (dipanggil juga saat Logout). |
| `POST` | `/public/customer/push/test` | Kirim 1 notifikasi tes ke HP/browser user saat ini untuk memverifikasi notifikasi benar-benar muncul di layar HP. |

### D. Upgrade Cron Job Reminder Langganan (`ExpiryReminderService` / Cron Baru)
Di `apps/api/src/modules/cron/expiry-reminder.service.ts`:
1. **Pisahkan / Tambahkan Cron Per Jam** (`@Cron('15 * * * *')` — tiap menit ke-15) khusus untuk Web Push agar **tepat waktu** bahkan untuk langganan yang jatuh tempo di jam-jam tertentu (terutama syarat perpanjangan Netflix yang ketat harus sebelum `expired_at`).
2. **Dua Jendela Reminder Push:**
   - **Window `H_24`** (`expired_at` antara `NOW()` s/d `NOW() + 24 jam`):
     - Judul: `"⏰ Langganan {productName} habis besok!"`
     - Isi (jika eligible Perpanjang Netflix): `"Berakhir {tanggal} WIB. Tap untuk Perpanjang & Bawa Profil sebelum jatuh tempo!"`
     - Isi (produk umum): `"Masa aktif {variantName} berakhir {tanggal} WIB. Perpanjang sekarang biar tetap lancar."`
     - `url`: jika Netflix eligible renewal → `/product/{productSlug}?renew={voucherId}` (atau `/account?tab=orders`); jika tidak → `/product/{productSlug}`.
   - **Window `H_3`** (`expired_at` antara `NOW()` s/d `NOW() + 3 jam`):
     - Khusus mengingatkan terakhir kali agar customer tidak kelewatan batas waktu perpanjangan (hanya untuk varian durasi >= Mingguan atau produk yang bisa diperpanjang).
3. **Query SQL Memanfaatkan Index yang Ada:**
   - Join `account_user au` → `account a` → `product_variant pv` → `product p` → `transaction_item ti` → `voucher v`.
   - Syarat wajib: `LOWER(au.status) = 'active'`, `v.customer_account_id IS NOT NULL`, `EXISTS (SELECT 1 FROM customer_push_subscription cps WHERE cps.customer_account_id = v.customer_account_id AND cps.is_active = TRUE)`.
   - Filter sudah pernah dikirim lewat `NOT EXISTS (SELECT 1 FROM customer_push_log cpl WHERE cpl.notification_type = 'SUBSCRIPTION_EXPIRING' AND cpl.reference_id = au.id::text AND cpl.window_key = :windowKey)`.

### E. Cron & Event Tambahan (High-Impact)
1. **Reminder Poin Belanja Hangus (`POINTS_EXPIRING`):**
   - Query `point_lot` yang `status = 'ACTIVE'`, `amount_remaining > 0`, dan `expires_at BETWEEN NOW() AND NOW() + INTERVAL '24 hours'`.
   - Kirim push (1x per customer per hari via `windowKey = 'H_24_YYYY-MM-DD'`):
     - Judul: `"🪙 {totalPoints} Poin kamu hangus dalam < 24 jam!"`
     - Isi: `"Sayang kalau hangus! Pakai poinmu untuk potongan belanja sebelum masa berlaku habis."`
     - `url`: `/product`
2. **Event Real-Time Order / Pembayaran QRIS / Renewal Selesai:**
   - Saat webhook pembayaran melunasi order/voucher (`customer_account_id` ada) → kirim push `"✅ Pembayaran berhasil! Akun/Voucher {productName} sudah siap dibuka."` (`url`: `/account`).
   - Saat `NetflixRenewalService` menyelesaikan transfer profil (`COMPLETED`) → kirim push `"🎬 Perpanjang Netflix selesai! Profil {profileName} sudah pindah ke akun baru."` (`url`: `/account`).

---

## 6. Rancangan Frontend & PWA (`apps/landingpage`)

### A. PWA Manifest Dinamis (`apps/landingpage/src/app/manifest.ts`)
Menggunakan Next.js App Router Metadata Route (`manifest.ts`) agar nama toko, short name, warna tema, dan ikon otomatis mengambil pengaturan tenant dari `fetchServerSettings()`:
- `display: "standalone"` (wajib agar di iPhone/iOS bisa di-Add to Home Screen dan menerima Web Push).
- `start_url: "/account"` atau `"/"`.
- `icons`: gunakan favicon/logo tenant ukuran minimal `192x192` dan `512x512` (fallback ke ikon default `/icon-192.png`, `/icon-512.png` di `public/`).

> **Catatan iOS & Android Icon:** Web Push & PWA di iOS/Android membutuhkan ikon PNG asli (bukan hanya `.svg` atau `.ico`) berukuran `192x192` dan `512x512` agar badge/ikon notifikasi tampil tajam.

### B. Service Worker (`apps/landingpage/public/sw.js`)
Menangani dua event inti secara ringan (tanpa cache agresif yang berisiko membuat halaman Next.js stale):
1. **`self.addEventListener('push', (event) => ...)`:**
   - Parse payload JSON `{ title, body, icon, badge, url, tag }`.
   - Panggil `self.registration.showNotification(title, { body, icon, badge, tag, renotify: true, data: { url } })`.
2. **`self.addEventListener('notificationclick', (event) => ...)`:**
   - Tutup notifikasi (`event.notification.close()`).
   - Cek apakah sudah ada tab website terbuka (`clients.matchAll({ type: 'window', includeUncontrolled: true })`); jika ada, navigasi ke `targetUrl` dan `.focus()`, jika belum ada, panggil `clients.openWindow(targetUrl)`.

### C. Header Anti-Cache di `apps/landingpage/next.config.ts`
Tambahkan `headers()` untuk `/sw.js`:
```ts
async headers() {
  return [
    {
      source: '/sw.js',
      headers: [
        { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
        { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
      ],
    },
  ];
}
```

### D. Hook & UI Opt-In (`usePushNotifications` + `/account`)
Buat hook `apps/landingpage/src/hooks/use-push-notifications.ts`:
- Deteksi dukungan browser (`'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window`).
- Deteksi khusus **iOS non-standalone** (`/iPad|iPhone|iPod/.test(ua)` dan `!window.matchMedia('(display-mode: standalone)').matches`): kembalikan status `NEEDS_IOS_INSTALL` supaya UI tidak menampilkan tombol error, melainkan instruksi singkat:
  > *"Pengguna iPhone: Tap tombol **Share (kotak panah atas)** di Safari → pilih **Add to Home Screen**, lalu buka dari ikon baru tersebut untuk mengaktifkan notifikasi."*
- State lain: `UNSUPPORTED`, `DEFAULT` (belum aktif), `GRANTED_SUBSCRIBED` (aktif di perangkat ini), `DENIED` (diblokir di pengaturan browser — tampilkan panduan buka gembok URL untuk mengizinkan ulang).

**Penempatan UI agar konversi tinggi namun tidak mengganggu:**
1. **Banner Halus di `/account` (Tab Pesanan & Ulasan + Tab Profil):**
   - Tampil hanya jika user sudah login Google dan perangkat saat ini belum subscribe.
   - Copy sederhana:
     - Judul: `"🔔 Aktifkan Pengingat di HP"`
     - Subjudul: `"Dapatkan notifikasi langsung di HP sebelum langganan habis & poin hangus (gratis, tanpa install app)."`
     - Tombol utama: `"Aktifkan Sekarang"` + tombol kecil `"Nanti saja"` (simpan dismiss di `localStorage` selama 7 hari).
2. **Card Opsional di `/success` (Halaman Order Berhasil / Top Up):**
   - Momen terbaik user sedang peduli dengan pesanannya: *"Mau diingatkan di layar HP sebelum masa aktif habis? [Aktifkan Notifikasi]"*.
3. **Panel Kontrol di `/account` (Tab Profil & WhatsApp):**
   - Toggle ON/OFF notifikasi untuk perangkat ini.
   - Tombol **"Kirim Tes Notifikasi ke HP Ini"** (memanggil `POST /public/customer/push/test`) supaya user langsung merasakan notifikasi muncul di layar HP-nya.
4. **Integrasi Logout (`use-customer-auth.tsx`):**
   - Sebelum hapus JWT customer saat user klik **Keluar**, panggil `unsubscribe()` + `POST /public/customer/push/unsubscribe` secara *best-effort* agar perangkat tersebut berhenti menerima notifikasi akun yang baru keluar.

---

## 7. Keamanan & Privasi Payload

1. **Jangan pernah kirim data sensitif di teks notifikasi:**
   - Isi notifikasi muncul di **Lock Screen HP**. Jangan mencantumkan email akun Netflix, password, PIN profil, atau kode voucher rahasia di `title` atau `body` push! Cukup tampilkan nama produk, sisa waktu, dan link aksi ke `/account`.
2. **Binding ketat ke `customer_account_id`:**
   - Endpoint subscribe/unsubscribe/test wajib melewati `CustomerAuthGuard` sehingga user tidak bisa mendaftarkan atau memicu push ke akun orang lain.
3. **Rate Limit pada Endpoint `/push/test`:**
   - Pasang `@RateLimit({ limit: 5, windowSeconds: 60 })` agar endpoint tes tidak disalahgunakan.

---

## 8. Rencana Bertahap (Checklist Implementasi)

- [ ] **Tahap 1 — Database & Backend Core (`apps/api`)**
  - Pasang `web-push` + tambahkan env `VAPID_*` di `.env.example`.
  - Tambah DDL `customer_push_subscription` & `customer_push_log` di `storefront-schema.sql.ts` dan file migration tenant baru.
  - Buat `WebPushService` dan endpoint `/public/customer/push/*` di `StorefrontPublicController`.
- [ ] **Tahap 2 — Frontend PWA & Opt-In (`apps/landingpage`)**
  - Tambah ikon PWA `192x192` & `512x512`, `src/app/manifest.ts`, `public/sw.js`, dan header `/sw.js` di `next.config.ts`.
  - Buat hook `use-push-notifications.ts`, banner opt-in + kontrol tes notif di `/account` & `/success`, serta auto-unbind saat logout.
- [ ] **Tahap 3 — Cron Reminder & Event Real-Time (`apps/api`)**
  - Tambah cron Web Push per jam di `ExpiryReminderService` (jendela `H_24` & `H_3`) + link langsung ke mode perpanjang Netflix jika eligible.
  - Tambah cron reminder poin belanja hampir hangus (`POINTS_EXPIRING`).
  - Sambungkan trigger notifikasi instan saat order lunas & saat `netflix_renewal_job` selesai.
- [ ] **Tahap 4 — Verifikasi End-to-End**
  - Tes di **Chrome Android** (pastikan notifikasi muncul saat tab Chrome ditutup dan tap membuka `/account` / `/product/:slug?renew=...`).
  - Tes di **Safari iOS** setelah *Add to Home Screen*.
  - Tes simulasi `410 Gone` untuk memastikan subscription basi terhapus otomatis.
