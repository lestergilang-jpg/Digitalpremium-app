import * as crypto from 'crypto';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

const APP_VERSION = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';

const RESET_PQ = {
  aleProvision:
    process.env.NETFLIX_PQ_ALE_PROVISION || '40fdbbd2-af28-4962-bb30-e0025648e2de',
  changePassword:
    process.env.NETFLIX_PQ_CHANGE_PASSWORD || 'aef2660a-b945-4926-880b-5bae3f7c3586',
};

/**
 * Generator sandi acak identik dengan Bot2 V3 (3 huruf kecil mudah dibaca + 3 angka)
 */
export function generateRandomNetflixPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const numbers = '0123456789';
  let result = '';
  for (let i = 0; i < 3; i++) {
    result += letters.charAt(Math.floor(Math.random() * letters.length));
  }
  for (let i = 0; i < 3; i++) {
    result += numbers.charAt(Math.floor(Math.random() * numbers.length));
  }
  return result;
}

/**
 * Kalkulasi status akun pasca-reset identik dengan Bot2 (kalender WIB + batas H-1 jam 15:00)
 */
export function calculatePostResetAccountState(
  subscriptionExpiry?: Date | string | null,
): { status: 'ready' | 'disable'; reason: string } {
  if (!subscriptionExpiry) {
    return { status: 'ready', reason: 'No expiry date provided' };
  }

  const now = new Date();
  const expiry = new Date(subscriptionExpiry);
  if (isNaN(expiry.getTime())) {
    return { status: 'ready', reason: 'Invalid expiry date format' };
  }

  if (now > expiry) {
    return { status: 'disable', reason: 'Sudah lewat tanggal (Kadaluarsa)' };
  }

  const getWIBParts = (date: Date) => {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
    const partMap: Record<string, number> = {};
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== 'literal') {
        partMap[part.type] = parseInt(part.value, 10);
      }
    }
    return partMap;
  };

  const nowParts = getWIBParts(now);
  const expiryParts = getWIBParts(expiry);

  const nowDateOnly = new Date(nowParts.year, nowParts.month - 1, nowParts.day);
  const expiryDateOnly = new Date(expiryParts.year, expiryParts.month - 1, expiryParts.day);
  const diffDays = Math.ceil(
    (expiryDateOnly.getTime() - nowDateOnly.getTime()) / (1000 * 60 * 60 * 24),
  );

  if (diffDays <= 0) {
    return { status: 'disable', reason: 'Sudah masuk hari kedaluwarsa' };
  }

  if (diffDays === 1 && nowParts.hour >= 15) {
    return { status: 'disable', reason: 'Sudah lewat jam 15:00 (Hari Terakhir H-1)' };
  }

  return { status: 'ready', reason: 'Masih aktif' };
}

/**
 * Enkripsi ALE JWE (RFC 7518, alg: dir, enc: A128GCM, AAD = ASCII protected header base64url)
 */
