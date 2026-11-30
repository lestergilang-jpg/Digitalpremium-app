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
    .replace(/\u00a0/g, ' ')
    .trim();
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
      isMembershipActive: false,
    };
  }

  const nextBillingDate = extractNetflixField(html, 'nextBillingDate');
  const planPrice = extractNetflixField(html, 'planPrice');
  const planId = extractNetflixField(html, 'planId');
  const videoQuality = extractNetflixField(html, 'videoQuality');
  const localizedPlanName = extractNetflixField(html, 'localizedPlanName');
  const detectedOwnerGuid = extractNetflixField(html, 'ownerGuid');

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
    isMembershipActive,
    detectedOwnerGuid,
  };
}
