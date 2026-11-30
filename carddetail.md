# Blueprint Implementasi: Tombol "Detail Akun" Real-Time (Netflix HTTP)

Dokumen ini merangkum analisis temuan dari [`detailnetflixhttp.md`](./detailnetflixhttp.md) serta rencana implementasi end-to-end untuk menambahkan tombol **"Detail Akun"** di bagian bawah Card Akun Netflix pada Dashboard Volvecapital (`apps/dashboard` + `apps/api`).

---

## 1. Analisis Temuan `detailnetflixhttp.md`

### A. Yang Terbukti Berhasil 100% via HTTP Mentah (Tanpa Browser/Playwright)
| Operasi | Endpoint / Mekanisme | Status | Relevansi untuk Volvecapital |
|---|---|---|---|
| **Daftar Profil & Status PIN** | `POST https://www.netflix.com/graphql` (`useProfilesSummaryQuery`) | ✅ Terbukti | Dipakai untuk mengambil `GUID` profil owner **sekaligus** menampilkan daftar profil real-time + status `isPinLocked` |
| **Detail Akun & Billing** | `GET https://www.netflix.com/settings/{GUID_OWNER}` | ✅ Terbukti | **Inti fitur ini** — mengembalikan HTML (~442 KB) yang memuat JSON tertanam berisi `nextBillingDate`, `planPrice`, `planId`, `videoQuality` |
| **Bulk Rename / Hapus Profil** | `POST /api/aui/pathEvaluator/web/%5E2.0.0` (Shakti `simpleSetup`) | ✅ Terbukti | Potensi tahap 2: reset/rename 5 profil dalam 1 HTTP request |
| **Tambah Profil** | `POST https://www.netflix.com/graphql` (`AkiraAddProfileMutation`) | ✅ Terbukti | Potensi tahap 2: pulihkan profil yang terhapus pembeli |
| **Pasang / Hapus PIN** | Rantai MFA Password + Enkripsi ALE/JWE + `UpdateProfileAccessPin` | ⏳ Rantai dipetakan | Masih butuh uji end-to-end dengan password akun yang terverifikasi |
| **Signup Akun Baru** | — | ❌ Tidak bisa | Tetap via browser/manual |

### B. Poin Kunci Integrasi dengan Sistem Volvecapital
1. **Cookie Sesi Sudah Ada di Database (`account_session`)**
   - Di `apps/api/src/modules/account/account.service.ts` (fungsi `getNetflixToken`), sistem sudah menyimpan cookie Netflix per akun di tabel `account_session` dengan:
     - `platform = 'netflix'`
     - `identifier = email.toLowerCase().replace(/[.@]/g, '_')`
     - `session_data.cookies` berisi array objek cookie Playwright (`{ name, value, domain, ... }`).
2. **Perbedaan Penting Cookie Header vs `getNetflixToken` Lama**
   - Pada `getNetflixToken` (iOS API), kode hanya mengirim 3 cookie (`NetflixId`, `SecureNetflixId`, `nfvdid`).
   - Berdasarkan `detailnetflixhttp.md` Bagian 1.1 & 1.4, untuk endpoint web `www.netflix.com` (`graphql` dan `/settings/{GUID}`), **wajib menggabungkan SEMUA cookie domain `netflix.com`** ke header `Cookie:`.
3. **Mendapatkan `GUID_OWNER` Otomatis (Karena Belum Disimpan di DB)**
   - Database saat ini belum menyimpan `GUID` profil Netflix.
   - Maka alurnya dilakukan dalam **2 langkah otomatis di backend (< 1,5 detik)**:
     1. `POST /graphql` (`useProfilesSummaryQuery`) → dapatkan daftar profil (`guid`, `name`, `isPinLocked`, `isAccountOwner`) dan tentukan `GUID_OWNER`.
     2. `GET /settings/{GUID_OWNER}` → ekstrak `nextBillingDate`, `planPrice`, `planId`, `videoQuality`.
   - **Fallback Cerdas:** Jika suatu saat Netflix mengganti `persistedQuery.id` atau `app-version` sehingga GraphQL gagal, backend otomatis melakukan fallback ke `GET https://www.netflix.com/youraccount` / `GET https://www.netflix.com/account/membership` untuk mengekstrak `ownerGuid` dan detail paket langsung dari HTML.
4. **Aturan Anti-Spam & Keamanan (Sangat Penting!)**
   - **On-Demand Only:** Request HTTP ke Netflix **HANYA** dipicu saat admin mengklik tombol **"Detail Akun"** pada satu kartu tertentu. Jangan pernah auto-fetch untuk semua kartu saat halaman dimuat.
   - **In-Memory Cache + Cooldown:** Simpan hasil fetch di cache backend selama **3 menit** per `accountId`, dan batasi tombol *Refresh Paksa* minimal **15 detik** per akun agar tidak terkena rate-limit / flag spam Netflix.
   - **Sanitasi Data Sensitif:** Halaman `/settings/{GUID}` mengandung sebagian info metode bayar & token internal — backend **tidak boleh** mengembalikan raw HTML atau cookie ke frontend, hanya JSON terstruktur yang bersih.