export function encryptAleJwe(aesKey16: Buffer, kid: string, plaintext: string): string {
  const headerJson = JSON.stringify({ alg: 'dir', enc: 'A128GCM', kid });
  const encHeader = Buffer.from(headerJson, 'utf8').toString('base64url');
  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv('aes-128-gcm', aesKey16, iv);
  cipher.setAAD(Buffer.from(encHeader, 'ascii'));

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${encHeader}..${iv.toString('base64url')}.${ciphertext.toString('base64url')}.${authTag.toString('base64url')}`;
}

function parseSetCookieHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const sc of list) {
    const pair = sc.split(';')[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq > 0) {
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (name && val !== undefined) {
        result[name] = val;
      }
    }
  }
  return result;
}

function mergeCookiesToHeader(baseHeader: string, updates: Record<string, string>): string {
  const map = new Map<string, string>();
  for (const part of baseHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      map.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }
  for (const [k, v] of Object.entries(updates)) {
    if (k && v !== '') map.set(k, v);
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function mergeUpdatedCookiesIntoArray(
  existingCookies: any[],
  updates: Record<string, string>,
): any[] {
  const list = Array.isArray(existingCookies) ? [...existingCookies] : [];
  for (const [name, value] of Object.entries(updates)) {
    if (!name || !value) continue;
    const idx = list.findIndex((c) => c && c.name === name);
    if (idx >= 0) {
      list[idx] = { ...list[idx], value };
    } else {
      list.push({
        name,
        value,
        domain: '.netflix.com',
        path: '/',
        secure: true,
        httpOnly: name === 'SecureNetflixId' || name === 'NetflixId',
      });
    }
  }
  return list;
}

function buildResetGqlHeaders(
  cookieHeader: string,
  operationName: string,
  referer: string,
  aleToken?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: '*/*',
    'User-Agent': DESKTOP_UA,
    Origin: 'https://www.netflix.com',
    Referer: referer,
    'x-netflix.context.app-version': APP_VERSION,
    'x-netflix.context.hawkins-version': HAWKINS_VERSION,
    'x-netflix.context.locales': 'id-id',
    'x-netflix.context.operation-name': operationName,
    'x-netflix.context.ui-flavor': 'akira',
    'x-netflix.request.attempt': '1',
    'x-netflix.request.client.context': '{"appstate":"foreground"}',
    'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
    'x-netflix.request.originating.url': referer,
    'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
    Cookie: cookieHeader,
  };
  if (aleToken) {
    headers['x-netflix.context.ale.token'] = aleToken;
  }
  return headers;
}

async function provisionAleKey(
  cookieHeader: string,
  referer: string,
): Promise<{
  ok: boolean;
  expired?: boolean;
  rateLimited?: boolean;
  aesKey?: Buffer;
  kid?: string;
  aleToken?: string;
  error?: string;
}> {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const pubDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const pubB64u = pubDer.toString('base64url');

  const response = await fetch('https://www.netflix.com/graphql', {
    method: 'POST',
    headers: buildResetGqlHeaders(cookieHeader, 'AleProvision', referer),
    body: JSON.stringify({
      operationName: 'AleProvision',
      variables: {
        keyProvisionReq: {
          ver: 1,
          scheme: 'A128GCM',
          type: 'CLCS',
          keyx: {
            scheme: 'RSA-OAEP-256',
            data: { pubkey: pubB64u },
          },
        },
      },
      extensions: {
        persistedQuery: {
          id: RESET_PQ.aleProvision,
          version: 102,
        },
      },
    }),
    signal: AbortSignal.timeout(20000),
  });

  if (response.status === 403 || response.status === 429) {
    return { ok: false, rateLimited: true, error: `HTTP ${response.status}` };
  }
  if (response.status === 401) {
    return { ok: false, expired: true, error: 'HTTP 401' };
  }

  const text = await response.text();
  try {
    const json = JSON.parse(text);
    const kp = json?.data?.keyProvision;
    const wrappedkey = kp?.keyx?.data?.wrappedkey;
    const kid = kp?.keyx?.kid;
    const aleToken = kp?.token;

    if (!wrappedkey || !kid || !aleToken) {
      const errStr = JSON.stringify(json?.errors || text).toLowerCase();
      if (errStr.includes('unauth') || errStr.includes('not logged')) {
        return { ok: false, expired: true, error: 'Unauthorized AleProvision' };
      }
      return { ok: false, error: `Bad AleProvision response: ${text.slice(0, 240)}` };
    }

    const aesKey = crypto.privateDecrypt(
      {
        key: privateKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      Buffer.from(wrappedkey, 'base64url'),
    );

    return { ok: true, aesKey, kid, aleToken };
  } catch (err: any) {
    return { ok: false, error: `AleProvision parse/decrypt error: ${err.message}` };
  }
}

export interface ChangePasswordHttpResult {
  ok: boolean;
  reason?:
    | 'SUCCESS'
    | 'WRONG_PASSWORD'
    | 'SESSION_EXPIRED'
    | 'RATE_LIMITED'
    | 'INVALID_LINK'
    | 'ERROR';
  message: string;
  updatedCookies?: Record<string, string>;
}

/**
 * Jalur 1: Ubah sandi via akun yang sudah login (AleProvision + ChangePassword dengan currentPassword)
 */
export async function changeNetflixPasswordViaAccount(
  cookieHeader: string,
  currentPassword: string,
  newPassword: string,
): Promise<ChangePasswordHttpResult> {
  const referer = 'https://www.netflix.com/password';
  const ale = await provisionAleKey(cookieHeader, referer);
  if (ale.rateLimited) {
    return { ok: false, reason: 'RATE_LIMITED', message: 'Netflix membatasi request (403/429).' };
  }
  if (ale.expired) {
    return { ok: false, reason: 'SESSION_EXPIRED', message: 'Cookie sesi Netflix sudah kedaluwarsa.' };
  }
  if (!ale.ok || !ale.aesKey || !ale.kid || !ale.aleToken) {
    return { ok: false, reason: 'ERROR', message: ale.error || 'Gagal inisialisasi enkripsi ALE.' };
  }

  const jweCurrent = encryptAleJwe(ale.aesKey, ale.kid, currentPassword);
  const jweNew = encryptAleJwe(ale.aesKey, ale.kid, newPassword);
  const jweConfirm = encryptAleJwe(ale.aesKey, ale.kid, newPassword);

  const response = await fetch('https://www.netflix.com/graphql', {
    method: 'POST',
    headers: buildResetGqlHeaders(cookieHeader, 'ChangePassword', referer, ale.aleToken),
    body: JSON.stringify({
      operationName: 'ChangePassword',
      variables: {
        currentPassword: { isEncrypted: true, value: jweCurrent },
        newPassword: { isEncrypted: true, value: jweNew },
        confirmedNewPassword: { isEncrypted: true, value: jweConfirm },
        signOutOfAllDevices: true,
      },
      extensions: {
        persistedQuery: {
          id: RESET_PQ.changePassword,
          version: 102,
        },
      },
    }),
    signal: AbortSignal.timeout(20000),
  });

  if (response.status === 403 || response.status === 429) {
    return { ok: false, reason: 'RATE_LIMITED', message: 'Netflix membatasi request ChangePassword (403/429).' };
  }
  if (response.status === 401) {
    return { ok: false, reason: 'SESSION_EXPIRED', message: 'Sesi cookie tidak valid saat ChangePassword.' };
  }

  const updatedCookies = parseSetCookieHeaders(response.headers);
  const text = await response.text();

  try {
    const json = JSON.parse(text);
    const nextNode = json?.data?.growthChangePassword?.userJourneyNodeName;
    if (nextNode === 'YOUR_ACCOUNT') {
      return {
        ok: true,
        reason: 'SUCCESS',
        message: 'Password berhasil diubah via HTTP akun.',
        updatedCookies,
      };
    }

    const errText = JSON.stringify(json).toLowerCase();
    if (
      errText.includes('incorrect') ||
      errText.includes('wrong') ||
      errText.includes('invalid_current_password') ||
      errText.includes('sandi saat ini') ||
      errText.includes('password_mismatch')
    ) {
      return {
        ok: false,
        reason: 'WRONG_PASSWORD',
        message: 'Sandi lama tidak cocok di Netflix.',
      };
    }
    if (errText.includes('unauth') || errText.includes('not_logged_in') || errText.includes('session')) {
      return {
        ok: false,
        reason: 'SESSION_EXPIRED',
        message: 'Sesi login Netflix sudah kedaluwarsa.',
      };
    }

    const apiMsg =
      json?.data?.growthChangePassword?.errorMessage ||
      json?.errors?.[0]?.message ||
      text.slice(0, 220);
    return {
      ok: false,
      reason: 'ERROR',
      message: `ChangePassword ditolak Netflix: ${apiMsg}`,
    };
  } catch {
    return {
      ok: false,
      reason: 'ERROR',
      message: `Respons ChangePassword bukan JSON: ${text.slice(0, 200)}`,
    };
  }
}

/**
 * Jalur 2: Ubah sandi via link reset email GAS (https://www.netflix.com/password?g=...&nftoken=...)
 * Tanpa currentPassword dan tanpa reCAPTCHA — sekaligus menangkap cookie sesi login baru!
 */
export async function changeNetflixPasswordViaResetLink(
  resetLinkUrl: string,
  newPassword: string,
): Promise<ChangePasswordHttpResult> {
  // 1. GET link reset email untuk menukar nftoken menjadi cookie sesi login baru
  let currentUrl = resetLinkUrl.trim();
  const collectedCookies: Record<string, string> = {};

  for (let hop = 0; hop < 5; hop++) {
    const cookieHeader = Object.entries(collectedCookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

    const resp = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': DESKTOP_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      signal: AbortSignal.timeout(20000),
    });

    Object.assign(collectedCookies, parseSetCookieHeaders(resp.headers));

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) break;
      currentUrl = loc.startsWith('http') ? loc : new URL(loc, currentUrl).toString();
      continue;
    }

    const html = await resp.text();
    if (
      currentUrl.includes('/loginhelp') ||
      html.includes('expired') ||
      html.includes('kedaluwarsa')
    ) {
      if (!collectedCookies.NetflixId) {
        return {
          ok: false,
          reason: 'INVALID_LINK',
          message: 'Link reset email Netflix sudah kedaluwarsa atau tidak valid.',
        };
      }
    }
    break;
  }

  const baseCookieHeader = Object.entries(collectedCookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

  if (!collectedCookies.NetflixId) {
    return {
      ok: false,
      reason: 'INVALID_LINK',
      message: 'Link reset email tidak menghasilkan cookie sesi NetflixId (kemungkinan link sudah kedaluwarsa/terpakai).',
    };
  }

  // 2. AleProvision
  const ale = await provisionAleKey(baseCookieHeader, currentUrl);
  if (ale.rateLimited) {
    return { ok: false, reason: 'RATE_LIMITED', message: 'Netflix membatasi request (403/429).' };
  }
  if (!ale.ok || !ale.aesKey || !ale.kid || !ale.aleToken) {
    return { ok: false, reason: 'ERROR', message: ale.error || 'Gagal AleProvision via link reset.' };
  }

  // 3. ChangePassword TANPA currentPassword (identik dengan HAR reset_netflix_via_email.har [29])
  const jweNew = encryptAleJwe(ale.aesKey, ale.kid, newPassword);
  const jweConfirm = encryptAleJwe(ale.aesKey, ale.kid, newPassword);

  const response = await fetch('https://www.netflix.com/graphql', {
    method: 'POST',
    headers: buildResetGqlHeaders(baseCookieHeader, 'ChangePassword', currentUrl, ale.aleToken),
    body: JSON.stringify({
      operationName: 'ChangePassword',
      variables: {
        newPassword: { isEncrypted: true, value: jweNew },
        confirmedNewPassword: { isEncrypted: true, value: jweConfirm },
        signOutOfAllDevices: true,
      },
      extensions: {
        persistedQuery: {
          id: RESET_PQ.changePassword,
          version: 102,
        },
      },
    }),
    signal: AbortSignal.timeout(20000),
  });

  if (response.status === 403 || response.status === 429) {
    return { ok: false, reason: 'RATE_LIMITED', message: 'Rate limited saat ChangePassword via link email.' };
  }

  const finalCookies = { ...collectedCookies, ...parseSetCookieHeaders(response.headers) };
  const text = await response.text();

  try {
    const json = JSON.parse(text);
    const nextNode = json?.data?.growthChangePassword?.userJourneyNodeName;
    if (nextNode === 'YOUR_ACCOUNT') {
      return {
        ok: true,
        reason: 'SUCCESS',
        message: 'Password berhasil diubah via link reset email HTTP (cookie sesi baru tersimpan).',
        updatedCookies: finalCookies,
      };
    }

    const apiMsg =
      json?.data?.growthChangePassword?.errorMessage ||
      json?.errors?.[0]?.message ||
      text.slice(0, 220);
    return {
      ok: false,
      reason: 'ERROR',
      message: `ChangePassword via link email ditolak: ${apiMsg}`,
    };
  } catch {
    return {
      ok: false,
      reason: 'ERROR',
      message: `Respons ChangePassword bukan JSON: ${text.slice(0, 200)}`,
    };
  }
}

export { mergeCookiesToHeader };
