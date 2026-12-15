# Implementasi Fitur Downgrade Paket Netflix (Premium -> Ponsel)

Dokumen ini merangkum analisis kelayakan teknis serta rencana implementasi fitur **Downgrade Netflix** (dari paket **Premium** `3108` ke paket **Ponsel / Mobile** `4120`) dengan meniru dan me-reuse arsitektur fitur **Upgrade Netflix** yang sudah ada.

---

## 1. Apakah Bisa Dilakukan?

**Ya, bisa 100%.** Fondasi utamanya sudah tersedia di sistem Upgrade saat ini karena Netflix memakai halaman dan endpoint yang **sama persis** untuk seluruh perubahan paket (*change plan*), yaitu:

1. **Jalur Cepat (HTTP GraphQL Direct):** Menggunakan cookie sesi Netflix ke `https://www.netflix.com/changeplan` dan 6 PersistedQuery GraphQL (`ChangePlanTemplate`, `GrowthGetNextNodeForMfaFlow`, `CLCSHookV2`, `CLCSScreenUpdate`, `ChangePlanConfirm`, `ChangePlanUpdateMemberPlan`), termasuk dukungan verifikasi OTP email otomatis via GAS.
2. **Jalur Fallback Bot (Playwright `bot2`):** Membuka `https://www.netflix.com/changeplan`, login manual / reset link jika cookie expired, klik opsi paket, tangani tantangan OTP via socket event, lalu klik konfirmasi.

