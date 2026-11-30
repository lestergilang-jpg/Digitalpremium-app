# Blueprint Implementasi: Edit, Hapus & Tambah Profil Netflix (HTTP) di Modal Detail Akun

Dokumen ini merangkum analisis **Bagian 4 (Bulk Rename & Hapus Profil via `simpleSetup`)** dan **Bagian 5 (Tambah Profil via `AkiraAddProfileMutation`)** dari [`detailnetflixhttp.md`](./detailnetflixhttp.md), serta blueprint implementasi lengkapnya ke dalam modal **Detail Akun Netflix (Live)** yang sudah ada di Volvecapital (`apps/api` + `apps/dashboard`).

---

## 1. Analisis Teknis Bagian 4 & 5 (`detailnetflixhttp.md`)

### A. Dua Jalur HTTP Netflix yang Digabungkan
| Aksi | Jalur HTTP Netflix | Karakteristik Penting |
|---|---|---|
| **Rename massal (sampai 5 profil sekaligus)** | **Bagian 4:** `GET /simplesetup/newprofiles` → `POST /api/aui/pathEvaluator/web/%5E2.0.0` (Shakti/Falcor) | 1 request untuk semua profil yang sudah punya GUID. Respons sukses: `"mode":"kidsprofiles"` |
| **Hapus profil (kosongkan nama)** | **Bagian 4.4:** Endpoint yang sama, isi `"value": ""` pada `profileXName` | Mengosongkan kolom = **menghapus profil tersebut**. Respons sukses: `"mode":"secondarylanguages"` |
| **Tambah profil baru (slot kosong → terisi)** | **Bagian 5:** `POST /graphql` (`AkiraAddProfileMutation`, `persistedQuery.id: "489e9257-27cd-4ae1-84c3-e5a63d3bb86f"`) | Dipakai saat jumlah profil saat ini `< 5` dan admin mengisi slot baru. Mendapat GUID baru otomatis + avatar default (`icon26`–`icon29`) |

### B. 5 Jebakan Teknis yang Wajib Ditangani di Backend
1. **Wajib Decode Penuh `authURL`:**
   - Di HTML `/simplesetup/newprofiles`, `authURL` ditulis dengan escape hex/slash (`\x3D`, `\x2B`, `\x2F`, `\/`).
   - Jika salah satu saja tidak di-decode, Netflix menolak dengan `{"code":"Unauthorized"}`. Panjang token valid ~77 karakter.
2. **Wajib Tangkap Cookie `profilesNewSession` dari `Set-Cookie`:**
   - Server men-set cookie baru `profilesNewSession` saat `GET /simplesetup/newprofiles`.
   - Di Node.js (`fetch`), wajib pakai `response.headers.getSetCookie()` (bukan `headers.get('set-cookie')`), lalu gabungkan ke header `Cookie:` saat `POST pathEvaluator`.
3. **Header `x-netflix.esn`:**
   - Format `NFCDCH-02-<32 char>`. Backend mencoba mengekstrak ESN dari HTML `simplesetup` terlebih dahulu, lalu fallback ke `process.env.NETFLIX_WEB_ESN` (disarankan isi di `apps/api/.env` dengan ESN asli dari browser), dan fallback terakhir generator deterministik.
4. **Slot 1 (`Owner`) Tidak Boleh Kosong:**
   - Profil pemilik akun tidak boleh dihapus. Wajib divalidasi di frontend dan backend (`ownerName.trim().length > 0`).
5. **Eventual Consistency (Delay Read-After-Write 1–2 Menit):**
   - Setelah submit berhasil, `useProfilesSummaryQuery` sering masih menampilkan nama lama selama 1–2 menit.
   - Solusi UI: begitu API mengembalikan `status: 'OK'`, modal langsung memperbarui daftar profil secara **optimistic** dengan nama baru + menampilkan catatan informasi bahwa cache server Netflix butuh 1–2 menit sebelum tombol *Refresh* mencerminkan nama baru.

---

## 2. Desain UX di Modal "Detail Akun Netflix (Live)"

### A. Mode Lihat (Default — Sama seperti sekarang + Tombol Baru)
```text
┌────────────────────────────────────────────────────────┐
│  👥 PROFIL AKTIF DI NETFLIX (5)        [ ✏️ Edit Profil ] │
├────────────────────────────────────────────────────────┤
│  A  [Owner]                               [🔒 PIN Aktif] │
│  B                                         🔓 Tanpa PIN  │
│  C                                         🔓 Tanpa PIN  │
│  D                                         🔓 Tanpa PIN  │
│  E                                         🔓 Tanpa PIN  │
└────────────────────────────────────────────────────────┘
```

