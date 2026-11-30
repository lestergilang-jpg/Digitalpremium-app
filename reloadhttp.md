# Blueprint Implementasi: "Reload via HTTP" di Card Akun Netflix (Dengan Notifikasi Top-Up Billing)

Dokumen ini merangkum analisis temuan dari [`reload2-study.md`](./reload2-study.md) serta arsitektur implementasi fitur **"Reload via HTTP"** di menu titik tiga Card Akun Dashboard (`apps/dashboard` + `apps/api`) — **tanpa browser/Playwright**, sekaligus terintegrasi penuh dengan sistem **Notifikasi Konfirmasi Top-Up Billing** yang sudah ada (`PendingTopupNotification` & `StockNotification`).

---

## 1. Analisis Temuan `reload2-study.md`

### A. Mengapa Reload via HTTP Sangat Layak Diintegrasikan
1. **Tidak Ada Langkah Eksternal DANA/QR/OAuth:**
   - Di kedua HAR independen (2 akun berbeda: DANA `62-877****9807` dan `62-838****2799`), pembayaran reload diproses **100% server-side** memakai metode bayar DANA tersimpan di akun.
2. **Alur Reproduktif Antar Akun (15 Langkah Terpetakan):**
   - Struktur GraphQL CLCS, urutan layar, panjang `serverState`, `testId` tombol (`cta-plan-selection`, `cta-button`, `cta-confirm`), hingga pola polling identik antar akun.
3. **Bentuk Submit & Polling Sudah Terkonfirmasi Persis:**
   - Klik **"Mulai Keanggotaan"** = `POST /graphql` (`CLCSScreenUpdate`, pqid `2acce0b3-6b27-4c5c-b3e1-79d35192cc6a`) dengan:
     - `inputFields: [{"name": "iAgree", "value": {"booleanValue": true}}]`
     - `serverScreenUpdate`: blob `cta-confirm` dari **layar konfirmasi LIVE [273]** (BUKAN dari preload [267]!)
     - `x-netflix.request.client.context`: `{"appView":"orderConfirmation","action":"Submitted","appstate":"foreground"}`
   - Responsnya adalah `CLCSPollForScreenUpdate` → loop polling tiap ~1.25 detik (dengan `serverState` sama, `inputFields: []`, tanpa `"action"` di `client.context`) sampai muncul `CLCSOpenWebView` dengan uri `/simpleSetup/orderfinal`.
   - Verifikasi akhir: `GET /simpleSetup/orderfinal` (`CURRENT_MEMBER` + `signupOrderId`) + `OrderFinalSignupChargeDecline` (`signupChargeDeclineReason: null`) + `GET /settings/{GUID}` (sudah kita punya di `netflix-http.helper.ts`!).
4. **Cocok Sempurna dengan Mekanisme Top-Up Volvecapital:**
   - Kita dapat **menghentikan rantai tepat di Langkah 9 (Layar Konfirmasi LIVE [273], sebelum Langkah 10 "Mulai Keanggotaan")**, lalu mendaftarkan akun ke `pendingTopupStore`!
   - Artinya: notifikasi merah **"KONFIRMASI PEMBAYARAN NETFLIX"** (di kanan atas layar & lonceng notifikasi) langsung muncul dengan nomor billing (`DANA 0821xxx` + tombol salin angka) — **persis sama seperti saat reload lewat bot**!
   - Begitu admin selesai top up saldo DANA lalu klik **"Saya Sudah Bayar"**, backend langsung mengeksekusi Langkah 10–15 dalam ~5–8 detik!

### B. ✅ Semua 6 `persistedQuery.id` & `variables` Sudah Terverifikasi 100% dari `netflix reload2.har`

Dari ekstraksi langsung `netflix_reload2.rar` (`362 entri`), seluruh 6 operasi GraphQL beserta `variables` & struktur `componentTree` sudah terkonfirmasi 100% (semua memakai `version: 102`):

