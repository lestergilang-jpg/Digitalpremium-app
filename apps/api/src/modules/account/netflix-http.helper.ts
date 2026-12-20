import * as crypto from 'crypto';

export interface NetflixProfileSummary {
  guid: string;
  name: string;
  isPinLocked: boolean;
  isOwner: boolean;
  pin?: string | null;
  primaryLanguage?: string | null;
  secondaryLanguages?: string[];
}

export interface NetflixPendingPlanChange {
  planId?: string | null;
  planName: string;
  planPrice?: string | null;
  videoQuality?: string | null;
  effectiveDate?: string | null;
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
  pendingPlanChange?: NetflixPendingPlanChange | null;
  isMembershipActive?: boolean;
  profiles?: NetflixProfileSummary[];
  paymentRetry?: {
    available: boolean;
    title?: string;
    description?: string;
    buttonLabel?: string;
  } | null;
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
const ADD_PROFILE_PQ_ID =
  process.env.NETFLIX_ADD_PROFILE_PQ_ID || '489e9257-27cd-4ae1-84c3-e5a63d3bb86f';
const REMOVE_PROFILE_PQ_ID =
  process.env.NETFLIX_REMOVE_PROFILE_PQ_ID || 'be35fe7f-2b59-4169-9c75-474474831d09';
const LOCK_TEMPLATE_PQ_ID =
  process.env.NETFLIX_PQ_LOCK_TEMPLATE || 'd821963d-5bb5-43c7-a2d1-2cf7eab9f44e';
const PROFILE_SETTINGS_PQ_ID =
  process.env.NETFLIX_PROFILE_SETTINGS_PQ_ID || '19c921c1-a3ea-4894-aeba-128e26fdc619';
const SAVE_PROFILE_LANGUAGE_PQ_ID =
  process.env.NETFLIX_SAVE_LANGUAGE_PQ_ID || 'f56540ec-347c-406f-8685-4d79f5c25055';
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
  guids: Record<string, string>;
  currentNames: Record<string, string>;
  newCookies: Record<string, string>;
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

export interface NetflixDeleteProfileResult {
  status:
    | 'OK'
    | 'NO_SESSION'
    | 'SESSION_EXPIRED'
    | 'RATE_LIMITED'
    | 'COOLDOWN'
    | 'INELIGIBLE'
    | 'ERROR';
  message: string;
  profiles?: NetflixProfileSummary[];
  appliedAt: string;
}

export interface NetflixUpdateProfileLanguageResult {
  status: 'OK' | 'NO_SESSION' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'COOLDOWN' | 'ERROR';
  message: string;
  profileGuid?: string;
  primaryLanguage?: string;
  secondaryLanguages?: string[];
  appliedAt: string;
}

export interface NetflixTransferProfileResult {
  status:
    | 'OK'
    | 'NO_SESSION'
    | 'SESSION_EXPIRED'
    | 'RATE_LIMITED'
    | 'COOLDOWN'
    | 'TARGET_FULL'
    | 'TARGET_ON_HOLD'
    | 'INELIGIBLE'
    | 'INVALID_TARGET_CREDENTIALS'
    | 'ERROR';
  message: string;
  deletedSourcePin?: boolean;
  sourceSessionRestored?: boolean;
  sourceSessionExpired?: boolean;
  deletedTargetProfile?: string | null;
  targetProfiles?: NetflixProfileSummary[];
  appliedAt: string;
}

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
  if (digits === '186000' || quality.includes('ultra') || quality.includes('4k') || quality === 'uhd') {
    return 'Premium (4K)';
  }
  if (quality === 'hd' || quality === 'full hd' || quality === 'fhd') return 'Standard';
  if (quality === 'sd') return 'Mobile / Basic';

  return planId ? `Plan #${planId}` : null;
}

/**
 * Decode unicode/hex escape sederhana dari JSON tertanam di HTML Netflix
 */
function cleanNetflixJsonString(raw?: string | null): string | null {
  if (!raw) return null;
  return raw
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .replace(/\u00a0/g, ' ')
    .trim();
}

const ID_MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function formatEffectiveDateId(raw?: string | null): string | null {
  if (!raw) return null;
  const match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return raw;
  const day = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const year = match[3];
  if (monthIdx < 0 || monthIdx >= ID_MONTH_NAMES.length) return raw;
  return `${day} ${ID_MONTH_NAMES[monthIdx]} ${year}`;
}

function extractBalancedJsonObject(source: string, markerRegex: RegExp): string | null {
  const match = markerRegex.exec(source);
  if (!match) return null;
  const braceStart = source.indexOf('{', match.index);
  if (braceStart === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(braceStart, i + 1);
      }
    }
  }
  return null;
}