---

## 2. Arsitektur Alur Data (End-to-End)

```mermaid
sequenceDiagram
    participant Admin as Admin Dashboard ($slug.tsx)
    participant API as NestJS API (AccountController)
    participant DB as Postgres (account_session)
    participant NF as Netflix (www.netflix.com)

    Admin->>API: GET /account/:id/netflix-details
    API->>API: Cek in-memory cache (TTL 3 menit)
    alt Cache Hit & !forceRefresh
        API-->>Admin: Return cached NetflixLiveDetails
    else Cache Miss / forceRefresh
        API->>DB: Ambil Account + AccountSession (platform='netflix')
        alt Session tidak ada / tidak ada NetflixId
            API-->>Admin: 400 / status: NO_SESSION
        else Cookie tersedia
            API->>NF: 1. POST /graphql (useProfilesSummaryQuery) + All Netflix Cookies
            NF-->>API: Daftar profil (guid, name, isPinLocked) -> ambil GUID_OWNER
            API->>NF: 2. GET /settings/{GUID_OWNER} + All Netflix Cookies
            alt Redirect ke /login atau HTML login
                API-->>Admin: status: SESSION_EXPIRED
            else HTML Settings Valid
                API->>API: Parse nextBillingDate, planPrice, planId, videoQuality + Map nama paket
                API->>API: Simpan ke cache (3 menit)
                API-->>Admin: JSON NetflixLiveDetails (bersih, tanpa cookie/HTML)
            end
        end
    end
```

---

## 3. Desain UI: Card Akun & Modal "Detail Akun"

### A. Posisi Tombol di Card Akun
Di file `apps/dashboard/src/routes/dashboard/account/$slug.tsx` (sekitar baris 1990–2000), tepat di bawah kotak **Statistik Finansial** dan tombol **`Profil ( 5 )`**:

```text
┌────────────────────────────────────────────────┐
│  [ Statistik Finansial ]                       │
│  Modal: Rp 174.000   | Pendapatan: Rp 383.400  │
│  Laba:  Rp 209.400   | ROI: 120%               │
├────────────────────────────────────────────────┤
│  [ 👤 Profil ( 5 ) ]                           │
│  [ 🔍 Detail Akun ]   <-- Khusus produk Netflix│
└────────────────────────────────────────────────┘
```

*(Opsional: bisa juga ditaruh sejajar `grid grid-cols-2 gap-2` antara `Profil ( 5 )` dan `Detail Akun` agar tinggi kartu tetap ringkas).*

### B. Isi Modal "Detail Akun Netflix (Real-Time)"
Saat tombol diklik, modal terbuka langsung dengan loading skeleton, lalu menampilkan:
1. **Header & Status Koneksi:**
   - Email akun + Badge **Sesi Aktif** (hijau) / **Cookie Kedaluwarsa** (merah) / **Belum Ada Cookie** (kuning).
   - Timestamp terakhir dicek + tombol **Refresh** (dengan cooldown 15 detik).
2. **Informasi Paket & Billing Asli Netflix:**
   - **Paket:** misal `Standard` (`planId: 3088`)
   - **Harga Paket:** `Rp120.000`
   - **Kualitas Video:** `HD` / `Ultra HD` / `SD`
   - **Next Billing Date (Netflix):** `30 Desember 2026`
   - **Perbandingan dengan DB Lokal (`Subs End`):** tampilkan indikator cocok (✅) atau berbeda (⚠️) agar admin langsung tahu jika tanggal `Subs End` di dashboard meleset dari tanggal tagihan Netflix sebenarnya.
3. **Daftar Profil Real-Time di Netflix (Bonus dari Langkah 1):**
   - Nama masing-masing profil di Netflix saat ini + badge **🔒 PIN Aktif** / **🔓 Tanpa PIN**.
   - Membantu admin langsung mendeteksi jika pembeli mengubah nama profil atau memasang PIN tanpa izin!

---

## 4. Kontrak API & Struktur Response

### Endpoint Baru
- **Method & Path:** `GET /account/:id/netflix-details`
- **Query Opsional:** `?refresh=true` (bypass cache jika melewati cooldown 15 detik)
- **Permission:** `@RequirePermissions('account.view')`
- **Headers:** `Authorization: VC {token}`, `x-tenant-id: {tenantId}`