ID paket target sudah terkonfirmasi dari inspeksi DOM di [apps/bot2/src/modules/netflix/constants.ts](file:///d:/coding/Digitalpremium-app/apps/bot2/src/modules/netflix/constants.ts):
- `PLAN_MOBILE_ID = '4120'` (**Ponsel / Mobile 480p** — *Target Downgrade*)
- `PLAN_STANDARD_ID = '3088'` (Standard 1080p)
- `PLAN_PREMIUM_ID = '3108'` (**Premium 4K+HDR** — *Target Upgrade*)

---

## 2. Perbedaan Penting Upgrade vs Downgrade di Netflix

Walaupun alur teknisnya identik, ada 4 perilaku khusus Netflix saat melakukan **downgrade** yang wajib ditangani agar tidak menimbulkan bug:

### A. Perubahan Tidak Selalu Langsung Berlaku (`isImmediateCharge: false`)
- Pada **Upgrade** (`Ponsel -> Premium`), Netflix umumnya menaikkan kualitas paket seketika (`isImmediateCharge: true`) dan menyesuaikan sisa masa aktif.
- Pada **Downgrade** (`Premium -> Ponsel`), Netflix umumnya **menjadwalkan perubahan berlaku pada tanggal tagihan berikutnya** (`isImmediateCharge: false`, tertera pada `nextBillingDate` dari respons `ChangePlanConfirm`).
- **Dampak ke sistem:**
  - `ChangePlanUpdateMemberPlan` tetap mengembalikan `PLAN_CHANGE_SUCCESS`, tetapi jika dicek ulang ke Netflix sebelum siklus tagihan habis, paket aktif saat itu bisa masih terbaca `Premium` dengan info perubahan terjadwal ke `Ponsel` di `nextBillingDate`.
  - Pesan sukses ke admin di dashboard sebaiknya menampilkan info `nextBillingDate` dengan jelas (misalnya: *"Downgrade ke Ponsel berhasil dijadwalkan via HTTP. Berlaku pada tagihan berikutnya: ... "*).
  - Jangan langsung menganggap masa aktif terpotong; cache detail Netflix (`netflixDetailsCache`) tetap di-invalidate agar panel Detail Akun menampilkan status terbaru dari Netflix.

### B. Paket Ponsel (`4120`) Tersembunyi di Balik "Lihat semua paket" (Pada Jalur Bot Playwright)
- Di halaman `netflix.com/changeplan`, tampilan web Netflix kadang hanya menampilkan 2–3 paket awal dan menyembunyikan paket **Ponsel (4120)** di balik tombol **"Lihat semua paket"** / **"See all plans"**.
- Pada jalur **HTTP GraphQL** (`ChangePlanTemplate`), seluruh daftar paket tetap muncul dalam array `data.memberPlans.plans`.
- Pada jalur **Bot Playwright**, sebelum menunggu `label[data-uia="plan-selection+option+4120"]`, bot harus mengecek apakah label `4120` sudah terlihat; jika belum, bot wajib mengklik tombol *See all plans / Lihat semua paket* terlebih dahulu.

### C. Resolusi `planId` & `priceTier` di Helper HTTP Tidak Boleh Hardcoded ke Premium
Di [netflix-upgrade-http.helper.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/netflix-upgrade-http.helper.ts) saat ini:
- Fallback pencarian paket di `memberPlans` memakai regex `/premium/i` dan `videoQuality === 'UHD'`.
- `DEFAULT_PRICE_TIER` mengarah ke `'ID_TIER2008'` (tier Premium), dan status sudah-di-target bernama `ALREADY_PREMIUM`.
- Untuk mendukung downgrade, pencarian di `memberPlans` harus dinamis sesuai target:
  - Jika target `4120` (Ponsel): cocokkan `planId === '4120'`, fallback nama `/mobile|ponsel/i` atau `videoQuality === 'SD'`, lalu ambil `matchedPlanEntry.plan.price.priceTier` milik Ponsel.
  - Status ketika `currentPlanId === resolvedTargetPlanId` dikembalikan sebagai `ALREADY_ON_TARGET_PLAN` (atau `ALREADY_MOBILE` / `ALREADY_PREMIUM`).

### D. Kelayakan Perubahan (`eligibility`) & Pending Plan Change
- Jika akun baru saja berubah paket atau memiliki pembatasan pembayaran/billing, `ChangePlanTemplate` dapat mengembalikan `eligibility !== 'ELIGIBLE'`. Helper tetap menolak dengan status `NOT_ELIGIBLE` dan menampilkan alasan dari Netflix ke admin.

---

## 3. Rencana Implementasi Per Workspace

Agar tidak menduplikasi 6 langkah GraphQL dan alur Playwright OTP, logika inti dibuat **generik (parameterized by `targetPlanId`)** lalu dipanggil oleh endpoint/task Upgrade maupun Downgrade.

### 3.1 Backend API (`apps/api`)

1. **Refactor Helper HTTP ([apps/api/src/modules/account/netflix-upgrade-http.helper.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/netflix-upgrade-http.helper.ts)):**
   - Tambahkan konstanta `DEFAULT_MOBILE_PLAN_ID = process.env.NETFLIX_MOBILE_PLAN_ID || '4120'`.
   - Ekstrak fungsi generik `changeNetflixPlanHttp(cookieHeader, options)` yang menerima:
     - `targetPlanId`: `'3108'` (Premium) atau `'4120'` (Ponsel)
     - `targetLabel`: `'Premium'` | `'Ponsel'`
     - `fallbackNameRegex`: `/premium/i` vs `/mobile|ponsel/i`
     - `fallbackVideoQuality`: `'UHD'` vs `'SD'`
     - `alreadyStatus`: `'ALREADY_PREMIUM'` vs `'ALREADY_MOBILE'`
   - Pertahankan wrapper `upgradeNetflixToPremiumHttp(...)` untuk kompatibilitas, dan tambahkan `downgradeNetflixToMobileHttp(...)` yang memanggil `changeNetflixPlanHttp(...)`.
   - Sesuaikan log & pesan hasil agar menyebut *"Downgrade ke Ponsel"* serta menampilkan keterangan apakah berlaku langsung (`isImmediateCharge`) atau pada tanggal tagihan berikutnya (`nextBillingDate`).

2. **Konstanta & Tipe Task Queue:**
   - [apps/api/src/constants/task.const.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/constants/task.const.ts): Tambah `export const NETFLIX_AUTO_DOWNGRADE = 'NETFLIX_AUTO_DOWNGRADE';`.
   - [apps/api/src/modules/task-queue/types/task-queue-data.type.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/task-queue/types/task-queue-data.type.ts): Tambah `'NETFLIX_AUTO_DOWNGRADE'` pada union `TaskQueueContext`.
   - [apps/api/src/modules/task-queue/task-helper.service.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/task-queue/task-helper.service.ts): Mapping dispatch socket untuk `NETFLIX_AUTO_DOWNGRADE` ke method bot `autoDowngradePlan`.
   - [apps/api/src/modules/task-queue/task-worker.service.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/task-queue/task-worker.service.ts): Tangani eksekusi worker & retry untuk `NETFLIX_AUTO_DOWNGRADE` sejajar dengan `NETFLIX_AUTO_UPGRADE`.

3. **Service & Controller Akun ([account.service.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/account.service.ts) & [account.controller.ts](file:///d:/coding/Digitalpremium-app/apps/api/src/modules/account/account.controller.ts)):**
   - Refactor pengambilan akun & cookie sesi bersama (`upgradeToPremiumViaHttp` & `downgradeToMobileViaHttp` berbagi helper internal `changePlanViaHttp(tenantId, accountId, mode, options)` agar tidak ada duplikasi kode).
   - Tambahkan `triggerDowngrade(tenantId, accountId, targetBot?, skipHttp?)` yang mengantrekan `NETFLIX_AUTO_DOWNGRADE`.
   - Tambahkan `case 'auto_downgrade':` pada `bulkAction` agar **Bulk Downgrade Ponsel** bisa dipicu untuk banyak akun sekaligus.
   - Tambahkan endpoint di `AccountController` (dengan `@RequirePermissions('account.edit')`):
     - `POST /account/:id/downgrade` -> `triggerDowngrade`
     - `POST /account/:id/downgrade-http` -> `downgradeToMobileViaHttp`

### 3.2 Bot Automation (`apps/bot2`)

1. **Update Locator ([apps/bot2/src/modules/netflix/locators/upgrade.ts](file:///d:/coding/Digitalpremium-app/apps/bot2/src/modules/netflix/locators/upgrade.ts)):**
   - Tambahkan selector tombol tampilkan semua paket (untuk memunculkan paket Ponsel `4120` jika tersembunyi):
     - `seeAllPlansButton`: tombol `data-uia="plan-selection-see-all-plans"` atau fallback tombol berteks `/see all plans|lihat semua paket|semua paket/i`.

2. **Parameterize Service ([apps/bot2/src/modules/netflix/services/NetflixUpgradeService.ts](file:///d:/coding/Digitalpremium-app/apps/bot2/src/modules/netflix/services/NetflixUpgradeService.ts)):**
   - Ubah `execute(task, targetPlanId = PLAN_PREMIUM_ID)` (atau ambil `payload.targetPlanId` dengan default `PLAN_PREMIUM_ID`).
   - Cek `UPGRADE_LOCATORS.planChoice(targetPlanId)`; jika belum terlihat dalam beberapa detik dan `targetPlanId === PLAN_MOBILE_ID`, klik `seeAllPlansButton` dulu lalu tunggu `planChoice(targetPlanId)`.
   - Cek `selectedIndicator(targetPlanId)` -> jika sudah di paket target (`Mobile` / `Premium`), hentikan dengan status sukses.
   - Jalankan alur Continue -> MFA OTP Email (jika muncul) -> Confirm -> Verifikasi teks `"You've successfully changed your plan"` / `success-message` / redirect membership.
   - Update log label (`[AutoUpgrade]` vs `[AutoDowngrade]`) dan `updateNetflixPlan(..., targetPlanName)` secara dinamis.

3. **Register Task Handler ([apps/bot2/src/modules/netflix/NetflixModule.ts](file:///d:/coding/Digitalpremium-app/apps/bot2/src/modules/netflix/NetflixModule.ts)):**
   - Tambahkan method `async autoDowngradePlan(task: Task): Promise<void>` yang menjalankan `NetflixUpgradeService` dengan `PLAN_MOBILE_ID` (`'4120'`).

### 3.3 Dashboard Admin (`apps/dashboard`)

1. **Service API ([apps/dashboard/src/services/account.service.ts](file:///d:/coding/Digitalpremium-app/apps/dashboard/src/services/account.service.ts)):**
   - Tambahkan `triggerDowngrade(accountId, targetBot?)` (`POST /account/:id/downgrade`).
   - Tambahkan `downgradeAccountHttp(accountId, options?)` (`POST /account/:id/downgrade-http`).

2. **UI Halaman Akun ([apps/dashboard/src/routes/dashboard/account/$slug.tsx](file:///d:/coding/Digitalpremium-app/apps/dashboard/src/routes/dashboard/account/%24slug.tsx)):**
   - Tambahkan `triggerDowngradeMutation` & `handleTriggerDowngrade(account)` dengan dialog konfirmasi:
     - Judul: **"Downgrade ke Ponsel (HTTP)?"**
     - Keterangan bahwa sistem akan mencoba jalur HTTP cepat terlebih dahulu dan otomatis fallback ke Bot Playwright jika cookie expired / butuh verifikasi tambahan, serta info bahwa di Netflix perubahan ke Ponsel umumnya berlaku pada tagihan berikutnya (`nextBillingDate`).
   - Tambahkan aksi **`Downgrade Ponsel`** pada dropdown menu tiap baris akun (di bawah `Upgrade Premium`).
   - Tambahkan **`Bulk Downgrade Ponsel`** pada dropdown Bulk Action (`handleBulkActionClick('auto_downgrade')`).

---

## 4. Alur Eksekusi End-to-End (Saat Tombol Diklik)

1. Admin klik **Downgrade Ponsel** pada akun Netflix (atau pilih banyak akun lalu **Bulk Downgrade Ponsel**).
2. Dashboard memanggil `POST /account/:id/downgrade-http` dengan `auto_fallback_bot: true`.
3. Backend mengambil cookie sesi Netflix dari `account_session`:
   - **Cookie tersedia:** Menjalankan `downgradeNetflixToMobileHttp` (`4120`): `GET /changeplan` -> `ChangePlanTemplate` -> cek `currentPlanId !== '4120'` & `eligibility` -> cek MFA (`GrowthGetNextNodeForMfaFlow` -> kirim & tunggu OTP GAS bila diminta) -> `ChangePlanConfirm` -> `ChangePlanUpdateMemberPlan`.
   - **Cookie kosong / `SESSION_EXPIRED` / `MFA_REQUIRED`:** Backend otomatis mengantrekan task `NETFLIX_AUTO_DOWNGRADE` ke `bot2`, yang membuka Playwright, login bila perlu, klik *"Lihat semua paket"* bila paket Ponsel tersembunyi, pilih `4120`, proses OTP, dan klik **Confirm**.
4. Cache detail Netflix dibersihkan (`netflixDetailsCache.delete`) dan hasil (termasuk tanggal efektif `nextBillingDate` bila terjadwal) dikembalikan ke Dashboard.

---

## 5. Rencana Verifikasi Setelah Implementasi

1. **Test pada 1 akun Netflix aktif (Premium -> Ponsel):**
   - Verifikasi HTTP fast-path pada akun dengan cookie valid (termasuk skenario dengan OTP email GAS dan tanpa OTP).
   - Verifikasi fallback otomatis ke Bot `bot2` saat cookie dihapus/expired (pastikan tombol *"Lihat semua paket"* tertangani jika `4120` awalnya tersembunyi).
   - Verifikasi respons pada akun yang sudah berpaket **Ponsel** mengembalikan status aman (`ALREADY_MOBILE`) tanpa error.
2. **Validasi build & typecheck:**
   - `pnpm --filter @volvecapital/api exec tsc --noEmit` & `build`
   - `pnpm --filter @volvecapital/bot2 exec tsc --noEmit`
   - `pnpm --filter @volvecapital/dashboard exec tsc --noEmit` & `vite build`