function extractPendingPlanChange(
  html: string,
  currentPlanId?: string | null,
  currentPlanName?: string | null,
): NetflixPendingPlanChange | null {
  const rawEffectiveDate = extractNetflixField(html, 'nextPlanEffectiveDate');
  const nextPlanBlock =
    extractBalancedJsonObject(html, /"nextPlan"\s*:\s*\{\s*"fieldType"\s*:\s*"Group"/) ||
    extractBalancedJsonObject(html, /"nextPlan"\s*:\s*\{\s*"__typename"\s*:\s*"GrowthCustomerPlanPackage"/);

  if (!nextPlanBlock) return null;

  const planId = extractNetflixField(nextPlanBlock, 'planId');
  const rawName =
    extractNetflixField(nextPlanBlock, 'localizedPlanName') ||
    extractNetflixField(nextPlanBlock, 'name');
  const planPrice =
    extractNetflixField(nextPlanBlock, 'planPrice') ||
    extractNetflixField(nextPlanBlock, 'priceFormatted');
  const videoQuality = extractNetflixField(nextPlanBlock, 'videoQuality');
  const effectiveDate = formatEffectiveDateId(rawEffectiveDate);
  const planName =
    rawName || resolveNetflixPlanName(planId, planPrice, videoQuality);

  if (!planName && !planId) return null;
  if (!effectiveDate && planId && currentPlanId && planId === currentPlanId) {
    return null;
  }
  if (!effectiveDate && !planId && planName && currentPlanName && planName === currentPlanName) {
    return null;
  }

  return {
    planId: planId || null,
    planName: planName || `Plan #${planId}`,
    planPrice: planPrice || null,
    videoQuality: videoQuality || null,
    effectiveDate: effectiveDate || null,
  };
}

/**
 * Ekstrak nilai field dari JSON tertanam HTML Netflix.
 * Mendukung format Falcor object (`"key":{"fieldType":"String","value":"..."}`)
 * maupun format datar (`"key":"..."` / `"key":123`).
 */
function extractNetflixField(html: string, key: string): string | null {
  const falcorString = new RegExp(`"${key}"\\s*:\\s*\\{[^}]*"value"\\s*:\\s*"([^"]+)"`);
  const m1 = html.match(falcorString)?.[1];
  if (m1) return cleanNetflixJsonString(m1);

  const falcorPrimitive = new RegExp(`"${key}"\\s*:\\s*\\{[^}]*"value"\\s*:\\s*(\\d+)`);
  const m2 = html.match(falcorPrimitive)?.[1];
  if (m2) return m2;

  const flatString = new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`);
  const m3 = html.match(flatString)?.[1];
  if (m3) return cleanNetflixJsonString(m3);

  const flatNum = new RegExp(`"${key}"\\s*:\\s*(\\d+)`);
  const m4 = html.match(flatNum)?.[1];
  if (m4) return m4;

  return null;
}

/**
 * Langkah 1: Ambil daftar profil + ownerGuid via GraphQL useProfilesSummaryQuery
 */
export async function fetchNetflixProfilesSummary(
  cookieHeader: string,
): Promise<{
  ok: boolean;
  expired?: boolean;
  rateLimited?: boolean;
  profiles: NetflixProfileSummary[];
  ownerGuid: string | null;
}> {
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
 * Ambil angka PIN (lockPin) real-time untuk semua profil via ProfileLockTemplate (non-fatal).
 * Mengembalikan map guid -> 4-digit PIN (atau null jika tanpa PIN).
 */
export async function fetchNetflixProfilePins(
  cookieHeader: string,
  ownerGuid?: string | null,
): Promise<Map<string, string | null>> {
  const pinMap = new Map<string, string | null>();
  try {
    const referer = ownerGuid
      ? `https://www.netflix.com/settings/lock/${ownerGuid}`
      : 'https://www.netflix.com/settings';
    const response = await fetch('https://www.netflix.com/graphql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: '*/*',
        'User-Agent': DEFAULT_UA,
        Origin: 'https://www.netflix.com',
        Referer: referer,
        'x-netflix.context.app-version': APP_VERSION,
        'x-netflix.context.hawkins-version': HAWKINS_VERSION,
        'x-netflix.context.locales': 'id-id',
        'x-netflix.context.operation-name': 'ProfileLockTemplate',
        'x-netflix.context.ui-flavor': 'akira',
        'x-netflix.request.attempt': '1',
        'x-netflix.request.client.context': '{"appstate":"foreground"}',
        'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
        'x-netflix.request.originating.url': referer,
        'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        operationName: 'ProfileLockTemplate',
        variables: {},
        extensions: {
          persistedQuery: {
            id: LOCK_TEMPLATE_PQ_ID,
            version: 102,
          },
        },
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) return pinMap;
    const json = await response.json();
    const list: any[] = json?.data?.growthAccount?.profiles || [];
    for (const p of list) {
      if (p?.guid) {
        pinMap.set(String(p.guid), p.lockPin ? String(p.lockPin) : null);
      }
    }
    const curr = json?.data?.currentProfile;
    if (curr?.guid && !pinMap.has(String(curr.guid))) {
      pinMap.set(String(curr.guid), curr.lockPin ? String(curr.lockPin) : null);
    }
  } catch {
    // Non-fatal: jangan gagalkan Detail Akun jika ProfileLockTemplate gagal
  }
  return pinMap;
}

export interface NetflixProfileLanguageInfo {
  primaryLanguage: string | null;
  secondaryLanguages: string[];
}

/**
 * Ambil bahasa tampilan (primaryLanguage) & bahasa tambahan (secondaryLanguages) tiap profil
 * lewat GraphQL ProfileSettings (non-fatal).
 */
export async function fetchNetflixProfileLanguages(
  cookieHeader: string,
  profileGuid?: string | null,
): Promise<Map<string, NetflixProfileLanguageInfo>> {
  const langMap = new Map<string, NetflixProfileLanguageInfo>();
  if (!profileGuid) return langMap;

  try {
    const referer = `https://www.netflix.com/settings/${encodeURIComponent(profileGuid)}`;
    const response = await fetch('https://www.netflix.com/graphql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: '*/*',
        'User-Agent': DEFAULT_UA,
        Origin: 'https://www.netflix.com',
        Referer: referer,
        'x-netflix.context.app-version': APP_VERSION,
        'x-netflix.context.hawkins-version': HAWKINS_VERSION,
        'x-netflix.context.locales': 'id-id',
        'x-netflix.context.operation-name': 'ProfileSettings',
        'x-netflix.context.ui-flavor': 'akira',
        'x-netflix.request.attempt': '1',
        'x-netflix.request.client.context': '{"appstate":"foreground"}',
        'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
        'x-netflix.request.originating.url': referer,
        'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        operationName: 'ProfileSettings',
        variables: {
          includeTf1ContentStatus: true,
          profileGuid,
          localeOverride: 'id-ID',
        },
        extensions: {
          persistedQuery: {
            id: PROFILE_SETTINGS_PQ_ID,
            version: 102,
          },
        },
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) return langMap;
    const json = await response.json();
    const list: any[] = json?.data?.growthAccount?.profiles || [];
    for (const p of list) {
      if (p?.guid) {
        langMap.set(String(p.guid), {
          primaryLanguage: p.primaryLanguage ? String(p.primaryLanguage) : null,
          secondaryLanguages: Array.isArray(p.secondaryLanguages)
            ? p.secondaryLanguages.map((s: any) => String(s)).filter(Boolean)
            : [],
        });
      }
    }
  } catch {
    // Non-fatal: jangan gagalkan Detail Akun jika ProfileSettings gagal
  }
  return langMap;
}

/**
 * Ubah bahasa tampilan & bahasa audio/subtitle profil lewat GraphQL LanguageSettingsTemplateSaveLanguages
 * (sesuai flow HAR ganti bahasa profil.har — 1 request tanpa MFA/OTP).
 */
export async function updateNetflixProfileLanguageHttp(
  cookieHeader: string,
  options: {
    profileGuid: string;
    primaryLanguage: string;
    secondaryLanguages?: string[];
  },
): Promise<{ ok: boolean; rateLimited?: boolean; expired?: boolean; error?: string }> {
  const profileGuid = String(options.profileGuid || '').trim();
  const primaryLanguage = String(options.primaryLanguage || '').trim();
  const secondaryLanguages = Array.from(
    new Set(
      (Array.isArray(options.secondaryLanguages) ? options.secondaryLanguages : [])
        .map((s) => String(s || '').trim())
        .filter(Boolean),
    ),
  );

  if (!profileGuid || !primaryLanguage) {
    return { ok: false, error: 'profileGuid dan primaryLanguage wajib diisi.' };
  }

  const referer = `https://www.netflix.com/settings/language/${encodeURIComponent(profileGuid)}`;
  const body = {
    operationName: 'LanguageSettingsTemplateSaveLanguages',
    variables: {
      primaryLanguage,
      profileGuid,
      secondaryLanguages,
    },
    extensions: {
      persistedQuery: {
        id: SAVE_PROFILE_LANGUAGE_PQ_ID,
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
      Referer: referer,
      'x-netflix.context.app-version': APP_VERSION,
      'x-netflix.context.hawkins-version': HAWKINS_VERSION,
      'x-netflix.context.locales': 'id-id',
      'x-netflix.context.operation-name': 'LanguageSettingsTemplateSaveLanguages',
      'x-netflix.context.ui-flavor': 'akira',
      'x-netflix.request.attempt': '1',
      'x-netflix.request.client.context': '{"appstate":"foreground"}',
      'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
      'x-netflix.request.originating.url': referer,
      'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
      Cookie: cookieHeader,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });

  if (response.status === 429 || response.status === 403) {
    return { ok: false, rateLimited: true, error: 'Rate limited by Netflix (403/429).' };
  }
  if (response.status === 401) {
    return { ok: false, expired: true, error: 'Unauthorized (cookie kedaluwarsa).' };
  }

  const text = await response.text();
  if (!response.ok) {
    return { ok: false, error: `HTTP ${response.status}` };
  }

  try {
    const json = JSON.parse(text);
    if (Array.isArray(json?.errors) && json.errors.length > 0) {
      const msg = String(json.errors[0]?.message || 'GraphQL error');
      if (/unauth|not logged|login|session/i.test(msg)) {
        return { ok: false, expired: true, error: msg };
      }
      return { ok: false, error: msg };
    }

    const editRes = json?.data?.editProfile;
    if (!editRes) {
      return { ok: false, error: 'Respon editProfile dari Netflix tidak ditemukan.' };
    }
    if (editRes.errors) {
      const errMsg = Array.isArray(editRes.errors)
        ? editRes.errors.map((e: any) => e?.message || JSON.stringify(e)).join(', ')
        : String(editRes.errors?.message || JSON.stringify(editRes.errors));
      return { ok: false, error: errMsg || 'Netflix menolak perubahan bahasa profil.' };
    }
    if (editRes.__typename && editRes.__typename !== 'EditProfileResult') {
      return { ok: false, error: `Status simpan bahasa tidak terduga (${editRes.__typename}).` };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: 'Invalid JSON response from Netflix' };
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
  localizedPlanName: string | null;
  nextBillingDate: string | null;
  planPrice: string | null;
  planId: string | null;
  videoQuality: string | null;
  pendingPlanChange: NetflixPendingPlanChange | null;
  isMembershipActive: boolean;
  detectedOwnerGuid?: string | null;
}> {
  const targetUrl = ownerGuid
    ? `https://www.netflix.com/settings/${encodeURIComponent(ownerGuid)}`
    : 'https://www.netflix.com/account/membership';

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
      localizedPlanName: null,
      nextBillingDate: null,
      planPrice: null,
      planId: null,
      videoQuality: null,
      pendingPlanChange: null,
      isMembershipActive: false,
    };
  }

  const finalUrl = response.url || '';
  const html = await response.text();

  if (
    finalUrl.includes('/login') ||
    finalUrl.includes('/id/login') ||
    (html.includes('data-uia="login-field"') && !html.includes('planPrice'))
  ) {
    return {
      ok: false,
      expired: true,
      localizedPlanName: null,
      nextBillingDate: null,
      planPrice: null,
      planId: null,
      videoQuality: null,
      pendingPlanChange: null,
      isMembershipActive: false,
    };
  }

  const nextBillingDate = extractNetflixField(html, 'nextBillingDate');
  const planPrice = extractNetflixField(html, 'planPrice');
  const planId = extractNetflixField(html, 'planId');
  const videoQuality = extractNetflixField(html, 'videoQuality');
  const localizedPlanName = extractNetflixField(html, 'localizedPlanName');
  const detectedOwnerGuid = extractNetflixField(html, 'ownerGuid');
  const pendingPlanChange = extractPendingPlanChange(html, planId, localizedPlanName);

  const membershipStatusMatch = html.match(/"membershipStatus"\s*:\s*"([^"]+)"/)?.[1];
  const isMembershipActive = membershipStatusMatch
    ? membershipStatusMatch === 'CURRENT_MEMBER'
    : Boolean(nextBillingDate);

  return {
    ok: Boolean(planPrice || planId || nextBillingDate || localizedPlanName || membershipStatusMatch),
    localizedPlanName,
    nextBillingDate,
    planPrice,
    planId,
    videoQuality,
    pendingPlanChange,
    isMembershipActive,
    detectedOwnerGuid,
  };
}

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

function extractSetCookiesMap(response: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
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
      if (name) cookies[name] = val;
    }
  }
  return cookies;
}

/**
 * Bagian 4 Langkah 1: GET /simplesetup/newprofiles
 * Ambil authURL segar, abAllocations, GUID existing, nama saat ini, dan cookie baru (profilesNewSession).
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

  const newCookies = extractSetCookiesMap(response);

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

/**
 * Bagian 6: Hapus satu profil via GraphQL RemoveProfile (sesuai hapus profil single.har)
 */
export async function removeNetflixProfileHttp(
  cookieHeader: string,
  profileGuid: string,
): Promise<{ ok: boolean; rateLimited?: boolean; expired?: boolean; error?: string }> {
  const referer = `https://www.netflix.com/settings/${encodeURIComponent(profileGuid)}`;
  const body = {
    operationName: 'RemoveProfile',
    variables: {
      id: profileGuid,
    },
    extensions: {
      persistedQuery: {
        id: REMOVE_PROFILE_PQ_ID,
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
      Referer: referer,
      'x-netflix.context.app-version': APP_VERSION,
      'x-netflix.context.hawkins-version': HAWKINS_VERSION,
      'x-netflix.context.locales': 'en-id',
      'x-netflix.context.operation-name': 'RemoveProfile',
      'x-netflix.context.ui-flavor': 'akira',
      'x-netflix.request.attempt': '1',
      'x-netflix.request.client.context': '{"appstate":"foreground"}',
      'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
      'x-netflix.request.originating.url': referer,
      'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
      Cookie: cookieHeader,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });

  if (response.status === 429 || response.status === 403) {
    return { ok: false, rateLimited: true, error: 'Rate limited by Netflix' };
  }
  if (response.status === 401) {
    return { ok: false, expired: true, error: 'Unauthorized (cookie kedaluwarsa)' };
  }

  const text = await response.text();
  if (!response.ok) {
    return { ok: false, error: `HTTP ${response.status}` };
  }

  try {
    const json = JSON.parse(text);
    if (Array.isArray(json?.errors) && json.errors.length > 0) {
      const msg = String(json.errors[0]?.message || 'GraphQL error');
      if (/unauth|not logged|login|session/i.test(msg)) {
        return { ok: false, expired: true, error: msg };
      }
      return { ok: false, error: msg };
    }

    const resData = json?.data?.removeProfile;
    if (!resData) {
      return { ok: false, error: 'Respon RemoveProfile dari Netflix tidak ditemukan.' };
    }
    if (resData.errors) {
      const errMsg = Array.isArray(resData.errors)
        ? resData.errors.map((e: any) => e?.message || JSON.stringify(e)).join(', ')
        : String(resData.errors?.message || JSON.stringify(resData.errors));
      return { ok: false, error: errMsg || 'Netflix menolak penghapusan profil.' };
    }
    if (resData.__typename && resData.__typename !== 'RemoveProfileResult') {
      return { ok: false, error: `Status penghapusan tidak terduga (${resData.__typename}).` };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: 'Invalid JSON response from Netflix' };
  }
}

interface MoneyballStepResponse {
  ok: boolean;
  rateLimited?: boolean;
  unauthorized?: boolean;
  result?: any;
  userContext?: any;
  nextAuthUrl?: string;
  cookieJar: string;
  rawPreview?: string;
}

async function callTransferMoneyballNext(options: {
  cookieJar: string;
  landingPath: string;
  refererPath: string;
  allocations: Record<string, number>;
  tracingId: string;
  esn: string;
  authURL: string;
  param: Record<string, any>;
}): Promise<MoneyballStepResponse> {
  const {
    cookieJar,
    landingPath,
    refererPath,
    allocations,
    tracingId,
    esn,
    authURL,
    param,
  } = options;

  const qs = new URLSearchParams({
    landingURL: landingPath,
    landingOrigin: 'https://www.netflix.com',
    inapp: 'false',
    isConsumptionOnly: 'false',
    logConsumptionOnly: 'false',
    languages: 'en-ID',
    netflixClientPlatform: 'browser',
    supportCategory: 'innovation',
    method: 'call',
    callPath: JSON.stringify(['aui', 'moneyball', 'next']),
    falcor_server: '0.1.0',
  });

  const url = `https://www.netflix.com/api/aui/pathEvaluator/web/%5E2.0.0?${qs.toString()}`;
  const body = new URLSearchParams({
    allocations: JSON.stringify(allocations),
    tracingId,
    tracingGroupId: 'www.netflix.com',
    authURL,
    param: JSON.stringify(param),
  });

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: '*/*',
      'User-Agent': DEFAULT_UA,
      Origin: 'https://www.netflix.com',
      Referer: `https://www.netflix.com${refererPath}`,
      'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
      'x-netflix.request.client.context': '{"appstate":"foreground"}',
      'x-netflix.clienttype': 'akira',
      'x-netflix.uiversion': tracingId,
      'x-netflix.esn': esn,
      'x-netflix.esnprefix': 'NFCDCH-02-',
      'x-netflix.nq.stack': 'prod',
      'x-netflix.request.routing':
        '{"path":"/nq/aui/endpoint/%5E1.0.0-web/pathEvaluator","control_tag":"auinqweb"}',
      'x-netflix.request.attempt': '1',
      'x-netflix.osname': 'Windows',
      'x-netflix.browsername': 'Chrome',
      'x-netflix.browserversion': '159',
      'x-netflix.osversion': '10.0',
      'x-netflix.osfullname': 'Windows 10',
      Cookie: cookieJar,
    },
    body: body.toString(),
    signal: AbortSignal.timeout(25000),
  });

  const updatedJar = mergeCookieHeader(cookieJar, extractSetCookiesMap(response));

  if (response.status === 429 || response.status === 403) {
    return { ok: false, rateLimited: true, cookieJar: updatedJar };
  }
  if (response.status === 401) {
    return { ok: false, unauthorized: true, cookieJar: updatedJar };
  }

  const text = await response.text();
  if (text.includes('"code":"Unauthorized"')) {
    return { ok: false, unauthorized: true, cookieJar: updatedJar, rawPreview: text.slice(0, 300) };
  }

  try {
    const json = JSON.parse(text);
    const value = json?.jsonGraph?.aui?.moneyball?.next?.value;
    const result = value?.result;
    const userContext = value?.userContext;
    const rawNextAuth = userContext?.authURL || result?.authURL || authURL;
    const nextAuthUrl = rawNextAuth ? decodeNetflixAuthUrl(String(rawNextAuth)) : authURL;

    return {
      ok: Boolean(result),
      result,
      userContext,
      nextAuthUrl,
      cookieJar: updatedJar,
      rawPreview: text.slice(0, 400),
    };
  } catch {
    return { ok: false, cookieJar: updatedJar, rawPreview: text.slice(0, 400) };
  }
}

export interface SecondarySessionMintResult {
  ok: boolean;
  cookieHeader?: string;
  cookiesMap?: Record<string, string>;
  reason?: string;
}

/**
 * Buat sesi login sekunder yang independen lewat nftoken sebelum proses transfer/salin,
 * sehingga jika Netflix menonaktifkan sesi yang dipakai transfer, sesi utama di DB tetap hidup
 * (atau sesi sekunder dapat di-import kembali ke DB).
 */
export async function mintSecondaryNetflixSessionViaNftoken(
  sourceCookies: any[],
  ownerGuid?: string | null,
): Promise<SecondarySessionMintResult> {
  if (!Array.isArray(sourceCookies) || sourceCookies.length === 0) {
    return { ok: false, reason: 'no_source_cookies' };
  }

  const netflixIdCookie = sourceCookies.find((c: any) => c?.name === 'NetflixId');
  const secureNetflixIdCookie = sourceCookies.find((c: any) => c?.name === 'SecureNetflixId');
  const nfvdidCookie = sourceCookies.find((c: any) => c?.name === 'nfvdid');

  if (!netflixIdCookie?.value) {
    return { ok: false, reason: 'missing_netflix_id' };
  }

  const ftlCookieParts = [`NetflixId=${netflixIdCookie.value}`];
  if (secureNetflixIdCookie?.value) ftlCookieParts.push(`SecureNetflixId=${secureNetflixIdCookie.value}`);
  if (nfvdidCookie?.value) ftlCookieParts.push(`nfvdid=${nfvdidCookie.value}`);

  const profileGuid = ownerGuid || 'A4CS633D7VCBPE2GPK2HL4EKOE';
  const queryParams: Record<string, string> = {
    appVersion: '15.48.1',
    config:
      '{"gamesInTrailersEnabled":"false","isTrailersEvidenceEnabled":"false","cdsMyListSortEnabled":"true","kidsBillboardEnabled":"true","addHorizontalBoxArtToVideoSummariesEnabled":"false","skOverlayTestEnabled":"false","homeFeedTestTVMovieListsEnabled":"false","baselineOnIpadEnabled":"true","trailersVideoIdLoggingFixEnabled":"true","postPlayPreviewsEnabled":"false","bypassContextualAssetsEnabled":"false","roarEnabled":"false","useSeason1AltLabelEnabled":"false","disableCDSSearchPaginationSectionKinds":["searchVideoCarousel"],"cdsSearchHorizontalPaginationEnabled":"true","searchPreQueryGamesEnabled":"true","kidsMyListEnabled":"true","billboardEnabled":"true","useCDSGalleryEnabled":"true","contentWarningEnabled":"true","videosInPopularGamesEnabled":"true","avifFormatEnabled":"false","sharksEnabled":"true"}',
    device_type: 'NFAPPL-02-',
    esn: 'NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200',
    idiom: 'phone',
    iosVersion: '15.8.5',
    isTablet: 'false',
    languages: 'en-US',
    locale: 'en-US',
    maxDeviceWidth: '375',
    model: 'saget',
    modelType: 'IPHONE8-1',
    odpAware: 'true',
    path: '["account","token","default"]',
    pathFormat: 'graph',
    pixelDensity: '2.0',
    progressive: 'false',
    responseFormat: 'json',
  };

  try {
    const urlObj = new URL('https://ios.prod.ftl.netflix.com/iosui/user/15.48');
    for (const [k, v] of Object.entries(queryParams)) {
      urlObj.searchParams.set(k, v);
    }

    const tokenResp = await fetch(urlObj.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'Argo/15.48.1 (iPhone; iOS 15.8.5; Scale/2.00)',
        'x-netflix.request.attempt': '1',
        'x-netflix.request.client.user.guid': profileGuid,
        'x-netflix.context.profile-guid': profileGuid,
        'x-netflix.request.routing': '{"path":"/nq/mobile/nqios/~15.48.0/user","control_tag":"iosui_argo"}',
        'x-netflix.context.app-version': '15.48.1',
        'x-netflix.argo.translated': 'true',
        'x-netflix.context.form-factor': 'phone',
        'x-netflix.context.sdk-version': '2012.4',
        'x-netflix.client.appversion': '15.48.1',
        'x-netflix.context.max-device-width': '375',
        'x-netflix.context.ab-tests': '',
        'x-netflix.tracing.cl.useractionid': crypto.randomUUID().toUpperCase(),
        'x-netflix.client.type': 'argo',
        'x-netflix.client.ftl.esn':
          'NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200',
        'x-netflix.context.locales': 'en-US',
        'x-netflix.context.top-level-uuid': crypto.randomUUID().toUpperCase(),
        'x-netflix.client.iosversion': '15.8.5',
        'accept-language': 'en-US;q=1',
        'x-netflix.argo.abtests': '',
        'x-netflix.context.os-version': '15.8.5',
        'x-netflix.request.client.context': '{"appState":"foreground"}',
        'x-netflix.context.ui-flavor': 'argo',
        'x-netflix.argo.nfnsm': '9',
        'x-netflix.context.pixel-density': '2.0',
        'x-netflix.request.toplevel.uuid': crypto.randomUUID().toUpperCase(),
        'x-netflix.request.client.timezoneid': 'Asia/Jakarta',
        Cookie: ftlCookieParts.join('; '),
      },
      signal: AbortSignal.timeout(12000),
    });

    if (!tokenResp.ok) {
      return { ok: false, reason: `ftl_http_${tokenResp.status}` };
    }

    const tokenJson: any = await tokenResp.json();
    const nftoken: string | undefined = tokenJson?.value?.account?.token?.default?.token;
    if (!nftoken) {
      return { ok: false, reason: 'missing_nftoken' };
    }

    // Redeem nftoken dalam cookie jar kosong agar menghasilkan NetflixId baru yang terpisah
    let jarMap: Record<string, string> = {};
    let currentUrl = `https://www.netflix.com/login?nftoken=${encodeURIComponent(nftoken)}`;

    for (let hop = 0; hop < 6; hop++) {
      const cookieStr = Object.entries(jarMap)
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      const resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          ...(cookieStr ? { Cookie: cookieStr } : {}),
        },
        signal: AbortSignal.timeout(15000),
      });

      const setMap = extractSetCookiesMap(resp);
      if (Object.keys(setMap).length > 0) {
        jarMap = { ...jarMap, ...setMap };
      }

      const loc = resp.headers.get('location');
      if (!loc || resp.status < 300 || resp.status >= 400) {
        break;
      }

      const nextUrl = loc.startsWith('http') ? loc : `https://www.netflix.com${loc}`;
      if (!nextUrl.includes('netflix.com')) {
        break;
      }
      currentUrl = nextUrl;
    }

    if (!jarMap.NetflixId) {
      return { ok: false, reason: 'nftoken_no_netflix_id' };
    }

    const newCookieHeader = Object.entries(jarMap)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

    const verify = await fetchNetflixProfilesSummary(newCookieHeader);
    if (!verify.ok || verify.expired) {
      return { ok: false, reason: 'secondary_session_verify_failed' };
    }

    return {
      ok: true,
      cookieHeader: newCookieHeader,
      cookiesMap: jarMap,
    };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'nftoken_exception' };
  }
}