### B. Mode Edit (Saat Tombol "Edit Profil" Diklik)
```text
┌────────────────────────────────────────────────────────┐
│  👥 EDIT PROFIL NETFLIX (5 SLOT)   [ Reset A-E ] [ Batal ]│
├────────────────────────────────────────────────────────┤
│  Slot 1 (Owner - Wajib) : [ A                      ]   │
│  Slot 2 (Profil 1)      : [ B                      ]   │
│  Slot 3 (Profil 2)      : [                        ] ⚠️ Akan dihapus
│  Slot 4 (Profil 3)      : [ D                      ]   │
│  Slot 5 (Profil 4)      : [ E                      ] ✨ Profil baru
├────────────────────────────────────────────────────────┤
│  ⚠️ Mengosongkan kolom akan MENGHAPUS profil tsb di    │
│     Netflix. Perubahan perlu 1–2 mnt untuk sync penuh. │
│                                                        │
│           [ Batal ]    [ ✅ Terapkan Perubahan ]        │
└────────────────────────────────────────────────────────┘
```

### Fitur UX Pintar di Mode Edit:
- **Selalu tampilkan 5 slot input** (`Slot 1` = Owner, `Slot 2–5` = Profil 1–4) meskipun akun saat ini baru punya 1–4 profil.
- **Indikator status real-time per slot:**
  - Nama berubah → badge biru `Rename`
  - Sebelumnya ada isi lalu dikosongkan → badge merah `Akan dihapus`
  - Sebelumnya kosong lalu diisi → badge hijau `Tambah baru`
- **Tombol cepat `Reset A-E`:** Sekali klik langsung mengisi ke-5 input menjadi `A`, `B`, `C`, `D`, `E`.
- **Tombol `Terapkan` otomatis disable** jika belum ada perubahan atau jika `Slot 1 (Owner)` kosong.
- **Konfirmasi tambahan jika ada penghapusan:** Jika ada minimal 1 profil yang akan dihapus, tombol berubah warna merah menjadi `Terapkan & Hapus X Profil`.

---

## 3. Arsitektur Alur Eksekusi Backend (Orchestrator)

```mermaid
flowchart TD
    A["POST /account/:id/netflix-profiles\nBody: { names: [s1, s2, s3, s4, s5] }"] --> B["Validasi: Slot 1 (Owner) wajib isi\n+ Cek cooldown anti-spam 30 detik"]
    B --> C["Ambil semua cookie netflix.com\ndari account_session"]
    C --> D["1. GET /simplesetup/newprofiles\nAmbil authURL (decoded), allocations,\nownerGuid + profile1..4Guid, cookie profilesNewSession"]
    D --> E{"Apakah ada slot existing\n(punya GUID) yang berubah\natau dikosongkan?"}
    E -- Ya --> F["2. POST /api/aui/pathEvaluator\n(Rename & Hapus sekaligus dalam 1 request)"]
    E -- Tidak --> G["Lewati pathEvaluator"]
    F --> H{"Apakah ada slot baru\n(belum punya GUID)\nyang diisi nama?"}
    G --> H
    H -- Ya --> I["3. Loop AkiraAddProfileMutation\n(POST /graphql + avatar icon26..29,\njeda 600ms tiap mutasi)"]
    H -- Tidak --> J["Selesai mutasi"]
    I --> J
    J --> K["Hapus netflixDetailsCache akun\nReturn daftar profil hasil perubahan + summary"]
```

---

## 4. Kontrak API

### Endpoint Baru
- **Method & Path:** `POST /account/:id/netflix-profiles`
- **Permission:** `@RequirePermissions('account.edit')` *(wajib izin edit, bukan view)*
- **Headers:** `Authorization: VC {token}`, `x-tenant-id: {tenantId}`, `Content-Type: application/json`

### Request Body
```json
{
  "names": ["A", "B", "", "D", "E"]
}
```
- `names`: Array tepat 5 string (`names[0]` = Owner, `names[1..4]` = Profil 1–4).
- String kosong `""` pada `names[1..4]` berarti **hapus profil** (jika sebelumnya ada) atau **biarkan kosong** (jika sebelumnya belum ada).
- `names[0]` (Owner) wajib tidak kosong.