| # | Operasi | `extensions.persistedQuery.id` | Struktur `variables` |
|---|---|---|---|
| 1 | `cancelAccount` | `f3d674ce-5014-4be1-8e00-c0c9e5730be8` | `{"immediateCancellation":false,"withRefund":false,"emailOffersConsent":"NOT_OPTED_IN","cancelReason":"CUSTOMER_REQUEST","intent":"CANCEL_MEMBERSHIP"}` |
| 2 | `CLCSHellfireOperation` | `c77fc3ad-75f5-43e6-b591-12db4e51a9f0` | `{"serverState":"<480 char dari /id/>","variables":"{}","growthAction":"CONTINUE","operationName":"landingPageRegistrationNavigation","pqid":"8ac2d6d6-1f55-41b2-9079-7686ba154c43","format":"HTML","imageFormat":"PNG","resolutionMode":"WEB_2X"}` |
| 3 | `CLCSPreloadScreens` | `a03875d1-9d37-4f48-acce-aec6599fd979` | `{"serverStates":["<screen.preload[0]>"]}` |
| 4 | `CLCSScreenUpdate` | `2acce0b3-6b27-4c5c-b3e1-79d35192cc6a` | `{"format":"HTML","imageFormat":"PNG","locale":"id-ID","serverState":"...","inputFields":[...],"serverScreenUpdate":"<blob dari CLCSButton.buttonLike_onPress>"}` |
| 5 | `CLCSSendFeedback` | `079b2271-196b-4edd-b65c-e9439b22e305` | `{"inputFields":[],"serverFeedback":"...","serverState":"..."}` |
| 6 | `OrderFinalSignupChargeDecline` | `a4cb6adb-fa6d-4f8d-bbfb-d86ccfebebdf` | `{}` |

> **Temuan Kunci dari Inspeksi HAR Langsung:**
> - Di `CLCSHellfireOperation` [187], **kedua UUID dipakai sekaligus**: `c77fc3ad-...` di `extensions.persistedQuery.id`, dan `8ac2d6d6-...` di `variables.pqid`.
> - Di `CLCSPreloadScreens` [203], `variables.serverStates` mengambil **`result.screen.preload[0]`** (548 char) dari respons [187], bukan `result.screen.serverState` (560 char).
> - Di setiap `CLCSButton` (`testId`: `cta-plan-selection`, `cta-button`, `cta-confirm`), blob berada di `node.buttonLike_onPress.nodes[].requestScreenUpdate_serverScreenUpdate`.
> - Semua `persistedQuery.id` tetap bisa di-override lewat `.env` agar tahan terhadap update build web Netflix.

---

## 2. Arsitektur 2-Fase: Prepare → Notifikasi Top-Up → Confirm Bayar

Keunggulan arsitektur ini adalah **tidak perlu mengubah alur kerja admin sama sekali** — notifikasi top-up memakai komponen `PendingTopupNotification` & `StockNotification` yang sudah ada, dan tetap **100% kompatibel dengan `Auto Reload` (Bot)** yang lama.