### Response JSON (`200 OK`)
```json
{
  "status": "OK",
  "email": "renakart.oyono@gmail.com",
  "ownerGuid": "32OVJE6H2BEADGD7HXDN6RJJMY",
  "planName": "Standard",
  "planId": "3088",
  "planPrice": "Rp120.000",
  "videoQuality": "HD",
  "nextBillingDate": "30 Desember 2026",
  "isMembershipActive": true,
  "profiles": [
    { "guid": "32OVJE6H2BEADGD7HXDN6RJJMY", "name": "A", "isPinLocked": false, "isOwner": true },
    { "guid": "DTMPDHN7JJA7ZGCWO33DERJLYA", "name": "B", "isPinLocked": true, "isOwner": false }
  ],
  "dbSubscriptionExpiry": "2026-12-08T00:00:00.000Z",
  "source": "live",
  "fetchedAt": "2026-11-30T04:50:00.000Z"
}
```

### Kemungkinan Status Error / Non-OK (Terstruktur agar UI Mudah Menampilkan Pesan)
- `status: "NO_SESSION"` → Belum ada cookie tersimpan di `account_session` (sarankan tombol *Sync Cookies* / *Import Cookies*).
- `status: "SESSION_EXPIRED"` → Cookie ada, tapi Netflix me-redirect ke `/login` (cookie sudah mati/logout).
- `status: "RATE_LIMITED"` → Akun sedang kena error umum / 429 / cooldown Netflix (sarankan tunggu beberapa saat, jangan spam).

---

## 5. Implementasi Kode Lengkap

### Bagian A: Backend (`apps/api`)

#### 1. Buat Helper Baru: `apps/api/src/modules/account/netflix-http.helper.ts`
```typescript
import * as crypto from 'crypto';

export interface NetflixProfileSummary {
  guid: string;
  name: string;
  isPinLocked: boolean;
  isOwner: boolean;
}

export interface NetflixLiveDetailsResult {
  status: 'OK' | 'NO_SESSION' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'ERROR';
  message?: string;
  email: string;
  ownerGuid?: string | null;
  planName?: string | null;
  planId?: string | null;
  planPrice?: string | null;
  videoQuality?: string | null;
  nextBillingDate?: string | null;
  isMembershipActive?: boolean;
  profiles?: NetflixProfileSummary[];
  dbSubscriptionExpiry?: Date | string | null;
  source?: 'live' | 'cache';
  fetchedAt: string;
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

// Bisa dioverride lewat .env jika Netflix update build web
const APP_VERSION = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';
const PROFILES_PQ_ID =
  process.env.NETFLIX_PROFILES_PQ_ID || '2d907549-08ae-495b-a2c8-6777d38e9e0f';

/**
 * Gabungkan SEMUA cookie domain netflix.com menjadi satu header Cookie:
 */
export function buildNetflixWebCookieHeader(cookies: any[]): string | null {
  if (!Array.isArray(cookies) || cookies.length === 0) return null;

  const nfCookies = cookies.filter(
    (c) =>
      c &&
      c.name &&
      c.value !== undefined &&
      c.value !== '' &&
      (!c.domain || String(c.domain).includes('netflix.com')),
  );

  const hasNetflixId = nfCookies.some((c) => c.name === 'NetflixId');
  if (!hasNetflixId) return null;

  // Deduplikasi berdasarkan nama cookie (utamakan entri terakhir)
  const map = new Map<string, string>();
  for (const c of nfCookies) {
    map.set(c.name, String(c.value));
  }

  return Array.from(map.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

/**
 * Mapping nama paket berdasarkan planId, planPrice, dan videoQuality
 * (Mengacu pada tabel detailnetflixhttp.md Bagian 6 + konstanta reload.ts)
 */
export function resolveNetflixPlanName(
  planId?: string | null,
  planPrice?: string | null,
  videoQuality?: string | null,
): string | null {
  if (planId === '4120') return 'Mobile (Ponsel)';
  if (planId === '3088') return 'Standard';

  const digits = (planPrice || '').replace(/\D/g, '');
  const quality = (videoQuality || '').toLowerCase();

  if (digits === '54000') return 'Mobile (Ponsel)';
  if (digits === '65000') return 'Basic (Dasar)';
  if (digits === '120000') return 'Standard';
  if (digits === '186000' || quality.includes('ultra') || quality.includes('4k')) {
    return 'Premium (4K)';
  }
  if (quality === 'hd' || quality === 'full hd') return 'Standard';
  if (quality === 'sd') return 'Mobile / Basic';

  return planId ? `Plan #${planId}` : null;
}

/**
 * Decode unicode escape sederhana dari JSON tertanam di HTML Netflix (misal \x20 atau \u00a0)
 */
function cleanNetflixJsonString(raw?: string | null): string | null {
  if (!raw) return null;
  return raw
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\u00a0/g, ' ')
    .trim();
}

/**
 * Langkah 1: Ambil daftar profil + ownerGuid via GraphQL useProfilesSummaryQuery
 */
