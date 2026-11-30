# Blueprint Implementasi: "Reset via HTTP" Akun Netflix (Smart Auto-Detect + Fallback)

Dokumen ini merangkum hasil pemetaan langsung dari dua file HAR:
1. **`reset_netflix_via_akun.har`** (26 entri — sudah ada sesi login, ganti sandi lewat `/password`)
2. **`reset_netflix_via_email.har`** (42 entri — belum login, lewat `/id/loginhelp` → email GAS → link `/password?...&nftoken=...`)

Serta rencana implementasi penuh menu **`Reset via HTTP`** di Card Akun Dashboard (`apps/api` + `apps/dashboard`) dengan perilaku pintar seperti Bot (`NetflixResetPasswordService`).

---

## 1. Pemetaan Lengkap Hasil Studi 2 File HAR

### A. Alur 1 — Reset Via Akun (`reset_netflix_via_akun.har`) ✅ 100% HTTP Murni (2 Request!)

Saat cookie sesi aktif sudah ada di `account_session`, Netflix **tidak meminta reCAPTCHA maupun MFA** — cukup **2 request GraphQL** (< 1 detik):

| # | Operasi GraphQL | `persistedQuery.id` (v102) | Fungsi |
|---|---|---|---|
| 1 | `AleProvision` | `40fdbbd2-af28-4962-bb30-e0025648e2de` | Client generate keypair RSA-2048 (DER SPKI base64url), kirim ke Netflix → terima `wrappedkey` (AES-128 terenkripsi RSA-OAEP-256), `kid`, dan `token` (`x-netflix.context.ale.token`) |
| 2 | `ChangePassword` | `aef2660a-b945-4926-880b-5bae3f7c3586` | Kirim `currentPassword`, `newPassword`, dan `confirmedNewPassword` (ketiganya terenkripsi JWE `dir`/`A128GCM`) + `signOutOfAllDevices: true` + header `x-netflix.context.ale.token` |

*(Catatan: Request `[11]` `aui/credentialsInsight` hanya pengecekan opsional apakah password termasuk daftar bocor di UI browser, tidak wajib sebelum `ChangePassword`).*

**Body `ChangePassword` (Via Akun):**
```json
{
  "operationName": "ChangePassword",
  "variables": {
    "currentPassword": { "isEncrypted": true, "value": "<JWE_CURRENT>" },
    "newPassword": { "isEncrypted": true, "value": "<JWE_NEW>" },
    "confirmedNewPassword": { "isEncrypted": true, "value": "<JWE_NEW>" },
    "signOutOfAllDevices": true
  },
  "extensions": {
    "persistedQuery": {
      "id": "aef2660a-b945-4926-880b-5bae3f7c3586",
      "version": 102
    }
  }
}
```

**Respons Sukses:**
```json
{
  "data": {
    "growthChangePassword": {
      "__typename": "GrowthNextNode",
      "userJourneyNodeName": "YOUR_ACCOUNT"
    }
  }
}
```

---

### B. Alur 2 — Reset Via Email (`reset_netflix_via_email.har`) ⚠️ Temuan Penting soal reCAPTCHA!

Alur via email di HAR terbagi menjadi **2 tahap terpisah**:

| Tahap | Request di HAR | Status HTTP Murni | Catatan Teknis Penting |
|---|---|---|---|
| **Tahap 2A: Minta Email Reset (`/id/loginhelp`)** | `[13]` `CLCSScreenUpdate` (`2acce0b3-...`) dengan `inputFields: [email, recaptchaResponseTime, recaptchaResponseToken (2.425 char)]` | ⚠️ **Dilindungi Google reCAPTCHA (`CLCSRecaptchaInit`)** | Halaman `/id/loginhelp` memakai Google reCAPTCHA Enterprise/v3. **Kita tidak boleh memecahkan atau mem-bypass reCAPTCHA secara paksa** lewat HTTP mentah (dan memaksanya juga berisiko tinggi memicu flag spam/lockout IP & akun). |
| **Tahap 2B: Eksekusi Link dari Email GAS (`/password?g=...&nftoken=...`)** | `GET` link `nftoken` → `[28]` `AleProvision` → `[29]` `ChangePassword` **TANPA `currentPassword`** | ✅ **100% HTTP Murni (Tanpa reCAPTCHA!)** | `nftoken` di link email otomatis men-set sesi login via `Set-Cookie`. Lalu `AleProvision` + `ChangePassword` (tanpa field `currentPassword`) langsung mengganti sandi & mengeluarkan semua perangkat! |