### Response JSON (`200 OK`)
```json
{
  "status": "OK",
  "message": "Perubahan profil berhasil diterapkan ke Netflix. Sinkronisasi baca ulang di server Netflix membutuhkan 1–2 menit.",
  "actions": {
    "renamed": ["B"],
    "deleted": ["C"],
    "added": ["E"]
  },
  "profiles": [
    { "guid": "CRQCD3K7...", "name": "A", "isPinLocked": true, "isOwner": true },
    { "guid": "L54D647U...", "name": "B", "isPinLocked": false, "isOwner": false },
    { "guid": "57AZGXGQ...", "name": "D", "isPinLocked": false, "isOwner": false },
    { "guid": "3SKX5HLM...", "name": "E", "isPinLocked": false, "isOwner": false }
  ],
  "appliedAt": "2026-11-30T05:40:00.000Z"
}
```

---

## 5. Implementasi Kode Lengkap

### Bagian A: Backend (`apps/api`)

#### 1. Tambahkan Fungsi Mutasi di `apps/api/src/modules/account/netflix-http.helper.ts`

Tambahkan konstanta & interface baru di bagian atas `netflix-http.helper.ts`:
```typescript
const ADD_PROFILE_PQ_ID =
  process.env.NETFLIX_ADD_PROFILE_PQ_ID || '489e9257-27cd-4ae1-84c3-e5a63d3bb86f';
const DEFAULT_WEB_ESN =
  process.env.NETFLIX_WEB_ESN || 'NFCDCH-02-NHRU5E5GFVAJXQ9FYX71002G4AWJPJ';
const ALLOC_FALLBACK: Record<string, number> = {
  '75536': 2,
  '79085': 2,
  '81388': 2,
  '84488': 4,
  '86515': 2,
  '89676': 2,
};
const DEFAULT_AVATARS = ['icon25', 'icon26', 'icon27', 'icon28', 'icon29'];

export interface SimpleSetupPageData {
  ok: boolean;
  expired?: boolean;
  rateLimited?: boolean;
  authURL?: string;
  allocations?: Record<string, number>;
  esn?: string;
  guids: Record<string, string>; // ownerGuid, profile1Guid..profile4Guid
  currentNames: Record<string, string>; // ownerName, profile1Name..profile4Name
  newCookies: Record<string, string>; // misal profilesNewSession
}

export interface NetflixUpdateProfilesResult {
  status: 'OK' | 'NO_SESSION' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'COOLDOWN' | 'ERROR';
  message: string;
  actions?: {
    renamed: string[];
    deleted: string[];
    added: string[];
  };
  profiles?: NetflixProfileSummary[];
  appliedAt: string;
}
```

Tambahkan helper decode `authURL`, merge cookie, `fetchSimpleSetupPage`, `submitSimpleSetupProfiles`, dan `addNetflixProfile`:

```typescript
function decodeNetflixAuthUrl(raw: string): string {
  return raw
    .replace(/\\x3D/gi, '=')
    .replace(/\\x2B/gi, '+')
    .replace(/\\x2F/gi, '/')
    .replace(/\\\//g, '/');
}

function mergeCookieHeader(baseCookieHeader: string, extra: Record<string, string>): string {
  const map = new Map<string, string>();
  for (const part of baseCookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
  for (const [k, v] of Object.entries(extra)) {
    if (k && v !== undefined) {
      map.set(k, v);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

/**
 * Bagian 4 Langkah 1: GET /simplesetup/newprofiles
 * Ambil authURL (fresh), abAllocations, GUIDs, nama saat ini, dan cookie baru (profilesNewSession).
 */
export async function fetchSimpleSetupPage(cookieHeader: string): Promise<SimpleSetupPageData> {
  const response = await fetch('https://www.netflix.com/simplesetup/newprofiles', {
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
    return { ok: false, rateLimited: true, guids: {}, currentNames: {}, newCookies: {} };
  }

  const finalUrl = response.url || '';
  const html = await response.text();

  if (finalUrl.includes('/login') || finalUrl.includes('/id/login')) {
    return { ok: false, expired: true, guids: {}, currentNames: {}, newCookies: {} };
  }

  const authMatch = html.match(/"authURL":"([^"]+)"/);
  if (!authMatch) {
    return { ok: false, expired: true, guids: {}, currentNames: {}, newCookies: {} };
  }

  const authURL = decodeNetflixAuthUrl(authMatch[1]);

  let allocations = ALLOC_FALLBACK;
  const allocMatch = html.match(/"abAllocations":(\{[^}]*\})/);
  if (allocMatch) {
    try {
      allocations = JSON.parse(allocMatch[1]);
    } catch {
      // gunakan fallback
    }
  }

  const esnMatch = html.match(/"esn"\s*:\s*"(NFCDCH-02-[A-Z0-9]+)"/);
  const esn = esnMatch?.[1] || DEFAULT_WEB_ESN;

  const guids: Record<string, string> = {};
  const currentNames: Record<string, string> = {};

  const guidKeys = ['ownerGuid', 'profile1Guid', 'profile2Guid', 'profile3Guid', 'profile4Guid'];
  for (const key of guidKeys) {
    const mm = html.match(new RegExp(`"${key}":\\{[^}]*"value":"([A-Z0-9]+)"`));
    if (mm?.[1]) guids[key] = mm[1];
  }

  const nameKeys = ['ownerName', 'profile1Name', 'profile2Name', 'profile3Name', 'profile4Name'];
  for (const key of nameKeys) {
    const mm = html.match(new RegExp(`"${key}":\\{[^}]*"value":"([^"]*)"`));
    if (mm?.[1] !== undefined) {
      currentNames[key] = cleanNetflixJsonString(mm[1]) || '';
    }
  }

  // Tangkap semua Set-Cookie (termasuk profilesNewSession yang WAJIB dikirim saat POST)
  const newCookies: Record<string, string> = {};
  const setCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [];
  for (const sc of setCookies) {
    const pair = sc.split(';')[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq > 0) {
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (name) newCookies[name] = val;
    }
  }

  return {
    ok: true,
    authURL,
    allocations,
    esn,
    guids,
    currentNames,
    newCookies,
  };
}

/**
 * Bagian 4 Langkah 2: POST /api/aui/pathEvaluator/web/%5E2.0.0
 * Bulk rename &/atau hapus profil (nama "" = hapus) dalam 1 request.
 */
export async function submitSimpleSetupProfiles(
  cookieHeader: string,
  setupData: SimpleSetupPageData,
  slotNames: [string, string, string, string, string],
): Promise<{ ok: boolean; unauthorized?: boolean; rateLimited?: boolean; rawPreview?: string }> {
  const chPost = mergeCookieHeader(cookieHeader, setupData.newCookies);

  const fields: Record<string, any> = {
    ownerName: { value: slotNames[0] },
    ownerGuid: { value: setupData.guids.ownerGuid || '' },
    previousMode: '',
  };

  for (let i = 1; i <= 4; i++) {
    const guidKey = `profile${i}Guid`;
    const nameKey = `profile${i}Name`;
    // Hanya sertakan slot yang punya GUID existing di simpleSetup
    if (setupData.guids[guidKey]) {
      fields[nameKey] = { value: slotNames[i] };
      fields[guidKey] = { value: setupData.guids[guidKey] };
    }
  }

  const param = {
    flow: 'simplicityOnboarding',
    mode: 'addprofiles',
    action: 'nextAction',
    fields,
  };

  const qs = new URLSearchParams({
    landingURL: '/simplesetup/newprofiles',
    landingOrigin: 'https://www.netflix.com',
    inapp: 'false',
    isConsumptionOnly: 'false',
    logConsumptionOnly: 'false',
    languages: 'id-ID',
    netflixClientPlatform: 'browser',
    supportCategory: 'innovation',
    method: 'call',
    callPath: JSON.stringify(['aui', 'moneyball', 'next']),
    falcor_server: '0.1.0',
  });

  const url = `https://www.netflix.com/api/aui/pathEvaluator/web/%5E2.0.0?${qs.toString()}`;

  const body = new URLSearchParams({
    allocations: JSON.stringify(setupData.allocations || ALLOC_FALLBACK),
    tracingId: APP_VERSION,
    tracingGroupId: 'www.netflix.com',
    authURL: setupData.authURL || '',
    param: JSON.stringify(param),
  });

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: '*/*',
      'User-Agent': DEFAULT_UA,
      Origin: 'https://www.netflix.com',
      Referer: 'https://www.netflix.com/simplesetup/newprofiles',
      'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
      'x-netflix.request.client.context': '{"appstate":"foreground"}',
      'x-netflix.clienttype': 'akira',
      'x-netflix.uiversion': APP_VERSION,
      'x-netflix.esn': setupData.esn || DEFAULT_WEB_ESN,
      'x-netflix.esnprefix': 'NFCDCH-02-',
      'x-netflix.nq.stack': 'prod',
      'x-netflix.request.routing':
        '{"path":"/nq/aui/endpoint/%5E1.0.0-web/pathEvaluator","control_tag":"auinqweb"}',
      'x-netflix.request.attempt': '1',
      'x-netflix.osname': 'Windows',
      'x-netflix.browsername': 'Chrome',
      'x-netflix.browserversion': '158',
      'x-netflix.osversion': '10.0',
      'x-netflix.osfullname': 'Windows 10',
      Cookie: chPost,
    },
    body: body.toString(),
    signal: AbortSignal.timeout(25000),
  });

  if (response.status === 429 || response.status === 403) {
    return { ok: false, rateLimited: true };
  }
  if (response.status === 401) {
    return { ok: false, unauthorized: true };
  }

  const out = await response.text();
  if (out.includes('"code":"Unauthorized"')) {
    return { ok: false, unauthorized: true, rawPreview: out.slice(0, 300) };
  }

  const ok =
    out.includes('"mode":"kidsprofiles"') ||
    out.includes('"mode":"secondarylanguages"');

  return { ok, rawPreview: out.slice(0, 400) };
}