```mermaid
sequenceDiagram
    participant Admin as Admin Dashboard ($slug.tsx)
    participant Notif as PendingTopupNotification & Bell
    participant API as NestJS API (AccountService)
    participant DB as Postgres (account & account_session)
    participant NF as Netflix (www.netflix.com)

    Note over Admin,NF: FASE 1 — PREPARE (Sampai Layar Konfirmasi, BELUM BAYAR)
    Admin->>API: POST /account/:id/reload-http (opsional: planId)
    API->>DB: Ambil Account (billing, variant) + Cookie dari account_session
    API->>NF: [1-3] Cek /account. Jika CURRENT_MEMBER -> /cancelplan + cancelAccount
    API->>NF: [4] GET /id/ -> ambil & decode serverState awal (\xNN)
    API->>NF: [5-6] CLCSHellfireOperation -> CLCSPreloadScreens (PLAN_SELECTION)
    API->>NF: [7] CLCSScreenUpdate (planChoice: 4120/3088/3108) -> CONFIRM_CONTEXT
    API->>NF: [8-9] CLCSPreloadScreens -> CLCSScreenUpdate (LIVE CONFIRM [273])
    NF-->>API: serverState (540) + cta-confirm blob (432) + DANA tersimpan + harga
    API->>API: Simpan HttpReloadSession (TTL 15 mnt) + registerPendingTopup(mode='http')
    API-->>Admin: { status: 'AWAITING_TOPUP', billing, planName, planPrice, maskedPayment }

    Note over Admin,Notif: ADMIN TOP-UP SALDO DANA
    Notif->>API: Polling GET /account/pending-topups (tiap 5 detik)
    API-->>Notif: Tampilkan Kartu Merah "KONFIRMASI PEMBAYARAN NETFLIX" (Billing DANA + Copy)
    Admin->>Admin: Transfer / Top-Up ke DANA 0821xxx sesuai nominal

    Note over Admin,NF: FASE 2 — CONFIRM BAYAR (Atau Batal)
    alt Admin klik "Saya Sudah Bayar"
        Notif->>API: POST /public/reload/confirm-topup { account_id }
        API->>API: Deteksi ada HttpReloadSession aktif -> Lock akun (anti double-click)
        API->>NF: [10] CLCSScreenUpdate (iAgree: true + blob cta-confirm + action: Submitted)
        NF-->>API: CLCSPollForScreenUpdate (intervalMs, pollBlob 292)
        loop [11] Polling tiap ~1.25 dtk (max 15x)
            API->>NF: CLCSScreenUpdate (pollBlob, inputFields: [], tanpa action)
        end
        NF-->>API: CLCSOpenWebView /simpleSetup/orderfinal + renditionId
        API->>NF: [12-14] CLCSSendFeedback + GET /simpleSetup/orderfinal + OrderFinalSignupChargeDecline
        alt signupChargeDeclineReason === null & CURRENT_MEMBER
            API->>NF: [15] GET /settings/{GUID} -> ambil nextBillingDate asli
            API->>DB: Update account (status='ready', subscription_expiry baru) + clear cache
            API-->>Notif: Sukses! Reload HTTP selesai
        else Saldo Kurang / Charge Ditolak
            API-->>Notif: Error jelas (DB tidak diubah, sesi dibersihkan)
        end
    else Admin klik "Batalkan"
        Notif->>API: POST /public/reload/cancel-topup { account_id }
        API->>API: Hapus HttpReloadSession + clearPendingTopup (0 rupiah terpotong)
        API-->>Notif: Reload via HTTP dibatalkan
    end
```

---

## 3. Desain UI di Menu Card Akun & Notifikasi Top-Up

### A. Menu Dropdown Card Akun (`apps/dashboard/src/routes/dashboard/account/$slug.tsx`)
Tambahkan item **`Reload via HTTP`** tepat di bawah **`Auto Reload`** (khusus produk Netflix, dengan ikon `Zap`):

```text
┌────────────────────────────────┐
│  🔄 Reset Now                  │
│  ↻  Auto Reload                │  <-- Bot Playwright (lama, tetap ada)
│  ⚡ Reload via HTTP            │  <-- BARU (HTTP langsung, cepat)
│  📈 Upgrade Premium            │
│  🖥️ Login TV                   │
│  🔗 Akses Token Login          │
│  📦 Import Cookies             │
└────────────────────────────────┘
```