export async function fetchNetflixProfilesSummary(
  cookieHeader: string,
): Promise<{ ok: boolean; expired?: boolean; rateLimited?: boolean; profiles: NetflixProfileSummary[]; ownerGuid: string | null }> {
  const body = {
    operationName: 'useProfilesSummaryQuery',
    variables: { profileIconSize: 'SQUARE_320' },
    extensions: {
      persistedQuery: {
        id: PROFILES_PQ_ID,
        version: 102,
      },
    },
  };

  const response = await fetch('https://www.netflix.com/graphql', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: '*/*',
      'User-Agent': DEFAULT_UA,
      Origin: 'https://www.netflix.com',
      Referer: 'https://www.netflix.com/ManageProfiles',
      'x-netflix.context.app-version': APP_VERSION,
      'x-netflix.context.hawkins-version': HAWKINS_VERSION,
      'x-netflix.context.locales': 'id-id',
      'x-netflix.context.operation-name': 'useProfilesSummaryQuery',
      'x-netflix.context.ui-flavor': 'akira',
      'x-netflix.request.attempt': '1',
      'x-netflix.request.client.context': '{"appstate":"foreground"}',
      'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
      'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
      Cookie: cookieHeader,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });

  if (response.status === 429 || response.status === 403) {
    return { ok: false, rateLimited: true, profiles: [], ownerGuid: null };
  }
  if (response.status === 401) {
    return { ok: false, expired: true, profiles: [], ownerGuid: null };
  }

  const text = await response.text();
  if (!response.ok) {
    return { ok: false, profiles: [], ownerGuid: null };
  }

  try {
    const json = JSON.parse(text);
    const rawProfiles = json?.data?.account?.profiles;
    if (!Array.isArray(rawProfiles) || rawProfiles.length === 0) {
      // Cek jika GraphQL mengembalikan error unauthorized
      const errMsg = JSON.stringify(json?.errors || '').toLowerCase();
      if (errMsg.includes('unauth') || errMsg.includes('not logged')) {
        return { ok: false, expired: true, profiles: [], ownerGuid: null };
      }
      return { ok: false, profiles: [], ownerGuid: null };
    }

    const profiles: NetflixProfileSummary[] = rawProfiles.map((p: any, idx: number) => ({
      guid: String(p.guid || ''),
      name: String(p.name || `Profile ${idx + 1}`),
      isPinLocked: Boolean(p.isPinLocked),
      isOwner: Boolean(p.isAccountOwner ?? idx === 0),
    }));

    const owner = profiles.find((p) => p.isOwner) || profiles[0];
    return {
      ok: true,
      profiles,
      ownerGuid: owner?.guid || null,
    };
  } catch {
    return { ok: false, profiles: [], ownerGuid: null };
  }
}

/**
 * Langkah 2: GET https://www.netflix.com/settings/{GUID_OWNER} (atau fallback /youraccount)
 * dan ekstrak nextBillingDate, planPrice, planId, videoQuality
 */
export async function fetchNetflixSettingsDetail(
  cookieHeader: string,
  ownerGuid?: string | null,
): Promise<{
  ok: boolean;
  expired?: boolean;
  rateLimited?: boolean;
  nextBillingDate: string | null;
  planPrice: string | null;
  planId: string | null;
  videoQuality: string | null;
  isMembershipActive: boolean;
  detectedOwnerGuid?: string | null;
}> {
  const targetUrl = ownerGuid
    ? `https://www.netflix.com/settings/${encodeURIComponent(ownerGuid)}`
    : 'https://www.netflix.com/youraccount';

  const response = await fetch(targetUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      Cookie: cookieHeader,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (response.status === 429 || response.status === 403) {
    return {
      ok: false,
      rateLimited: true,
      nextBillingDate: null,
      planPrice: null,
      planId: null,
      videoQuality: null,
      isMembershipActive: false,
    };
  }

  const finalUrl = response.url || '';
  const html = await response.text();

  // Deteksi redirect ke halaman login -> cookie sudah mati
  if (
    finalUrl.includes('/login') ||
    finalUrl.includes('/id/login') ||
    (html.includes('data-uia="login-field"') && !html.includes('planPrice'))
  ) {
    return {
      ok: false,
      expired: true,
      nextBillingDate: null,
      planPrice: null,
      planId: null,
      videoQuality: null,
      isMembershipActive: false,
    };
  }

  const nextBillingDate = cleanNetflixJsonString(
    html.match(/"nextBillingDate"\s*:\s*"([^"]+)"/)?.[1],
  );
  const planPrice = cleanNetflixJsonString(
    html.match(/"planPrice"\s*:\s*"([^"]+)"/)?.[1],
  );
  const planId = cleanNetflixJsonString(
    html.match(/"planId"\s*:\s*"([^"]+)"/)?.[1] ||
      html.match(/"planId"\s*:\s*(\d+)/)?.[1],
  );
  const videoQuality = cleanNetflixJsonString(
    html.match(/"videoQuality"\s*:\s*"([^"]+)"/)?.[1],
  );
  const detectedOwnerGuid = cleanNetflixJsonString(
    html.match(/"ownerGuid"\s*:\s*"([A-Z0-9]+)"/)?.[1],
  );

  // Cek status aktif berdasarkan keberadaan nextBillingDate atau membershipStatus
  const membershipStatusMatch = html.match(/"membershipStatus"\s*:\s*"([^"]+)"/)?.[1];
  const isMembershipActive = membershipStatusMatch
    ? membershipStatusMatch === 'CURRENT_MEMBER'
    : Boolean(nextBillingDate);

  return {
    ok: Boolean(planPrice || planId || nextBillingDate || membershipStatusMatch),
    nextBillingDate,
    planPrice,
    planId,
    videoQuality,
    isMembershipActive,
    detectedOwnerGuid,
  };
}
```

#### 2. Tambahkan Method di `apps/api/src/modules/account/account.service.ts`
Tambahkan in-memory cache + cooldown di properti class `AccountService`:

```typescript
import {
  buildNetflixWebCookieHeader,
  fetchNetflixProfilesSummary,
  fetchNetflixSettingsDetail,
  NetflixLiveDetailsResult,
  resolveNetflixPlanName,
} from './netflix-http.helper';