/**
 * Bagian 5: Tambah profil baru via GraphQL AkiraAddProfileMutation
 */
export async function addNetflixProfile(
  cookieHeader: string,
  name: string,
  slotIndex: number,
): Promise<{ ok: boolean; rateLimited?: boolean; profiles?: NetflixProfileSummary[]; error?: string }> {
  const avatarKey = DEFAULT_AVATARS[slotIndex] || 'icon29';
  const body = {
    operationName: 'AkiraAddProfileMutation',
    variables: {
      input: {
        name,
        avatarKey,
        isKids: false,
      },
    },
    extensions: {
      persistedQuery: {
        id: ADD_PROFILE_PQ_ID,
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
      'x-netflix.context.operation-name': 'AkiraAddProfileMutation',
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
    return { ok: false, rateLimited: true, error: 'Rate limited by Netflix' };
  }

  const text = await response.text();
  if (!response.ok) {
    return { ok: false, error: `HTTP ${response.status}` };
  }

  try {
    const json = JSON.parse(text);
    if (json?.errors?.length) {
      return { ok: false, error: json.errors[0]?.message || 'GraphQL error' };
    }
    const rawProfiles =
      json?.data?.addProfile?.account?.profiles ||
      json?.data?.account?.profiles;

    const profiles: NetflixProfileSummary[] | undefined = Array.isArray(rawProfiles)
      ? rawProfiles.map((p: any, idx: number) => ({
          guid: String(p.guid || ''),
          name: String(p.name || ''),
          isPinLocked: Boolean(p.isPinLocked),
          isOwner: Boolean(p.isAccountOwner ?? idx === 0),
        }))
      : undefined;

    return { ok: true, profiles };
  } catch {
    return { ok: false, error: 'Invalid JSON response from Netflix' };
  }
}
```

#### 2. Tambahkan Method `updateNetflixProfiles` di `apps/api/src/modules/account/account.service.ts`

Tambahkan properti cooldown mutasi di class `AccountService`:
```typescript
private netflixProfileMutateCooldown: Map<string, number> = new Map();
private readonly NETFLIX_PROFILE_MUTATE_COOLDOWN_MS = 30 * 1000; // 30 detik anti-spam
```

Tambahkan method `updateNetflixProfiles`:
```typescript
async updateNetflixProfiles(
  tenantId: string,
  accountId: string,
  rawNames: string[],
): Promise<NetflixUpdateProfilesResult> {
  if (!Array.isArray(rawNames) || rawNames.length !== 5) {
    throw new BadRequestException('Parameter names harus berupa array berisi 5 slot profil.');
  }

  const slotNames = rawNames.map((n) => (typeof n === 'string' ? n.trim() : '')) as [
    string,
    string,
    string,
    string,
    string,
  ];

  if (!slotNames[0]) {
    throw new BadRequestException('Nama Profil 1 (Owner) tidak boleh kosong.');
  }

  // Cooldown anti-spam per akun (30 detik)
  const cooldownKey = `${tenantId}:${accountId}`;
  const lastMutate = this.netflixProfileMutateCooldown.get(cooldownKey) || 0;
  const elapsed = Date.now() - lastMutate;
  if (elapsed < this.NETFLIX_PROFILE_MUTATE_COOLDOWN_MS) {
    const waitSec = Math.ceil((this.NETFLIX_PROFILE_MUTATE_COOLDOWN_MS - elapsed) / 1000);
    return {
      status: 'COOLDOWN',
      message: `Tunggu ${waitSec} detik sebelum mengubah profil akun ini lagi (proteksi anti-spam Netflix).`,
      appliedAt: new Date().toISOString(),
    };
  }

  // 1. Ambil email akun + cookie sesi
  const accountTx = await this.postgresProvider.transaction();
  let email = '';
  try {
    await this.postgresProvider.setSchema(tenantId, accountTx);
    const account = await this.accountRepository.findByPk(accountId, {
      include: [{ model: Email, as: 'email' }],
      transaction: accountTx,
    });
    if (!account) throw new NotFoundException('Account not found');
    email = account.email?.email || '';
    await accountTx.commit();
  } catch (error) {
    await accountTx.rollback();
    throw error;
  }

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
      message: 'Cookie sesi Netflix belum tersedia untuk akun ini.',
      appliedAt: new Date().toISOString(),
    };
  }

  // 2. GET /simplesetup/newprofiles untuk ambil authURL segar + GUIDs existing + profilesNewSession
  const setupData = await fetchSimpleSetupPage(cookieHeader);
  if (setupData.rateLimited) {
    return {
      status: 'RATE_LIMITED',
      message: 'Netflix membatasi request sementara (403/429). Tunggu beberapa menit.',
      appliedAt: new Date().toISOString(),
    };
  }
  if (!setupData.ok || setupData.expired) {
    return {
      status: 'SESSION_EXPIRED',
      message: 'Cookie sesi Netflix sudah kedaluwarsa. Silakan perbarui cookie terlebih dahulu.',
      appliedAt: new Date().toISOString(),
    };
  }

  const renamed: string[] = [];
  const deleted: string[] = [];
  const added: string[] = [];

  // Identifikasi slot existing vs slot baru
  const guidKeys = ['ownerGuid', 'profile1Guid', 'profile2Guid', 'profile3Guid', 'profile4Guid'];
  const nameKeys = ['ownerName', 'profile1Name', 'profile2Name', 'profile3Name', 'profile4Name'];

  let needsSimpleSetupSubmit = false;
  const slotsToAdd: Array<{ index: number; name: string }> = [];

  for (let i = 0; i < 5; i++) {
    const hasGuid = Boolean(setupData.guids[guidKeys[i]]);
    const oldName = setupData.currentNames[nameKeys[i]] || '';
    const newName = slotNames[i];

    if (hasGuid) {
      if (newName === '' && i > 0) {
        needsSimpleSetupSubmit = true;
        deleted.push(oldName || `Slot ${i + 1}`);
      } else if (newName !== oldName) {
        needsSimpleSetupSubmit = true;
        renamed.push(`${oldName || `Slot ${i + 1}`} → ${newName}`);
      }
    } else if (newName !== '' && i > 0) {
      // Slot belum punya GUID di Netflix → perlu ditambah via AkiraAddProfileMutation (Bagian 5)
      slotsToAdd.push({ index: i, name: newName });
    }
  }

  if (!needsSimpleSetupSubmit && slotsToAdd.length === 0) {
    return {
      status: 'OK',
      message: 'Tidak ada perubahan nama profil yang perlu dikirim.',
      actions: { renamed: [], deleted: [], added: [] },
      appliedAt: new Date().toISOString(),
    };
  }

  this.netflixProfileMutateCooldown.set(cooldownKey, Date.now());

  // 3. Jalankan Bagian 4 (Bulk Rename / Delete dalam 1 request)
  if (needsSimpleSetupSubmit) {
    const submitRes = await submitSimpleSetupProfiles(cookieHeader, setupData, slotNames);
    if (submitRes.rateLimited) {
      return {
        status: 'RATE_LIMITED',
        message: 'Netflix membatasi request saat submit perubahan profil (403/429).',
        appliedAt: new Date().toISOString(),
      };
    }
    if (submitRes.unauthorized) {
      return {
        status: 'SESSION_EXPIRED',
        message: 'Netflix menolak sesi (Unauthorized). Cookie kemungkinan kedaluwarsa atau ESN tidak cocok.',
        appliedAt: new Date().toISOString(),
      };
    }
    if (!submitRes.ok) {
      this.logger.warn(
        `[NetflixUpdateProfiles] simpleSetup submit failed for ${email}: ${submitRes.rawPreview}`,
        'AccountService',
      );
      return {
        status: 'ERROR',
        message: 'Perubahan profil tidak diterima oleh server Netflix. Coba cek ulang sesi cookie.',
        appliedAt: new Date().toISOString(),
      };
    }
  }

  // 4. Jalankan Bagian 5 (Tambah Profil Baru via AkiraAddProfileMutation)
  let latestProfiles: NetflixProfileSummary[] | undefined;
  for (const item of slotsToAdd) {
    const addRes = await addNetflixProfile(cookieHeader, item.name, item.index);
    if (addRes.rateLimited) {
      return {
        status: 'RATE_LIMITED',
        message: `Sebagian perubahan berhasil, tetapi penambahan profil "${item.name}" kena rate-limit Netflix.`,
        actions: { renamed, deleted, added },
        appliedAt: new Date().toISOString(),
      };
    }
    if (!addRes.ok) {
      this.logger.warn(
        `[NetflixUpdateProfiles] Failed adding profile "${item.name}" for ${email}: ${addRes.error}`,
        'AccountService',
      );
      return {
        status: 'ERROR',
        message: `Gagal menambah profil "${item.name}": ${addRes.error}`,
        actions: { renamed, deleted, added },
        appliedAt: new Date().toISOString(),
      };
    }
    added.push(item.name);
    if (addRes.profiles) latestProfiles = addRes.profiles;

    // Beri jeda 600ms antar mutasi tambah profil (anti-spam)
    if (slotsToAdd.length > 1) {
      await new Promise((r) => setTimeout(r, 600));
    }
  }

  // 5. Hapus cache Detail Akun agar fetch berikutnya segar
  this.netflixDetailsCache.delete(cooldownKey);

  // Susun daftar profil optimistic berdasarkan hasil yang dikirim
  const optimisticProfiles: NetflixProfileSummary[] = slotNames
    .map((name, idx) => ({
      guid: setupData.guids[guidKeys[idx]] || `new-${idx}`,
      name,
      isPinLocked: false,
      isOwner: idx === 0,
    }))
    .filter((p) => p.name !== '');

  return {
    status: 'OK',
    message:
      'Perubahan profil berhasil diterima Netflix! Catatan: server Netflix butuh ~1–2 menit sebelum tombol Refresh menampilkan hasil terbaru.',
    actions: { renamed, deleted, added },
    profiles: latestProfiles || optimisticProfiles,
    appliedAt: new Date().toISOString(),
  };
}
```

#### 3. Daftarkan Endpoint di `apps/api/src/modules/account/account.controller.ts`
Tepat di bawah `@Get(':id/netflix-details')`:
```typescript
@Post(':id/netflix-profiles')
@RequirePermissions('account.edit')
updateNetflixProfiles(
  @Param('id') id: string,
  @Body('names') names: string[],
  @Request() request: AppRequest,
) {
  return this.accountService.updateNetflixProfiles(
    request.tenant_id!,
    id,
    names,
  );
}
```

---

### Bagian B: Frontend (`apps/dashboard`)

#### 1. Tambahkan Service Method di `apps/dashboard/src/services/account.service.ts`
```typescript
export interface NetflixUpdateProfilesResponse {
  status: 'OK' | 'NO_SESSION' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'COOLDOWN' | 'ERROR'
  message: string
  actions?: {
    renamed: string[]
    deleted: string[]
    added: string[]
  }
  profiles?: NetflixLiveProfile[]
  appliedAt: string
}