### B. Dialog Konfirmasi Awal (Sebelum Menjalankan Fase 1)
Saat admin klik **`Reload via HTTP`**, tampilkan dialog singkat:
- Menampilkan **Email**, **Varian** (auto-pilih paket: Harian/Mingguan → `4120 Ponsel Rp54.000`, Bulanan → `3088 Standar Rp120.000`, Premium → `3108 Premium Rp186.000`, bisa diubah manual lewat dropdown bila perlu), dan **Billing** (`0821xxx DANA`).
- Peringatan jelas: *"Sistem akan menyiapkan halaman checkout Netflix via HTTP (membatalkan paket lama jika masih aktif) lalu berhenti dan memunculkan notifikasi top-up sebelum tombol Mulai Keanggotaan dijalankan."*
- Klik **"Mulai Prepare HTTP"** → loading ±3–6 detik → muncul toast + kartu notifikasi merah di pojok kanan atas!

### C. Upgrade Ringan di `PendingTopupNotification` & `StockNotification`
Di kartu notifikasi merah yang sudah ada (`apps/dashboard/src/components/pending-topup-notification.tsx` & `stock-notification.tsx`), tambahkan 2 info opsional bila `topup.mode === 'http'`:
- Badge **`HTTP`** di header kartu (biar admin langsung tahu ini reload HTTP, bukan bot).
- Info paket & DANA asli yang terbaca dari layar konfirmasi Netflix:
  `Paket: Ponsel (Rp54.000) • DANA Netflix: 62-838****2799`
- Tombol **`Batalkan`** di samping **`Saya Sudah Bayar`** (di `PendingTopupNotification` saat ini baru ada tombol "Saya Sudah Bayar" dan ikon close `X` — menambahkan tombol **Batal** membuatnya konsisten dengan `StockNotification`).

---

## 4. Mapping Paket Otomatis (Sama Seperti `NetflixAutoReloadService`)

| Varian di Volvecapital | `planId` Netflix | Nama Paket | Harga |
|---|---|---|---|
| Mengandung `harian` / `mingguan` | `"4120"` | Ponsel (Mobile) | Rp54.000 |
| Mengandung `dasar` / `basic` | `"4001"` | Dasar (Basic) | Rp65.000 |
| Mengandung `bulanan` / `standar` | `"3088"` | Standar (HD) | Rp120.000 |
| Mengandung `premium` | `"3108"` | Premium (UHD/4K) | Rp186.000 |

---

## 5. Struktur Implementasi Kode Lengkap

### Bagian A: Backend (`apps/api`)

#### 1. File Baru: `apps/api/src/modules/account/netflix-reload-http.helper.ts`
Menyimpan seluruh protokol CLCS dari `reload2-study.md`:

- **Konstanta & Header Mobile CLCS** (meniru persis rekaman HAR Pixel 10, `form-factor: phone`):
  ```typescript
  const MOBILE_UA =
    'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

  const RELOAD_PQ = {
    cancelAccount: process.env.NETFLIX_PQ_CANCEL_ACCOUNT || 'f3d674ce-5014-4be1-8e00-c0c9e5730be8',
    hellfire: process.env.NETFLIX_PQ_HELLFIRE || 'c77fc3ad-75f5-43e6-b591-12db4e51a9f0',
    hellfireInnerPqid: process.env.NETFLIX_PQ_HELLFIRE_INNER || '8ac2d6d6-1f55-41b2-9079-7686ba154c43',
    preloadScreens: process.env.NETFLIX_PQ_PRELOAD_SCREENS || 'a03875d1-9d37-4f48-acce-aec6599fd979',
    screenUpdate: process.env.NETFLIX_PQ_SCREEN_UPDATE || '2acce0b3-6b27-4c5c-b3e1-79d35192cc6a',
    sendFeedback: process.env.NETFLIX_PQ_SEND_FEEDBACK || '079b2271-196b-4edd-b65c-e9439b22e305',
    orderFinalDecline: process.env.NETFLIX_PQ_ORDER_DECLINE || 'a4cb6adb-fa6d-4f8d-bbfb-d86ccfebebdf',
  };
  ```