// Di dalam class AccountService:
private netflixDetailsCache: Map<
  string,
  { data: NetflixLiveDetailsResult; cachedAt: number }
> = new Map();
private readonly NETFLIX_DETAILS_CACHE_TTL_MS = 3 * 60 * 1000; // 3 menit
private readonly NETFLIX_DETAILS_REFRESH_COOLDOWN_MS = 15 * 1000; // 15 detik
```

Lalu tambahkan method `getNetflixLiveDetails`:

```typescript
async getNetflixLiveDetails(
  tenantId: string,
  accountId: string,
  forceRefresh = false,
): Promise<NetflixLiveDetailsResult> {
  const cacheKey = `${tenantId}:${accountId}`;
  const cached = this.netflixDetailsCache.get(cacheKey);
  const now = Date.now();

  if (cached) {
    const age = now - cached.cachedAt;
    if (!forceRefresh && age < this.NETFLIX_DETAILS_CACHE_TTL_MS) {
      return { ...cached.data, source: 'cache' };
    }
    if (forceRefresh && age < this.NETFLIX_DETAILS_REFRESH_COOLDOWN_MS) {
      const waitSec = Math.ceil((this.NETFLIX_DETAILS_REFRESH_COOLDOWN_MS - age) / 1000);
      return {
        ...cached.data,
        source: 'cache',
        message: `Tunggu ${waitSec} detik sebelum refresh ulang agar tidak kena rate-limit Netflix.`,
      };
    }
  }

  // 1. Ambil akun + email (read-only transaction, commit cepat)
  const accountTx = await this.postgresProvider.transaction();
  let email = '';
  let dbSubscriptionExpiry: Date | null = null;
  try {
    await this.postgresProvider.setSchema(tenantId, accountTx);
    const account = await this.accountRepository.findByPk(accountId, {
      include: [{ model: Email, as: 'email' }],
      transaction: accountTx,
    });
    if (!account) {
      throw new NotFoundException('Account not found');
    }
    email = account.email?.email || '';
    dbSubscriptionExpiry = account.subscription_expiry || null;
    await accountTx.commit();
  } catch (error) {
    await accountTx.rollback();
    throw error;
  }

  // 2. Ambil cookie sesi dari tabel account_session
  const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
  let sessionData: any = null;
  const sessionTx = await this.postgresProvider.transaction();
  try {
    await this.postgresProvider.setSchema(tenantId, sessionTx);
    const session = await this.accountSessionRepository.findOne({
      where: { platform: 'netflix', identifier: emailFileName },
      transaction: sessionTx,
    });
    sessionData = session?.session_data || null;
    await sessionTx.commit();
  } catch (error) {
    await sessionTx.rollback();
    throw error;
  }

  const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
  if (!cookieHeader) {
    return {
      status: 'NO_SESSION',
      message: 'Cookie sesi Netflix belum tersimpan untuk akun ini. Silakan Sync Cookies atau Import Cookies terlebih dahulu.',
      email,
      dbSubscriptionExpiry,
      fetchedAt: new Date().toISOString(),
    };
  }

  try {
    // 3. Langkah 1: Ambil daftar profil & GUID_OWNER via GraphQL
    const profileRes = await fetchNetflixProfilesSummary(cookieHeader);
    if (profileRes.rateLimited) {
      return {
        status: 'RATE_LIMITED',
        message: 'Netflix membatasi request sementara (403/429). Tunggu beberapa menit sebelum mencoba lagi.',
        email,
        dbSubscriptionExpiry,
        fetchedAt: new Date().toISOString(),
      };
    }
    if (profileRes.expired) {
      return {
        status: 'SESSION_EXPIRED',
        message: 'Cookie sesi Netflix sudah kedaluwarsa/logout. Silakan login ulang di bot atau import cookie baru.',
        email,
        dbSubscriptionExpiry,
        fetchedAt: new Date().toISOString(),
      };
    }

    // 4. Langkah 2: GET /settings/{GUID_OWNER} (jika GraphQL gagal karena build berubah, otomatis fallback /youraccount)
    let settingsRes = await fetchNetflixSettingsDetail(cookieHeader, profileRes.ownerGuid);

    // Jika fallback /youraccount menemukan ownerGuid tapi belum dapat planPrice, hit /settings/{detectedOwnerGuid}
    if (!settingsRes.ok && !settingsRes.expired && !settingsRes.rateLimited && settingsRes.detectedOwnerGuid) {
      settingsRes = await fetchNetflixSettingsDetail(cookieHeader, settingsRes.detectedOwnerGuid);
    }

    if (settingsRes.rateLimited) {
      return {
        status: 'RATE_LIMITED',
        message: 'Netflix membatasi akses halaman settings (403/429). Tunggu beberapa menit.',
        email,
        dbSubscriptionExpiry,
        fetchedAt: new Date().toISOString(),
      };
    }

    if (settingsRes.expired) {
      return {
        status: 'SESSION_EXPIRED',
        message: 'Cookie sesi Netflix sudah mati (diarahkan ke halaman login). Silakan perbarui cookie akun ini.',
        email,
        dbSubscriptionExpiry,
        fetchedAt: new Date().toISOString(),
      };
    }

    const result: NetflixLiveDetailsResult = {
      status: settingsRes.ok ? 'OK' : 'ERROR',
      message: settingsRes.ok
        ? undefined
        : 'Berhasil terhubung, namun detail paket tidak ditemukan di halaman settings (kemungkinan akun belum aktif/paused).',
      email,
      ownerGuid: profileRes.ownerGuid || settingsRes.detectedOwnerGuid || null,
      planName: resolveNetflixPlanName(
        settingsRes.planId,
        settingsRes.planPrice,
        settingsRes.videoQuality,
      ),
      planId: settingsRes.planId,
      planPrice: settingsRes.planPrice,
      videoQuality: settingsRes.videoQuality,
      nextBillingDate: settingsRes.nextBillingDate,
      isMembershipActive: settingsRes.isMembershipActive,
      profiles: profileRes.profiles,
      dbSubscriptionExpiry,
      source: 'live',
      fetchedAt: new Date().toISOString(),
    };

    if (result.status === 'OK') {
      this.netflixDetailsCache.set(cacheKey, { data: result, cachedAt: now });
    }

    return result;
  } catch (err: any) {
    this.logger.error(
      `[NetflixLiveDetails] Error fetching details for ${email}: ${err.message}`,
      err.stack,
      'AccountService',
    );
    return {
      status: 'ERROR',
      message: `Gagal menghubungi Netflix: ${err.message}`,
      email,
      dbSubscriptionExpiry,
      fetchedAt: new Date().toISOString(),
    };
  }
}
```

#### 3. Daftarkan Endpoint di `apps/api/src/modules/account/account.controller.ts`
Tepat di bawah `@Get(':id/netflix-token')`:

```typescript
@Get(':id/netflix-details')
@RequirePermissions('account.view')
getNetflixLiveDetails(
  @Param('id') id: string,
  @Query('refresh') refresh: string,
  @Request() request: AppRequest,
) {
  return this.accountService.getNetflixLiveDetails(
    request.tenant_id!,
    id,
    refresh === 'true',
  );
}
```

---

### Bagian B: Frontend (`apps/dashboard`)

#### 1. Tambah Interface & Service Method di `apps/dashboard/src/services/account.service.ts`
```typescript
export interface NetflixLiveProfile {
  guid: string
  name: string
  isPinLocked: boolean
  isOwner: boolean
}