export interface TransferNetflixProfileHttpResult {
  ok: boolean;
  expired?: boolean;
  rateLimited?: boolean;
  ineligible?: boolean;
  invalidTargetCredentials?: boolean;
  targetFull?: boolean;
  targetOnHold?: boolean;
  errorMessage?: string;
}

/**
 * Transfer profil Slot 2–5 dari Akun A (sourceCookieHeader) ke Akun B (targetEmail + targetPassword)
 * sesuai flow HTTP Moneyball pada transfer profil.har.
 * Menggunakan cookie jar terpisah di memori agar sesi Akun A di DB tidak berubah.
 */
export async function transferNetflixProfileHttp(
  sourceCookieHeader: string,
  profileGuid: string,
  targetEmail: string,
  targetPassword: string,
): Promise<TransferNetflixProfileHttpResult> {
  let cookieJar = sourceCookieHeader;

  // Step 1: GET /account/profile/transfer/{guid} (manual redirect untuk menangkap Set-Cookie 302)
  const initResp = await fetch(
    `https://www.netflix.com/account/profile/transfer/${encodeURIComponent(profileGuid)}`,
    {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
        Referer: `https://www.netflix.com/settings/${encodeURIComponent(profileGuid)}`,
        Cookie: cookieJar,
      },
      signal: AbortSignal.timeout(20000),
    },
  );

  cookieJar = mergeCookieHeader(cookieJar, extractSetCookiesMap(initResp));

  if (initResp.status === 429 || initResp.status === 403) {
    return { ok: false, rateLimited: true, errorMessage: 'Netflix membatasi request sementara (403/429).' };
  }

  let contextUrl = 'https://www.netflix.com/account/profile/transfercontext';
  const loc = initResp.headers.get('location');
  if (loc) {
    if (loc.includes('/login')) {
      return { ok: false, expired: true, errorMessage: 'Cookie sesi akun sumber sudah kedaluwarsa.' };
    }
    if (!loc.includes('/account/profile/transfer')) {
      return {
        ok: false,
        ineligible: true,
        errorMessage: 'Profil ini tidak memenuhi syarat untuk ditransfer/disalin di Netflix (kemungkinan Profil Anak, masih terkunci PIN, atau akun baru).',
      };
    }
    contextUrl = loc.startsWith('http') ? loc : `https://www.netflix.com${loc}`;
  } else if (initResp.url?.includes('/login')) {
    return { ok: false, expired: true, errorMessage: 'Cookie sesi akun sumber sudah kedaluwarsa.' };
  }

  // Step 2: GET /account/profile/transfercontext
  const ctxResp = await fetch(contextUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
      Referer: `https://www.netflix.com/settings/${encodeURIComponent(profileGuid)}`,
      Cookie: cookieJar,
    },
    signal: AbortSignal.timeout(20000),
  });

  cookieJar = mergeCookieHeader(cookieJar, extractSetCookiesMap(ctxResp));

  if (ctxResp.status === 429 || ctxResp.status === 403) {
    return { ok: false, rateLimited: true, errorMessage: 'Netflix membatasi akses halaman transfercontext (403/429).' };
  }

  const finalCtxUrl = ctxResp.url || '';
  const html = await ctxResp.text();

  if (finalCtxUrl.includes('/login') || finalCtxUrl.includes('/id/login')) {
    return { ok: false, expired: true, errorMessage: 'Cookie sesi akun sumber kedaluwarsa (redirect ke login).' };
  }

  const authMatch = html.match(/"authURL":"([^"]+)"/);
  if (!authMatch) {
    return {
      ok: false,
      ineligible: true,
      errorMessage: 'Halaman transfer profil Netflix tidak memuat authURL (profil kemungkinan tidak memenuhi syarat transfer).',
    };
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

  const tracingId =
    html.match(/"appVersion"\s*:\s*"([^"]+)"/)?.[1] ||
    html.match(/"tracingId"\s*:\s*"([^"]+)"/)?.[1] ||
    APP_VERSION;
  const esn =
    html.match(/"esn"\s*:\s*"(NFCDCH-02-[A-Z0-9]+)"/)?.[1] ||
    DEFAULT_WEB_ESN;

  // Step 3: profileTransferContext -> nextAction
  const step3 = await callTransferMoneyballNext({
    cookieJar,
    landingPath: '/account/profile/transfercontext',
    refererPath: '/account/profile/transfercontext',
    allocations,
    tracingId,
    esn,
    authURL,
    param: {
      flow: 'memberSimplicity',
      mode: 'profileTransferContext',
      action: 'nextAction',
      fields: { previousMode: '' },
    },
  });

  if (step3.rateLimited) {
    return { ok: false, rateLimited: true, errorMessage: 'Rate limit Netflix pada langkah transferContext.' };
  }
  if (step3.unauthorized) {
    return { ok: false, expired: true, errorMessage: 'Sesi transferContext ditolak (Unauthorized).' };
  }
  if (!step3.ok || step3.result?.mode !== 'profileTransferSelectAccountType') {
    const errCode = step3.result?.fields?.errorCode?.value || step3.result?.mode || 'UNKNOWN';
    return {
      ok: false,
      ineligible: true,
      errorMessage: `Gagal masuk pemilihan tipe akun transfer (status Netflix: ${errCode}).`,
    };
  }

  // Step 4: profileTransferSelectAccountType -> existingAccount
  const step4 = await callTransferMoneyballNext({
    cookieJar: step3.cookieJar,
    landingPath: '/account/profile/transferselect',
    refererPath: '/account/profile/transferselect',
    allocations,
    tracingId,
    esn,
    authURL: step3.nextAuthUrl || authURL,
    param: {
      flow: 'memberSimplicity',
      mode: 'profileTransferSelectAccountType',
      action: 'nextAction',
      fields: {
        accountType: { value: 'existingAccount' },
        previousMode: 'profileTransferContext',
      },
    },
  });

  if (step4.rateLimited) {
    return { ok: false, rateLimited: true, errorMessage: 'Rate limit Netflix pada langkah pemilihan akun.' };
  }
  if (step4.unauthorized) {
    return { ok: false, expired: true, errorMessage: 'Sesi pemilihan akun transfer ditolak (Unauthorized).' };
  }
  if (!step4.ok || step4.result?.mode !== 'profileTransferLogin') {
    return {
      ok: false,
      errorMessage: `Langkah pilih Existing Account tidak mengarah ke login (${step4.result?.mode || 'unknown'}).`,
    };
  }

  // Step 5: profileTransferLogin -> loginAction ke Akun B
  const step5 = await callTransferMoneyballNext({
    cookieJar: step4.cookieJar,
    landingPath: '/account/profile/transferlogin',
    refererPath: '/account/profile/transferlogin',
    allocations,
    tracingId,
    esn,
    authURL: step4.nextAuthUrl || step3.nextAuthUrl || authURL,
    param: {
      flow: 'memberSimplicity',
      mode: 'profileTransferLogin',
      action: 'loginAction',
      fields: {
        userLoginId: { value: targetEmail },
        password: { value: targetPassword },
        countryCode: { value: '+62' },
        countryIsoCode: { value: 'ID' },
        previousMode: 'profileTransferSelectAccountType',
      },
    },
  });

  if (step5.rateLimited) {
    return { ok: false, rateLimited: true, errorMessage: 'Rate limit Netflix saat login akun tujuan.' };
  }
  if (step5.unauthorized) {
    return { ok: false, expired: true, errorMessage: 'Sesi login transfer ditolak (Unauthorized).' };
  }
  if (!step5.ok || step5.result?.mode !== 'profileTransferConfirm') {
    const errCode = String(
      step5.result?.fields?.errorCode?.value ||
      step5.result?.fields?.errorMessage?.value ||
      step5.result?.mode ||
      '',
    );
    const lowerErr = errCode.toLowerCase();
    if (lowerErr.includes('password') || lowerErr.includes('credential') || lowerErr.includes('login')) {
      return {
        ok: false,
        invalidTargetCredentials: true,
        errorMessage: `Login ke akun tujuan (${targetEmail}) ditolak Netflix (${errCode}). Pastikan password di database sesuai.`,
      };
    }
    if (lowerErr.includes('max_profile') || lowerErr.includes('full') || lowerErr.includes('slot')) {
      return {
        ok: false,
        targetFull: true,
        errorMessage: `Akun tujuan (${targetEmail}) penuh (5 profil). Hapus 1 profil di akun tujuan terlebih dahulu.`,
      };
    }
    if (lowerErr.includes('on_hold') || lowerErr.includes('hold')) {
      return {
        ok: false,
        targetOnHold: true,
        errorMessage: `Akun tujuan (${targetEmail}) sedang ditangguhkan (On Hold) di Netflix dan tidak dapat menerima profil baru. Silakan cari email lain.`,
      };
    }
    return {
      ok: false,
      errorMessage: `Gagal memverifikasi akun tujuan di Netflix (${errCode || 'respon tidak dikenal'}).`,
    };
  }

  // Step 6: profileTransferConfirm -> confirmProfileTransferAction
  const step6 = await callTransferMoneyballNext({
    cookieJar: step5.cookieJar,
    landingPath: '/account/profile/transferconfirm',
    refererPath: '/account/profile/transferconfirm',
    allocations,
    tracingId,
    esn,
    authURL: step5.nextAuthUrl || step4.nextAuthUrl || authURL,
    param: {
      flow: 'memberSimplicity',
      mode: 'profileTransferConfirm',
      action: 'confirmProfileTransferAction',
      fields: { previousMode: 'profileTransferLogin' },
    },
  });

  if (step6.rateLimited) {
    return { ok: false, rateLimited: true, errorMessage: 'Rate limit Netflix saat konfirmasi transfer.' };
  }
  if (step6.unauthorized) {
    return { ok: false, expired: true, errorMessage: 'Sesi konfirmasi transfer ditolak (Unauthorized).' };
  }

  const completed =
    step6.result?.fields?.profileTransferComplete?.value === true ||
    step6.result?.mode === 'preMemberHomeWait';

  if (!completed) {
    const errCode = step6.result?.fields?.errorCode?.value || step6.result?.mode || 'unknown';
    return {
      ok: false,
      errorMessage: `Konfirmasi transfer profil tidak berhasil diselesaikan (${errCode}).`,
    };
  }

  return { ok: true };
}