- **Helper Kunci:**
  1. `decodeNetflixHexEscapes(raw)` → decode `\x3D`, `\x2B`, `\x2F`, `\x20`, `\/` pada `serverState` dari HTML `/id/` (534 → 480 karakter).
  2. `findClcsBlobByTestId(tree, testId)` → tree-walker rekursif mencari `requestScreenUpdate_serverScreenUpdate` pada node yang memiliki `testId` (`cta-plan-selection`, `cta-button`, `cta-confirm`).
  3. `extractConfirmSummary(tree)` → mengambil nama paket, harga, dan nomor DANA tersensor (`62-838****2799`) dari `componentTree` layar konfirmasi LIVE [273].
  4. `clcsGraphql(cookieHeader, opName, pqId, variables, serverStateForReferer, clientContext)` → pembungkus `POST https://www.netflix.com/graphql` dengan header:
     - `x-netflix.context.form-factor: phone`
     - `x-netflix.request.clcs.bucket: high`
     - `Referer` & `x-netflix.request.originating.url`: `https://www.netflix.com/id/?serverState=${encodeURIComponent(serverState)}`
     - `x-netflix.request.id` & `x-netflix.request.toplevel.uuid` baru setiap request.
  5. `prepareNetflixHttpReload(cookieHeader, targetPlanId)` → menjalankan Langkah 1–9 dan mengembalikan:
     ```typescript
     export interface HttpReloadPreparedState {
       cookieHeader: string;
       serverState: string;        // 540 char dari layar LIVE [273]
       ctaConfirmBlob: string;     // 432 char dari layar LIVE [273] (BUKAN preload!)
       planId: string;
       planName: string;
       planPrice: string;
       maskedPayment?: string;     // misal "DANA 62-838****2799"
       wasCancelledFirst: boolean;
     }
     ```
  6. `executeNetflixHttpReloadPayment(prepared)` → menjalankan Langkah 10–14:
     - Langkah 10: `CLCSScreenUpdate` dengan `inputFields: [{ name: 'iAgree', value: { booleanValue: true } }]`, `serverScreenUpdate: prepared.ctaConfirmBlob`, `client.context: {"appView":"orderConfirmation","action":"Submitted","appstate":"foreground"}`.
     - Ekstrak `pollIntervalMs = effect.pollForScreenUpdate_intervalMs || 1000` dan `pollBlob = effect.pollForScreenUpdate_serverScreenUpdate`.
     - Langkah 11: Loop polling maksimal 15x (jeda `Math.max(pollIntervalMs, 1200)` ms) dengan `inputFields: []`, `serverState` yang sama, `serverScreenUpdate: pollBlob`, dan `client.context` **tanpa `action`**, sampai respons berisi `CLCSOpenWebView` (`/simpleSetup/orderfinal`) atau error alert.
     - Langkah 12: `CLCSSendFeedback` (`system.openWebView`, `renditionId`).
     - Langkah 13: `GET https://www.netflix.com/simpleSetup/orderfinal` → cek `CURRENT_MEMBER` & `signupOrderId`.
     - Langkah 14: `OrderFinalSignupChargeDecline` (`variables: {}`) → cek `signupChargeDeclineReason === null`.

#### 2. State & Method di `apps/api/src/modules/account/account.service.ts`
- **Extend `pendingTopupStore`:**
  Tambahkan field opsional pada value map:
  ```typescript
  private pendingTopupStore: Map<
    string,
    {
      accountId: string;
      email: string;
      billing: string;
      taskId: string;
      tenantId: string;
      createdAt: Date;
      mode?: 'bot' | 'http';
      planName?: string;
      planPrice?: string;
      maskedPayment?: string;
    }
  > = new Map();
  ```
- **Tambah `httpReloadSessions` + Lock Anti Double-Charge:**
  ```typescript
  private httpReloadSessions: Map<
    string,
    {
      tenantId: string;
      accountId: string;
      email: string;
      variantName: string;
      billing: string;
      prepared: HttpReloadPreparedState;
      isConfirming: boolean;
      createdAt: Date;
    }
  > = new Map();
  ```