export interface NetflixLiveDetails {
  status: 'OK' | 'NO_SESSION' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'ERROR'
  message?: string
  email: string
  ownerGuid?: string | null
  planName?: string | null
  planId?: string | null
  planPrice?: string | null
  videoQuality?: string | null
  nextBillingDate?: string | null
  isMembershipActive?: boolean
  profiles?: NetflixLiveProfile[]
  dbSubscriptionExpiry?: string | null
  source?: 'live' | 'cache'
  fetchedAt: string
}

// Di dalam return AccountServiceGenerator:
getNetflixLiveDetails: async (
  accountId: string,
  forceRefresh = false,
): Promise<NetflixLiveDetails> => {
  const response = await generateApiFetch(
    apiUrl,
    accessToken,
    tenantId,
    `/account/${accountId}/netflix-details`,
    forceRefresh ? { refresh: 'true' } : undefined,
  )
  const data = await parseApiResponse(response)
  if (!response.ok) {
    throw new Error(data.message || 'Gagal mengambil detail akun Netflix')
  }
  return data
},
```

#### 2. Buat Komponen Modal: `apps/dashboard/src/components/netflix-account-detail-dialog.tsx`
```tsx
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  MonitorPlay,
  RefreshCw,
  ShieldAlert,
  Unlock,
  Users,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { NetflixLiveDetails } from '@/services/account.service'