**Body `ChangePassword` (Via Link Email `nftoken` — Tanpa `currentPassword`):**
```json
{
  "operationName": "ChangePassword",
  "variables": {
    "newPassword": { "isEncrypted": true, "value": "<JWE_NEW>" },
    "confirmedNewPassword": { "isEncrypted": true, "value": "<JWE_NEW>" },
    "signOutOfAllDevices": true
  },
  "extensions": {
    "persistedQuery": {
      "id": "aef2660a-b945-4926-880b-5bae3f7c3586",
      "version": 102
    }
  }
}
```

---

## 2. Arsitektur "Smart Reset via HTTP" (Hybrid & Zero-Bypass)

Karena 90%+ akun sudah punya cookie sesi di `account_session` dan sandi lama di DB, arsitektur terbaik adalah **3-Layer Smart Fallback**:

```mermaid
flowchart TD
    A["Admin klik 'Reset via HTTP' di Card Akun\nPOST /account/:id/reset-http"] --> B["Generate newPassword\n(format V3: 3 huruf + 3 angka, misal kzm482)\natau pakai custom password"]
    B --> C{"Ada cookie sesi Netflix\ndi account_session &\nada sandi lama di DB?"}

    C -- Ya --> D["JALUR 1 (HTTP Murni - < 1 dtk)\nAleProvision + ChangePassword\n(currentPassword + newPassword + signOutOfAllDevices: true)"]
    D --> E{"Sukses?\n(userJourneyNodeName == YOUR_ACCOUNT)"}
    E -- Ya --> Z["UPDATE DB OTOMATIS:\n1. account_password = newPassword\n2. Hitung status via calculateAccountState (ready/disable)\n3. Smart clear slot user expired/hari ini\n4. Simpan Set-Cookie baru ke account_session (jika ada)\n5. Hapus netflixDetailsCache"]

    C -- Tidak --> F{"Cek tabel email_message (GAS):\nAda link reset Netflix segar (< 15 mnt)\nberisi /password?...nftoken=...?"}
    E -- "Gagal (Cookie mati / Sandi lama salah)" --> F

    F -- Ya --> G["JALUR 2 (HTTP Murni via Link GAS)\n1. GET link nftoken -> tangkap Set-Cookie baru\n2. AleProvision + ChangePassword (TANPA currentPassword)\n3. Simpan cookie baru ke account_session!"]
    G --> H{"Sukses?"}
    H -- Ya --> Z
    H -- Gagal --> I["JALUR 3 (Auto Fallback ke Bot Playwright)\nOtomatis antrekan triggerReset() ke Bot\nagar browser nyata isi /loginhelp secara sah\n(tanpa bypass reCAPTCHA)"]

    F -- Belum ada link --> I
```

### Kelebihan Desain Hybrid Ini:
1. **Super Cepat (< 1 detik)** untuk semua akun yang punya cookie aktif + sandi lama valid — tidak perlu buka browser sama sekali!
2. **Tetap Pintar Saat Cookie Mati / Sandi Lama Salah:**
   - Jika link reset Netflix sudah masuk di email GAS (`email_message`, < 15 menit) atau admin menempelkan link reset manual → langsung dieksekusi via **Jalur 2 HTTP murni** (sekaligus **memulihkan cookie sesi baru** ke `account_session`!).
   - Jika belum ada link reset di GAS → otomatis **fallback ke Bot Playwright (`triggerReset`)** yang sudah berjalan (dengan opsi `auto_fallback_bot: true` default), sehingga `/id/loginhelp` selalu dibuka lewat browser nyata tanpa melanggar/bypass reCAPTCHA.