- **3 Method Baru di `AccountService`:**
  1. `prepareHttpReload(tenantId, accountId, overridePlanId?)`:
     - Ambil account + variant + billing + cookie dari `account_session`.
     - Tentukan `planId` dari `overridePlanId` atau `variant.name`.
     - Jalankan `prepareNetflixHttpReload(cookieHeader, planId)`.
     - Simpan ke `httpReloadSessions` (TTL 15 menit) **dan** daftarkan ke `pendingTopupStore` dengan `mode: 'http'`, `planName`, `planPrice`, `maskedPayment`.
     - Kembalikan ringkasan siap bayar ke frontend.
  2. `confirmHttpReload(tenantId, accountId)`:
     - Cek `httpReloadSessions.get(key)`. Jika tidak ada → return `{ handled: false }` (agar `public.controller.ts` jatuh ke alur bot biasa).
     - Cek `session.isConfirming`: jika `true` → lempar `BadRequestException('Pembayaran sedang diproses, mohon tunggu...')` (cegah double-click / double-charge!).
     - Set `session.isConfirming = true`.
     - Jalankan `executeNetflixHttpReloadPayment(session.prepared)`.
     - Jika **SUKSES** (`CURRENT_MEMBER` + `signupChargeDeclineReason === null`):
       - Hitung `subscription_expiry` baru (memakai aturan `calculateReloadExpiry(variantName)` yang sama persis dengan `bot2`, dan/atau baca `nextBillingDate` asli dari Langkah 15 `fetchNetflixSettingsDetail`).
       - Update tabel `account`: `status = 'ready'`, `subscription_expiry = newExpiry`.
       - Hapus `netflixDetailsCache`, `httpReloadSessions`, dan `pendingTopupStore`.
       - Return `{ handled: true, success: true, signupOrderId, newExpiry, planName, planPrice }`.
     - Jika **GAGAL** (misal saldo DANA kurang / declined):
       - Bersihkan `session.isConfirming = false` (atau hapus session jika `serverState` sudah terpakai/mati).
       - Jangan ubah `subscription_expiry` di DB.
       - Return pesan error yang jelas agar toast error tampil di dashboard!
  3. `cancelHttpReload(tenantId, accountId)`:
     - Hapus entry dari `httpReloadSessions` dan `pendingTopupStore`.

#### 3. Endpoint di `account.controller.ts` & Hook di `public.controller.ts`
- Di **`apps/api/src/modules/account/account.controller.ts`**:
  ```typescript
  @Post(':id/reload-http')
  @RequirePermissions('account.edit')
  prepareHttpReload(
    @Param('id') id: string,
    @Body() body: { plan_id?: string },
    @Request() request: AppRequest,
  ) {
    return this.accountService.prepareHttpReload(
      request.tenant_id!,
      id,
      body?.plan_id,
    );
  }
  ```
- Di **`apps/api/src/modules/public/public.controller.ts`** (`POST reload/confirm-topup` & `POST reload/cancel-topup`):
  ```typescript
  // Di confirmTopup():
  if (this.accountService.hasActiveHttpReload(tenantId, accountId)) {
    return this.accountService.confirmHttpReload(tenantId, accountId);
  }
  // Kalau bukan HTTP reload, lanjut emit socket ke bot seperti sebelumnya!

  // Di cancelTopup():
  if (this.accountService.hasActiveHttpReload(tenantId, accountId)) {
    return this.accountService.cancelHttpReload(tenantId, accountId);
  }
  ```

### Bagian B: Frontend (`apps/dashboard`)

