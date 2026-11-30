import * as crypto from 'crypto';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

const APP_VERSION = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';
const TV_SCREEN_UPDATE_PQ_ID =
  process.env.NETFLIX_PQ_SCREEN_UPDATE || '2acce0b3-6b27-4c5c-b3e1-79d35192cc6a';

export interface NetflixTvLoginHttpResult {
  ok: boolean;
  status: 'SUCCESS' | 'INVALID_PIN' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'ERROR';
  message: string;
  redirectUri?: string | null;
}

function decodeNetflixEscapes(raw: string): string {
  return raw
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"');
}

function extractSetCookies(headers: Headers): string[] {
  const anyHeaders = headers as any;
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie() as string[];
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function mergeCookieHeader(baseCookieHeader: string, setCookies: string[]): string {
  const map = new Map<string, string>();
  for (const part of baseCookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    map.set(trimmed.slice(0, eqIdx).trim(), trimmed.slice(eqIdx + 1).trim());
  }
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const val = firstPart.slice(eqIdx + 1).trim();
    if (val === '' || val.toLowerCase() === 'deleted') {
      map.delete(name);
    } else {
      map.set(name, val);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function findErrorMessageInNodes(nodes: any[]): string | null {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.inputPinCode_initialErrorMessage?.value) {
      return String(node.inputPinCode_initialErrorMessage.value);
    }
    if (node.initialErrorMessage?.value) {
      return String(node.initialErrorMessage.value);
    }
    if (node.showSystemAlert_message?.value) {
      return String(node.showSystemAlert_message.value);
    }
    if (node.alert?.message?.value) {
      return String(node.alert.message.value);
    }
    if (node.errorMessage?.value) {
      return String(node.errorMessage.value);
    }
  }
  return null;
}

function findTextSnippetsInNodes(nodes: any[]): string[] {
  const texts: string[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const val =
      node.plainContent?.value ||
      node.content?.value ||
      node.text?.value ||
      node.label?.value;
    if (typeof val === 'string' && val.trim()) {
      texts.push(val.trim());
    }
  }
  return texts;
}

function findEffectAlertMessage(effect: any): string | null {
  if (!effect || typeof effect !== 'object') return null;
  if (effect.alert?.message?.value) return String(effect.alert.message.value);
  if (effect.message?.value) return String(effect.message.value);
  if (effect.error?.message?.value) return String(effect.error.message.value);
  if (Array.isArray(effect.effects)) {
    for (const sub of effect.effects) {
      const found = findEffectAlertMessage(sub);
      if (found) return found;
    }
  }
  return null;
}

function findEffectOpenUri(effect: any): string | null {
  if (!effect || typeof effect !== 'object') return null;
  if (typeof effect.uri === 'string' && effect.uri) return effect.uri;
  if (typeof effect.url === 'string' && effect.url) return effect.url;
  if (Array.isArray(effect.effects)) {
    for (const sub of effect.effects) {
      const found = findEffectOpenUri(sub);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Submit an 8-digit Netflix TV activation code directly via HTTP (2 requests):
 *   1) GET https://www.netflix.com/tv2 -> extract `serverState` & `requestScreenUpdate_serverScreenUpdate`
 *   2) POST https://www.netflix.com/graphql (CLCSScreenUpdate) -> submit `rendezvousCode`
 */
export async function submitNetflixTvPinHttp(
  cookieHeader: string,
  pin: string,
  log: (msg: string) => void = () => {},
): Promise<NetflixTvLoginHttpResult> {
  const cleanPin = (pin || '').replace(/\D/g, '');
  if (cleanPin.length !== 8) {
    return {
      ok: false,
      status: 'INVALID_PIN',
      message: 'Kode TV harus terdiri dari tepat 8 digit angka.',
    };
  }

  // Step 1: GET https://www.netflix.com/tv2
  log('[LoginTvHttp] Step 1: GET https://www.netflix.com/tv2');
  let tvRes: Response;
  try {
    tvRes = await fetch('https://www.netflix.com/tv2', {
      method: 'GET',
      headers: {
        'User-Agent': MOBILE_UA,
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Upgrade-Insecure-Requests': '1',
        Cookie: cookieHeader,
      },
      redirect: 'follow',
    });
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal menghubungi Netflix (/tv2): ${err?.message || err}`,
    };
  }

  if (tvRes.status === 403 || tvRes.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi akses sementara (HTTP ${tvRes.status}). Coba lagi beberapa saat.`,
    };
  }

  const finalUrl = tvRes.url || '';
  const html = await tvRes.text();

  if (/\/login\b|\/id\/login\b|\/signin\b/i.test(finalUrl)) {
    log(`[LoginTvHttp] Redirected to login page: ${finalUrl}`);
    return {
      ok: false,
      status: 'SESSION_EXPIRED',
      message:
        'Cookie sesi Netflix sudah kedaluwarsa (redirect ke halaman login). Silakan Import Cookies baru.',
    };
  }

  const serverStateMatch = html.match(/"serverState":"([^"]+)"/);
  const serverScreenUpdateMatch = html.match(
    /"requestScreenUpdate_serverScreenUpdate":"([^"]+)"/,
  );

  if (!serverStateMatch || !serverScreenUpdateMatch) {
    const looksLikeLogin =
      /"mode":"login"/i.test(html) || /data-uia="login-page-title"/i.test(html);
    if (looksLikeLogin) {
      return {
        ok: false,
        status: 'SESSION_EXPIRED',
        message:
          'Cookie sesi Netflix sudah tidak aktif. Silakan Import Cookies baru terlebih dahulu.',
      };
    }
    log(
      `[LoginTvHttp] Missing CLCS tokens on /tv2 (status=${tvRes.status}, url=${finalUrl}, hasState=${!!serverStateMatch}, hasUpdate=${!!serverScreenUpdateMatch})`,
    );
    return {
      ok: false,
      status: 'ERROR',
      message:
        'Halaman /tv2 Netflix tidak mengembalikan token form PIN. Pastikan akun masih aktif dan cookie valid.',
    };
  }

  const serverState = decodeNetflixEscapes(serverStateMatch[1]);
  const serverScreenUpdate = decodeNetflixEscapes(serverScreenUpdateMatch[1]);
  const setCookies = extractSetCookies(tvRes.headers);
  const activeCookieHeader =
    setCookies.length > 0 ? mergeCookieHeader(cookieHeader, setCookies) : cookieHeader;

  // Step 2: POST https://www.netflix.com/graphql (CLCSScreenUpdate)
  const referer = `https://www.netflix.com/tv2?serverState=${encodeURIComponent(serverState)}`;
  log(
    `[LoginTvHttp] Step 2: POST /graphql CLCSScreenUpdate (pin=${cleanPin.slice(0, 2)}****${cleanPin.slice(-2)})`,
  );

  let gqlRes: Response;
  try {
    gqlRes = await fetch('https://www.netflix.com/graphql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: '*/*',
        'User-Agent': MOBILE_UA,
        Origin: 'https://www.netflix.com',
        Referer: referer,
        'x-netflix.context.app-version': APP_VERSION,
        'x-netflix.context.form-factor': 'phone',
        'x-netflix.context.from-app': 'false',
        'x-netflix.context.hawkins-version': HAWKINS_VERSION,
        'x-netflix.context.is-android-stub-app': 'false',
        'x-netflix.context.is-android-webview': 'false',
        'x-netflix.context.is-consumption-only': 'false',
        'x-netflix.context.is-inapp-browser': 'false',
        'x-netflix.context.is-ios-webview': 'false',
        'x-netflix.context.locales': 'id-id',
        'x-netflix.context.operation-name': 'CLCSScreenUpdate',
        'x-netflix.context.ui-flavor': 'akira',
        'x-netflix.request.attempt': '1',
        'x-netflix.request.clcs.bucket': 'high',
        'x-netflix.request.client.context': JSON.stringify({
          appView: 'rendezvousCodeEntry',
          action: 'Submitted',
          appstate: 'foreground',
        }),
        'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
        'x-netflix.request.originating.url': referer,
        'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
        Cookie: activeCookieHeader,
      },
      body: JSON.stringify({
        operationName: 'CLCSScreenUpdate',
        variables: {
          format: 'HTML',
          imageFormat: 'PNG',
          locale: 'id-ID',
          serverState,
          inputFields: [
            {
              name: 'rendezvousCode',
              value: {
                stringValue: cleanPin,
              },
            },
          ],
          serverScreenUpdate,
        },
        extensions: {
          persistedQuery: {
            id: TV_SCREEN_UPDATE_PQ_ID,
            version: 102,
          },
        },
      }),
    });
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal mengirim kode TV ke Netflix: ${err?.message || err}`,
    };
  }

  if (gqlRes.status === 403 || gqlRes.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi permintaan (HTTP ${gqlRes.status}). Tunggu beberapa saat lalu coba lagi.`,
    };
  }

  const rawText = await gqlRes.text();
  let json: any = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    log(`[LoginTvHttp] Non-JSON GraphQL response (HTTP ${gqlRes.status}): ${rawText.slice(0, 300)}`);
    return {
      ok: false,
      status: 'ERROR',
      message: `Respon Netflix tidak valid (HTTP ${gqlRes.status}).`,
    };
  }

  if (Array.isArray(json?.errors) && json.errors.length > 0) {
    const errMsg = json.errors.map((e: any) => e?.message).filter(Boolean).join('; ');
    log(`[LoginTvHttp] GraphQL errors: ${errMsg}`);
    if (/unauth|login|session|expired|member/i.test(errMsg)) {
      return {
        ok: false,
        status: 'SESSION_EXPIRED',
        message: `Sesi Netflix tidak valid (${errMsg}). Silakan Import Cookies baru.`,
      };
    }
    return {
      ok: false,
      status: 'ERROR',
      message: errMsg || 'Netflix mengembalikan error GraphQL saat memverifikasi kode TV.',
    };
  }

  const update = json?.data?.result ?? json?.data?.clcsScreenUpdate;
  if (!update) {
    // If HTTP 200 with no GraphQL errors and explicit null result, Netflix dismissed the flow (success)
    if (gqlRes.ok && json?.data && ('result' in json.data || 'clcsScreenUpdate' in json.data)) {
      log(`[LoginTvHttp] Null screen update with HTTP ${gqlRes.status} and no errors -> treating as SUCCESS`);
      return {
        ok: true,
        status: 'SUCCESS',
        message: 'Login TV berhasil! Perangkat TV sudah terhubung ke akun Netflix.',
      };
    }
    log(`[LoginTvHttp] Empty result/clcsScreenUpdate: ${rawText.slice(0, 400)}`);
    return {
      ok: false,
      status: 'ERROR',
      message: 'Netflix tidak mengembalikan status verifikasi kode TV.',
    };
  }

  const typename: string = update.__typename || update.screenUpdateType || '';

  // Case A: CLCSScreenUpdateEffect (redirect / dismiss / alert)
  if (typename === 'CLCSScreenUpdateEffect') {
    const effect = update.effect;
    const effectType = effect?.__typename || '';
    const uri = findEffectOpenUri(effect);
    const alertMsg = findEffectAlertMessage(effect);

    log(
      `[LoginTvHttp] Effect response: effectType=${effectType}, uri=${uri || '-'}, alert=${alertMsg || '-'}`,
    );

    if (uri && /\/login\b|\/signin\b/i.test(uri)) {
      return {
        ok: false,
        status: 'SESSION_EXPIRED',
        message: 'Sesi Netflix kedaluwarsa saat verifikasi TV. Silakan Import Cookies baru.',
        redirectUri: uri,
      };
    }

    if (alertMsg && /salah|invalid|incorrect|expired|gagal|error|try again|coba lagi/i.test(alertMsg)) {
      return {
        ok: false,
        status: 'INVALID_PIN',
        message: alertMsg,
      };
    }

    return {
      ok: true,
      status: 'SUCCESS',
      message: 'Login TV berhasil! Perangkat TV sudah terhubung ke akun Netflix.',
      redirectUri: uri,
    };
  }

  // Case B: CLCSScreenUpdateTransition (re-rendered PIN screen with error OR success screen)
  const nodes: any[] = Array.isArray(update?.screen?.componentTree?.nodes)
    ? update.screen.componentTree.nodes
    : [];
  const navMarker = update?.screen?.navigationMarker || update?.screen?.loggingViewName || '';
  const errorMsg = findErrorMessageInNodes(nodes);
  const hasPinField = nodes.some(
    (n) =>
      n?.__typename === 'CLCSInputPinCode' ||
      n?.__typename === 'CLCSPinEntry' ||
      n?.key === 'field-rendezvousCode' ||
      n?.field?.id === 'rendezvousCode' ||
      n?.inputPinCode_field?.id === 'rendezvousCode',
  );

  log(
    `[LoginTvHttp] Transition response: typename=${typename}, navMarker=${navMarker || '-'}, hasPinField=${hasPinField}, errorMsg=${errorMsg || '-'}`,
  );

  if (errorMsg) {
    return {
      ok: false,
      status: 'INVALID_PIN',
      message: errorMsg,
    };
  }

  if (hasPinField) {
    return {
      ok: false,
      status: 'INVALID_PIN',
      message: 'Kode TV ditolak oleh Netflix. Pastikan 8 digit kode di layar TV masih aktif dan benar.',
    };
  }

  // Screen transitioned away from rendezvousCode input with no errors -> Success!
  const snippets = findTextSnippetsInNodes(nodes);
  if (snippets.length > 0) {
    log(`[LoginTvHttp] Success screen text: ${snippets.slice(0, 4).join(' | ')}`);
  }

  return {
    ok: true,
    status: 'SUCCESS',
    message: 'Login TV berhasil! Perangkat TV sudah terhubung ke akun Netflix.',
  };
}