// Di dalam return AccountServiceGenerator:
updateNetflixProfiles: async (
  accountId: string,
  names: string[],
): Promise<NetflixUpdateProfilesResponse> => {
  const response = await generateApiFetch(
    apiUrl,
    accessToken,
    tenantId,
    `/account/${accountId}/netflix-profiles`,
    undefined,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names }),
    },
  )
  const data = await parseApiResponse(response)
  if (!response.ok) {
    throw new Error(data.message || 'Gagal mengubah profil Netflix')
  }
  return data
},
```

#### 2. Upgrade Modal `apps/dashboard/src/components/netflix-account-detail-dialog.tsx`
Tambahkan props:
- `isSavingProfiles: boolean`
- `onSaveProfiles: (names: string[]) => void`

Tambahkan state internal di komponen modal:
- `isEditingProfiles: boolean` (toggle mode lihat vs edit)
- `draftNames: [string, string, string, string, string]` (diisi otomatis dari `data.profiles` saat tombol **Edit Profil** diklik; slot yang tidak ada diisi `""`)
- Hitung `deleteCount` (berapa slot `1..4` yang sebelumnya ada di `data.profiles` tapi sekarang dikosongkan di `draftNames`)
- Tombol cepat **Reset A–E** (`setDraftNames(['A', 'B', 'C', 'D', 'E'])`)
- Saat klik **Terapkan**, panggil `onSaveProfiles(draftNames)`; jika sukses, keluar dari mode edit, tampilkan toast + banner info eventual consistency ("sinkronisasi 1–2 menit"), dan langsung update daftar profil di modal secara optimistic (mempertahankan status `isPinLocked` lama untuk slot yang tidak dihapus).

#### 3. Hubungkan Mutation di `apps/dashboard/src/routes/dashboard/account/$slug.tsx`
```tsx
const updateNetflixProfilesMutation = useMutation({
  mutationFn: async ({ accountId, names }: { accountId: string, names: string[] }) => {
    return accountService.updateNetflixProfiles(accountId, names)
  },
  onSuccess: (res, variables) => {
    if (res.status !== 'OK') {
      toast.error(res.message)
      return
    }
    toast.success(res.message)
    // Optimistic update modal agar nama baru langsung terlihat tanpa menunggu 2 menit
    setNetflixLiveDetail((prev) => {
      if (!prev) return prev
      const oldPinByGuid = new Map(
        (prev.profiles || []).map(p => [p.guid, p.isPinLocked]),
      )
      const nextProfiles = (res.profiles || []).map(p => ({
        ...p,
        isPinLocked: oldPinByGuid.get(p.guid) ?? p.isPinLocked,
      }))
      return {
        ...prev,
        profiles: nextProfiles,
        message: 'Perubahan baru dikirim ke Netflix. Tunggu 1–2 menit sebelum klik Refresh agar data terbaca konsisten.',
        fetchedAt: res.appliedAt,
      }
    })
  },
  onError: (err: Error) => {
    toast.error(err.message || 'Gagal menerapkan perubahan profil')
  },
})
```

---

## 6. Konfigurasi `.env` Opsional (Disarankan)

Tambahkan di `apps/api/.env` jika sewaktu-waktu Netflix meng-update build web atau jika ingin mengunci ESN browser sendiri:
```env
NETFLIX_WEB_APP_VERSION=vf7eddfd4
NETFLIX_HAWKINS_VERSION=6.1.1
NETFLIX_PROFILES_PQ_ID=2d907549-08ae-495b-a2c8-6777d38e9e0f
NETFLIX_ADD_PROFILE_PQ_ID=489e9257-27cd-4ae1-84c3-e5a63d3bb86f
NETFLIX_WEB_ESN=NFCDCH-02-ISI_ESN_BROWSER_KAMU
```

---

## 7. Checklist Pengujian (Gunakan 1 Akun Uji/Cadangan Dulu!)

1. **Test Rename 1–5 Profil:**
   - Buka Detail Akun → klik **Edit Profil** → ubah nama misal `E` jadi `E2` → klik **Terapkan**.
   - Pastikan toast sukses muncul dan modal langsung menampilkan `E2`.
   - Tunggu **2 menit**, klik **Refresh** (atau cek `/ManageProfiles` di browser) → pastikan benar-benar berubah jadi `E2`.
2. **Test Hapus Profil:**
   - Klik **Edit Profil** → kosongkan Slot 5 (`E2` → `""`) → pastikan badge merah **`Akan dihapus`** muncul → klik **Terapkan & Hapus 1 Profil**.
   - Tunggu **2 menit**, klik **Refresh** → pastikan tersisa 4 profil (`A–D`).
3. **Test Tambah Profil Kembali:**
   - Klik **Edit Profil** → isi Slot 5 dengan `E` → pastikan badge hijau **`Tambah baru`** muncul → klik **Terapkan**.
   - Tunggu **2 menit**, klik **Refresh** → pastikan kembali menjadi 5 profil (`A–E`).
4. **Test Proteksi:**
   - Coba kosongkan Slot 1 (Owner) → tombol **Terapkan** harus nonaktif / ditolak.
   - Klik **Terapkan** 2x berturut-turut dalam < 30 detik → tertahan cooldown anti-spam.