1. **`apps/dashboard/src/services/account.service.ts`**:
   - Tambah `prepareHttpReload(accountId: string, planId?: string)`.
   - Extend tipe return `getPendingTopups()` dengan field opsional `mode?: 'bot' | 'http'`, `planName?: string`, `planPrice?: string`, `maskedPayment?: string`.
   - Update `confirmTopup()` agar membaca & mengembalikan JSON hasil (sehingga toast bisa menampilkan pesan sukses/gagal spesifik dari mode HTTP, termasuk `signupOrderId` / pesan saldo kurang, serta meng-invalidate query `['accounts']` supaya kartu langsung ter-refresh!).
2. **`apps/dashboard/src/routes/dashboard/account/$slug.tsx`**:
   - Tambah item **`Reload via HTTP`** (ikon `Zap`) di bawah `Auto Reload` pada dropdown menu kartu akun Netflix.
   - Tambah `prepareHttpReloadMutation`: saat sukses, langsung memicu `queryClient.invalidateQueries({ queryKey: ['pendingTopups'] })` sehingga notifikasi merah langsung muncul tanpa menunggu 5 detik polling!
3. **`apps/dashboard/src/components/pending-topup-notification.tsx` & `stock-notification.tsx`**:
   - Tampilkan badge **`HTTP`** + info `planName` / `planPrice` / `maskedPayment` jika `topup.mode === 'http'`.
   - Tambahkan tombol **`Batalkan`** di `PendingTopupNotification`.
   - Setelah `confirmTopupMutation` sukses, invalidate query `['accounts']` supaya `Subs End` & status kartu di halaman akun langsung ter-update otomatis!

---

## 6. Keamanan, Idempotensi & Penanganan Risiko

| Risiko | Mitigasi dalam Implementasi |
|---|---|
| **Double-charge karena klik "Saya Sudah Bayar" 2x** | Flag lock `isConfirming = true` di `httpReloadSessions` + tombol disabled saat mutation pending |
| **`serverState` kedaluwarsa kalau admin telat top-up** | TTL 15 menit pada `httpReloadSessions` & `pendingTopupStore`. Jika Netflix menolak karena expired, tampilkan pesan untuk ulangi Prepare (cukup 3 detik karena akun sudah `FORMER_MEMBER`) |
| **Saldo DANA tidak cukup saat bayar** | Polling & `OrderFinalSignupChargeDecline` mendeteksi penolakan; DB **tidak** di-update menjadi aktif/baru; admin dapat info error yang jelas |
| **Cancel akun aktif tanpa sengaja** | Dialog konfirmasi awal wajib diklik admin dulu; jika akun sudah `FORMER_MEMBER`, langkah `cancelAccount` otomatis dilewati |
| **Flag spam / Rate limit (403/429)** | Tidak ada auto-retry brutal; seluruh langkah berjalan on-demand 1 akun per klik, dengan log lengkap untuk audit |
| **Breaking change ke Bot Playwright lama** | Nol breaking change — menu `Auto Reload` lama tetap jalan lewat socket & bot seperti biasa |

---

## 7. Langkah Selanjutnya — Siap Langsung Coding!

1. **Seluruh 6 `persistedQuery.id`, `variables`, dan struktur `componentTree` sudah 100% lengkap** dari ekstraksi `netflix_reload2.rar`.
2. **Implementasi & Build** `apps/api` (`netflix-reload-http.helper.ts`, `account.service.ts`, `account.controller.ts`, `public.controller.ts`) dan `apps/dashboard` (`$slug.tsx`, `account.service.ts`, `pending-topup-notification.tsx`, `stock-notification.tsx`).
3. **Uji Coba Terkontrol di 1 Akun Test** (akun yang memang jadwalnya reload, dengan saldo DANA siap/terkontrol) sambil memantau log backend di langkah 1–14.
4. Setelah 1x sukses end-to-end (status `CURRENT_MEMBER`, `signupChargeDeclineReason: null`, `Subs End` ter-update otomatis), siap dipakai rutin menggantikan bot browser!