3. **100% Konsisten dengan Aturan Bot (`NetflixResetPasswordService`):**
   - Generator sandi identik: 3 huruf kecil (`abcdefghjkmnpqrstuvwxyz`) + 3 angka (`0123456789`).
   - Penentuan status pasca-reset identik (`calculateAccountState` WIB):
     - Sudah kadaluarsa / hari H → `disable`
     - H-1 dan jam ≥ 15:00 WIB → `disable`
     - Selain itu → `ready`
   - Pembersihan slot user memakai logika `update()` / `smartClearExpiredAndTodayUsers` yang sama persis di `AccountService`.

---

## 3. Desain UI di Menu Card Akun (`$slug.tsx`)

Di dropdown titik tiga Card Akun Netflix, tambahkan item **`Reset via HTTP`** tepat di bawah **`Reset Now`**:

```text
┌────────────────────────────────┐
│  🔄 Reset Now                  │  <-- Bot Playwright (lama, tetap ada)
│  ⚡ Reset via HTTP             │  <-- BARU (HTTP cepat + smart fallback)
│  ↻  Auto Reload                │
│  ⚡ Reload via HTTP            │
│  📈 Upgrade Premium            │
└────────────────────────────────┘
```

Saat diklik, tampilkan dialog ringkas:
- Info akun (`email`), status deteksi otomatis (*"Jika sesi aktif, sandi langsung diganti via HTTP (< 1 dtk). Jika sesi mati atau sandi lama salah, otomatis cek link GAS atau fallback ke Bot."*).
- Input opsional **Sandi Baru** *(kosongkan = generate otomatis 6 karakter format bot, misal `kzm482`)*.
- Input opsional **Link Reset Email** *(opsional — jika kamu sudah punya link `/password?...&nftoken=...` dari email, bisa langsung ditempel untuk reset via HTTP tanpa bot)*.
- Toggle checkbox **Auto Fallback ke Bot jika HTTP gagal** (default: aktif ✅).

---

## 4. Spesifikasi Enkripsi ALE / JWE (Node.js Native `crypto` — Zero Dependency)

Sama persis dengan spesifikasi yang sudah diverifikasi di `detailnetflixhttp.md` §7.4 dan HAR `reset_netflix_via_akun.har`:

```typescript
import * as crypto from 'crypto';

function b64u(buf: Buffer): string {
  return buf.toString('base64url');
}

function b64uDecode(str: string): Buffer {
  return Buffer.from(str, 'base64url');
}

export function encryptAleJwe(aesKey16: Buffer, kid: string, plaintext: string): string {
  const headerJson = JSON.stringify({ alg: 'dir', enc: 'A128GCM', kid });
  const encHeader = b64u(Buffer.from(headerJson, 'utf8'));
  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv('aes-128-gcm', aesKey16, iv);
  // AAD = byte ASCII dari protected header base64url
  cipher.setAAD(Buffer.from(encHeader, 'ascii'));

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag(); // 16 byte (128 bit)

  // Segmen ke-2 kosong karena alg: "dir"
  return `${encHeader}..${b64u(iv)}.${b64u(ciphertext)}.${b64u(authTag)}`;
}
```

**Alur `AleProvision`:**
1. Generate keypair: `crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })`
2. Export public key: `publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')`
3. Kirim `POST /graphql` (`AleProvision`, pqid `40fdbbd2-af28-4962-bb30-e0025648e2de`)
4. Unwrap AES key:
   ```typescript
   const aesKey = crypto.privateDecrypt(
     {
       key: privateKey,
       padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
       oaepHash: 'sha256',
     },
     b64uDecode(wrappedkey),
   );
   ```
5. Enkripsi password dengan `encryptAleJwe(aesKey, kid, password)`, lalu kirim `ChangePassword` (`aef2660a-b945-4926-880b-5bae3f7c3586`) dengan header `x-netflix.context.ale.token: token`.

---

## 5. Kontrak API & Struktur File Implementasi

### Endpoint Baru (`apps/api`)
- **Method & Path:** `POST /account/:id/reset-http`
- **Permission:** `@RequirePermissions('account.edit')`
- **Request Body (semua opsional):**
  ```json
  {
    "new_password": "",
    "reset_link": "",
    "auto_fallback_bot": true,
    "target_bot": "bot2"
  }
  ```