interface NetflixAccountDetailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  email?: string
  dbSubsEnd?: string
  data: NetflixLiveDetails | null
  isLoading: boolean
  onRefresh: () => void
}

export function NetflixAccountDetailDialog({
  open,
  onOpenChange,
  email,
  dbSubsEnd,
  data,
  isLoading,
  onRefresh,
}: NetflixAccountDetailDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="text-base">Detail Akun Netflix (Live)</DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                {email || data?.email}
              </DialogDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={isLoading}
              onClick={onRefresh}
              className="cursor-pointer"
            >
              <RefreshCw className={`size-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </DialogHeader>

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-10 gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" />
            <p className="text-sm">Menghubungi Netflix via HTTP cookie...</p>
          </div>
        ) : !data ? null : data.status !== 'OK' ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 space-y-2">
            <div className="flex items-center gap-2 text-destructive font-semibold text-sm">
              {data.status === 'SESSION_EXPIRED' || data.status === 'NO_SESSION' ? (
                <ShieldAlert className="size-4" />
              ) : (
                <AlertTriangle className="size-4" />
              )}
              <span>
                {data.status === 'NO_SESSION' && 'Cookie Belum Tersedia'}
                {data.status === 'SESSION_EXPIRED' && 'Cookie Sesi Kedaluwarsa'}
                {data.status === 'RATE_LIMITED' && 'Rate Limit Netflix'}
                {data.status === 'ERROR' && 'Gagal Membaca Detail Akun'}
              </span>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {data.message || 'Terjadi kesalahan saat mengambil data dari Netflix.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Status Banner */}
            <div className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-500" />
                <span className="font-medium">
                  {data.isMembershipActive ? 'Keanggotaan Aktif' : 'Status Tidak Aktif / Berakhir'}
                </span>
              </div>
              <Badge variant="secondary" className="text-[10px]">
                {data.source === 'cache' ? 'Cache (< 3 mnt)' : 'Live HTTP'}
              </Badge>
            </div>

            {data.message && (
              <p className="text-xs text-amber-500">{data.message}</p>
            )}

            {/* Grid Detail Paket & Billing */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md border p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <CreditCard className="size-3.5" />
                  Paket & Harga
                </div>
                <p className="font-semibold text-sm">
                  {data.planName || '-'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {data.planPrice || '-'} {data.planId ? `(ID: ${data.planId})` : ''}
                </p>
              </div>

              <div className="rounded-md border p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <MonitorPlay className="size-3.5" />
                  Kualitas Video
                </div>
                <p className="font-semibold text-sm">{data.videoQuality || '-'}</p>
                <p className="text-xs text-muted-foreground">Real-time dari /settings</p>
              </div>

              <div className="rounded-md border p-3 space-y-1 col-span-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Calendar className="size-3.5" />
                    Tanggal Tagihan Berikutnya (Netflix)
                  </div>
                  {dbSubsEnd && (
                    <span className="text-[11px] text-muted-foreground">
                      DB Subs End: <strong className="text-foreground">{dbSubsEnd}</strong>
                    </span>
                  )}
                </div>
                <p className="font-bold text-base">
                  {data.nextBillingDate || 'Tidak ada tagihan terjadwal'}
                </p>
              </div>
            </div>

            {/* Daftar Profil Real-Time */}
            {data.profiles && data.profiles.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  <Users className="size-3.5" />
                  Profil Aktif di Netflix ({data.profiles.length})
                </div>
                <div className="rounded-md border divide-y">
                  {data.profiles.map((prof) => (
                    <div
                      key={prof.guid}
                      className="flex items-center justify-between px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{prof.name}</span>
                        {prof.isOwner && (
                          <Badge variant="outline" className="text-[10px] py-0">
                            Owner
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {prof.isPinLocked ? (
                          <Badge variant="secondary" className="text-[10px] gap-1">
                            <Lock className="size-3" /> PIN Aktif
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
                            <Unlock className="size-3" /> Tanpa PIN
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <p className="text-[11px] text-muted-foreground text-right">
              Dicek: {new Date(data.fetchedAt).toLocaleString('id-ID')}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
```

#### 3. Pasang Tombol "Detail Akun" di `apps/dashboard/src/routes/dashboard/account/$slug.tsx`
1. **Tambah State & Mutation** (di dekat state `dialogNetflixTokenOpen`):
```tsx
const [dialogNetflixDetailOpen, setDialogNetflixDetailOpen] = useState(false)
const [netflixDetailAccount, setNetflixDetailAccount] = useState<Account | null>(null)
const [netflixLiveDetail, setNetflixLiveDetail] = useState<NetflixLiveDetails | null>(null)

const fetchNetflixDetailMutation = useMutation({
  mutationFn: async ({ accountId, refresh }: { accountId: string, refresh?: boolean }) => {
    return accountService.getNetflixLiveDetails(accountId, refresh)
  },
  onSuccess: (data) => {
    setNetflixLiveDetail(data)
  },
  onError: (err: Error) => {
    toast.error(err.message || 'Gagal mengambil detail akun Netflix')
  },
})

const handleOpenNetflixDetail = (account: Account) => {
  setNetflixDetailAccount(account)
  setNetflixLiveDetail(null)
  setDialogNetflixDetailOpen(true)
  fetchNetflixDetailMutation.mutate({ accountId: account.id, refresh: false })
}
```

2. **Tambahkan Tombol di Bawah `Profil ( 5 )`** (baris 1990–2001 di `$slug.tsx`):
```tsx
<div className={isNetflixProduct ? 'grid grid-cols-2 gap-2' : ''}>
  <Button
    variant="outline"
    onClick={() => handleProfileDetailClick(account)}
    className="w-full cursor-pointer"
  >
    <SquareUser className="size-4" />
    {' '}
    Profil
    {' '}
    {`( ${account.profile.length || 0} )`}
  </Button>

  {isNetflixProduct && (
    <Button
      variant="outline"
      onClick={() => handleOpenNetflixDetail(account)}
      className="w-full cursor-pointer"
    >
      <Info className="size-4" />
      {' '}
      Detail Akun
    </Button>
  )}
</div>
```

3. **Render Modal (di luar loop `.map()`, cukup 1 instance di halaman)**:
```tsx
<NetflixAccountDetailDialog
  open={dialogNetflixDetailOpen}
  onOpenChange={setDialogNetflixDetailOpen}
  email={netflixDetailAccount?.email.email}
  dbSubsEnd={
    netflixDetailAccount?.subscription_expiry
      ? formatDate(netflixDetailAccount.subscription_expiry)
      : undefined
  }
  data={netflixLiveDetail}
  isLoading={fetchNetflixDetailMutation.isPending}
  onRefresh={() => {
    if (netflixDetailAccount) {
      fetchNetflixDetailMutation.mutate({
        accountId: netflixDetailAccount.id,
        refresh: true,
      })
    }
  }}
/>
```

---

## 6. Checklist Pengujian Sebelum Production

1. **Akun dengan Cookie Valid (Aktif):**
   - Klik **Detail Akun** → muncul paket (`Standard` / `Mobile` / `Premium`), `planPrice`, `planId`, `videoQuality`, `nextBillingDate`, dan daftar profil real-time + status PIN dalam ~1–2 detik.
2. **Cache & Anti-Spam:**
   - Tutup modal lalu klik lagi dalam < 3 menit → langsung tampil instan (`Cache (< 3 mnt)`), tanpa request ulang ke Netflix.
   - Klik **Refresh** dua kali berturut-turut dalam < 15 detik → ditahan cooldown.
3. **Akun Tanpa Cookie / Cookie Mati:**
   - Akun tanpa baris di `account_session` → muncul pesan rapi `Cookie Belum Tersedia` (bukan crash 500).
   - Akun dengan cookie logout → muncul pesan `Cookie Sesi Kedaluwarsa`.
4. **Build Verification:**
   - `pnpm --filter @volvecapital/api build`
   - `pnpm --filter @volvecapital/dashboard build`

---

## 7. Peluang Pengembangan Tahap Lanjutan (Dari `detailnetflixhttp.md`)

Setelah tombol **Detail Akun** berjalan stabil, temuan lain di `detailnetflixhttp.md` bisa diintegrasikan ke dalam modal yang sama:
1. **Tombol "Sinkronkan Subs End":** Jika `nextBillingDate` dari Netflix berbeda dengan `Subs End` di database, admin bisa klik 1 tombol untuk menyamakan tanggal di DB.
2. **Tombol "Reset Nama 5 Profil (1-Klik HTTP)":** Menggunakan jalur `simpleSetup/newprofiles` (Bagian 4 `detailnetflixhttp.md`) tanpa membuka browser bot.
3. **Tombol "Tambah Profil Hilang":** Menggunakan `AkiraAddProfileMutation` (Bagian 5 `detailnetflixhttp.md`) jika salah satu profil terhapus pembeli.