- **Response JSON:**
  ```json
  {
    "status": "SUCCESS" | "FALLBACK_BOT" | "FAILED",
    "method": "http_account" | "http_email_link" | "bot_fallback",
    "message": "Reset password via HTTP berhasil! Sandi baru: kzm482 (Status: ready)",
    "newPassword": "kzm482",
    "accountStatus": "ready",
    "cookiesRefreshed": true
  }
  ```

### Daftar File yang Akan Ditambah / Diubah
1. **Baru — `apps/api/src/modules/account/netflix-reset-http.helper.ts`**
   - `generateRandomNetflixPassword()`
   - `calculatePostResetAccountState(subscriptionExpiry)`
   - `aleProvision()` & `encryptAleJwe()` (Node.js native `crypto`)
   - `changeNetflixPasswordViaAccount(cookieHeader, currentPassword, newPassword)`
   - `changeNetflixPasswordViaResetLink(resetLinkUrl, newPassword)` (termasuk capture `Set-Cookie` baru untuk disimpan ke `account_session`)
2. **Edit — `apps/api/src/modules/account/account.service.ts`**
   - Inject `EMAIL_MESSAGE_REPOSITORY` (atau query `email_message` untuk mencari link reset GAS segar < 15 menit bila Jalur 1 gagal).
   - Method `resetPasswordViaHttp(tenantId, accountId, options)`:
     - Jalankan Jalur 1 (via cookie + sandi lama).
     - Jika gagal (`NO_SESSION` / `SESSION_EXPIRED` / `WRONG_PASSWORD`) → cek `reset_link` manual atau `email_message` GAS terbaru (< 15 menit) → Jalur 2 (HTTP via `nftoken` + simpan cookie sesi baru).
     - Jika belum ada link & `auto_fallback_bot === true` → otomatis panggil `triggerReset(tenantId, accountId, targetBot)` (Jalur 3 fallback ke Bot).
     - Jika sukses via Jalur 1 atau 2 → panggil `this.update(tenantId, accountId, { account_password: newPassword, status: nextState.status })` agar logika clear slot & task cleanup berjalan persis sama seperti saat bot selesai!
     - Simpan cookie sesi baru (bila ada `Set-Cookie` `NetflixId`/`SecureNetflixId`) ke `account_session` dan bersihkan `netflixDetailsCache`.
3. **Edit — `apps/api/src/modules/account/account.controller.ts`**
   - Tambah `@Post(':id/reset-http')`.
4. **Edit — `apps/dashboard/src/services/account.service.ts`**
   - Tambah `resetPasswordHttp(accountId, payload)`.
5. **Edit — `apps/dashboard/src/routes/dashboard/account/$slug.tsx`**
   - Tambah item menu **`Reset via HTTP`** tepat di bawah `Reset Now` + dialog konfirmasi (dengan input opsional sandi baru & link reset + checkbox auto-fallback ke Bot).

---

## 6. Catatan Keamanan & Anti-Spam
- **Cooldown 30 detik per akun** untuk mencegah double-click / reset beruntun.
- **Sandi baru hanya dicatat setelah `growthChangePassword.userJourneyNodeName === "YOUR_ACCOUNT"`** — jika ditolak (misal sandi lama salah atau sesi mati), DB tidak diubah sebelum fallback berhasil.
- **Pembaruan Cookie Otomatis:** Karena `signOutOfAllDevices: true` berpotensi merotasi cookie sesi, backend selalu menangkap `Set-Cookie` dari respons `ChangePassword` (dan dari `GET` link `nftoken`) lalu menggabungkannya kembali ke `account_session` agar fitur *Detail Akun*, *Edit Profil*, *Token Login*, dan *Reload via HTTP* tetap aktif setelah reset!
- **Tidak pernah mem-bypass reCAPTCHA:** Permintaan email baru lewat `/id/loginhelp` didelegasikan secara sah ke fallback Bot Playwright jika memang diperlukan.
