import * as crypto from 'crypto';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

const DEFAULT_BUILD_ID = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';
const DEFAULT_PREMIUM_PLAN_ID = process.env.NETFLIX_PREMIUM_PLAN_ID || '3108';
const MFA_FLOW_PQ_ID =
  process.env.NETFLIX_PQ_MFA_FLOW || 'babf907e-fb1f-4064-985c-f0b4b3d1040b';

const AUI_PATH_EVALUATOR_URL =
  'https://www.netflix.com/api/aui/pathEvaluator/web/%5E2.0.0?landingURL=%2Fchangeplan&landingOrigin=https%3A%2F%2Fwww.netflix.com&inapp=false&languages=id-ID&netflixClientPlatform=browser&method=call&callPath=%5B%22aui%22%2C%22moneyball%22%2C%22next%22%5D&falcor_server=0.1.0';

export interface NetflixUpgradeHttpResult {
  ok: boolean;
  status:
    | 'SUCCESS'
    | 'ALREADY_PREMIUM'
    | 'MFA_REQUIRED'
    | 'SESSION_EXPIRED'
    | 'RATE_LIMITED'
    | 'NOT_ELIGIBLE'
    | 'ERROR';
  message: string;
  planId?: string;
  planName?: string;
  planPrice?: string;
  videoQuality?: string;
  nextBillingDate?: string;
  previousPlanName?: string;
  isImmediateCharge?: boolean;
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

function setSingleCookie(cookieHeader: string, name: string, value: string): string {
  if (!name || !value) return cookieHeader;
  return mergeCookieHeader(cookieHeader, [`${name}=${value}`]);
}

async function fetchWithRedirectCookies(
  initialUrl: string,
  initialCookieHeader: string,
  headers: Record<string, string>,
  maxHops = 5,
): Promise<{ response: Response; finalUrl: string; cookieHeader: string }> {
  let currentUrl = initialUrl;
  let currentCookies = initialCookieHeader;

  for (let hop = 0; hop < maxHops; hop++) {
    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: {
        ...headers,
        Cookie: currentCookies,
      },
      redirect: 'manual',
    });

    const setCookies = extractSetCookies(res.headers);
    if (setCookies.length > 0) {
      currentCookies = mergeCookieHeader(currentCookies, setCookies);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { response: res, finalUrl: currentUrl, cookieHeader: currentCookies };
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl, cookieHeader: currentCookies };
  }

  throw new Error('Terlalu banyak redirect saat membuka /changeplan Netflix.');
}

function extractEsnPrefix(esn: string): string {
  // e.g. "NFCDCH-AP-NHUNRL..." -> "NFCDCH-AP-"
  const m = esn.match(/^([A-Z0-9]+-[A-Z0-9]+-)/);
  if (m) return m[1];
  return 'NFCDCH-AP-';
}

function buildAuiHeaders(
  cookieHeader: string,
  buildId: string,
  esn: string,
): Record<string, string> {
  return {
    Accept: '*/*',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Content-Type': 'application/x-www-form-urlencoded',
    Origin: 'https://www.netflix.com',
    Referer: 'https://www.netflix.com/changeplan',
    'User-Agent': MOBILE_UA,
    'x-netflix.browsername': 'Chrome Mobile',
    'x-netflix.browserversion': '158',
    'x-netflix.client.request.name': 'ui/xhrUnclassified',
    'x-netflix.clienttype': 'akira',
    'x-netflix.esn': esn,
    'x-netflix.esnprefix': extractEsnPrefix(esn),
    'x-netflix.nq.stack': 'prod',
    'x-netflix.osfullname': 'Android',
    'x-netflix.osname': 'Android',
    'x-netflix.osversion': '0.0.0',
    'x-netflix.request.attempt': '1',
    'x-netflix.request.client.context': JSON.stringify({ appstate: 'foreground' }),
    'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
    'x-netflix.request.routing': JSON.stringify({
      path: '/nq/aui/endpoint/%5E1.0.0-web/pathEvaluator',
      control_tag: 'auinqweb',
    }),
    'x-netflix.uiversion': buildId,
    Cookie: cookieHeader,
  };
}

function extractMoneyballError(result: any): string | null {
  const fields = result?.fields;
  if (!fields || typeof fields !== 'object') return null;

  if (fields.errorCode?.value) {
    return String(fields.errorCode.value);
  }
  if (fields.errorMessage?.value) {
    return String(fields.errorMessage.value);
  }
  const messages = fields.messages?.value || fields.messages;
  if (messages && typeof messages === 'object') {
    for (const val of Object.values(messages)) {
      if (typeof val === 'string' && /gagal|error|tidak dapat|unable|declined|denied/i.test(val)) {
        return val;
      }
    }
  }
  return null;
}

/**
 * Detect current plan & target Premium planId directly from GET /changeplan HTML.
 */
function parseChangePlanHtmlInfo(html: string, targetPlanId: string): {
  currentPlanId: string | null;
  resolvedTargetPlanId: string;
  alreadyPremium: boolean;
} {
  const decoded = html.replace(/\\x22/g, '"').replace(/\\x2F/g, '/');

  // 1. Check planTags: {"4120":"current_plan"} or {"3108":"current_plan"}
  let currentPlanId: string | null = null;
  const planTagsMatch = decoded.match(
    /"planTags":\{"fieldType":"Custom","value":\{([^}]+)\}\}/,
  );
  if (planTagsMatch) {
    const tagMatch = planTagsMatch[1].match(/"(\d+)":"current_plan"/);
    if (tagMatch) {
      currentPlanId = tagMatch[1];
    }
  }

  // 2. Try finding UltraHD / Premium planId from products list if targetPlanId isn't explicitly present
  let resolvedTargetPlanId = targetPlanId;
  const premiumMatch = decoded.match(
    /"planName":\{"fieldType":"String","value":"Premium"\}[\s\S]{0,600}?"productId":\{"fieldType":"Numeric","value":(\d+)\}/,
  );
  if (premiumMatch && !decoded.includes(`"value":${targetPlanId}`)) {
    resolvedTargetPlanId = premiumMatch[1];
  }

  // 3. Check if Premium plan itself is marked currentPlan: true
  let alreadyPremium = currentPlanId === resolvedTargetPlanId;
  if (!alreadyPremium) {
    const targetBlockRe = new RegExp(
      `"productId":\\{"fieldType":"Numeric","value":${resolvedTargetPlanId}\\}[\\s\\S]{0,900}?"currentPlan":\\{"fieldType":"Boolean","value":(true|false)\\}`,
    );
    const tbMatch = decoded.match(targetBlockRe);
    if (tbMatch && tbMatch[1] === 'true') {
      alreadyPremium = true;
    }
  }

  return { currentPlanId, resolvedTargetPlanId, alreadyPremium };
}

/**
 * Upgrade a Netflix account plan to Premium (3108) directly via HTTP (3 requests):
 *   1) GET  https://www.netflix.com/changeplan -> extract authURL, esn, BUILD_IDENTIFIER & verify not already Premium
 *   2) POST /api/aui/pathEvaluator (action=continueAction, productChoice=3108) -> get changeSubscriptionQuoteId
 *   3) POST /api/aui/pathEvaluator (action=changePlanAction, quoteId, isImmediateCharge, productChoice="3108") -> confirm
 */
export async function upgradeNetflixToPremiumHttp(
  cookieHeader: string,
  targetPlanId = DEFAULT_PREMIUM_PLAN_ID,
  log: (msg: string) => void = () => {},
): Promise<NetflixUpgradeHttpResult> {
  // Step 1: GET https://www.netflix.com/changeplan (manual redirects so all Set-Cookie headers are preserved)
  log('[UpgradeHttp] Step 1: GET https://www.netflix.com/changeplan');
  let pageRes: Response;
  let finalUrl = 'https://www.netflix.com/changeplan';
  let activeCookieHeader = cookieHeader;
  try {
    const fetched = await fetchWithRedirectCookies(
      'https://www.netflix.com/changeplan',
      cookieHeader,
      {
        'User-Agent': MOBILE_UA,
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Upgrade-Insecure-Requests': '1',
      },
    );
    pageRes = fetched.response;
    finalUrl = fetched.finalUrl;
    activeCookieHeader = fetched.cookieHeader;
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal menghubungi Netflix (/changeplan): ${err?.message || err}`,
    };
  }

  if (pageRes.status === 403 || pageRes.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi akses sementara (HTTP ${pageRes.status}). Coba lagi beberapa saat.`,
    };
  }

  const html = await pageRes.text();

  if (/\/login\b|\/id\/login\b|\/signin\b/i.test(finalUrl)) {
    log(`[UpgradeHttp] Redirected to login: ${finalUrl}`);
    return {
      ok: false,
      status: 'SESSION_EXPIRED',
      message:
        'Cookie sesi Netflix sudah kedaluwarsa (redirect ke login). Silakan Import Cookies baru.',
    };
  }

  const authUrlMatch = html.match(/"authURL":"([^"]+)"/);
  const esnMatch = html.match(/"esn":"([^"]+)"/);
  const buildIdMatch = html.match(/"BUILD_IDENTIFIER":"([^"]+)"/);
  const modeMatch = html.match(/"mode":"([^"]+)"/);
  const pageFlwssnMatch = html.match(/"flwssn":"([^"]+)"/);

  if (!authUrlMatch) {
    const looksLikeLogin =
      /"mode":"login"/i.test(html) || /data-uia="login-page-title"/i.test(html);
    if (looksLikeLogin) {
      return {
        ok: false,
        status: 'SESSION_EXPIRED',
        message: 'Cookie sesi Netflix sudah tidak aktif. Silakan Import Cookies baru.',
      };
    }
    log(`[UpgradeHttp] Missing authURL on /changeplan (status=${pageRes.status}, url=${finalUrl})`);
    return {
      ok: false,
      status: 'ERROR',
      message: 'Gagal membaca token authURL dari halaman /changeplan Netflix.',
    };
  }

  const authURL = decodeNetflixEscapes(authUrlMatch[1]);
  const esn = esnMatch ? decodeNetflixEscapes(esnMatch[1]) : 'NFCDCH-AP-000000000000000000000000000000';
  const buildId = buildIdMatch ? decodeNetflixEscapes(buildIdMatch[1]) : DEFAULT_BUILD_ID;
  const pageMode = modeMatch ? decodeNetflixEscapes(modeMatch[1]) : '';
  const pageFlwssn = pageFlwssnMatch ? decodeNetflixEscapes(pageFlwssnMatch[1]) : '';

  if (pageFlwssn) {
    activeCookieHeader = setSingleCookie(activeCookieHeader, 'flwssn', pageFlwssn);
  }

  if (/\/account\/membership/i.test(finalUrl) || (pageMode && pageMode !== 'changeSubscription' && !html.includes('changeSubscription'))) {
    log(`[UpgradeHttp] Not on changeSubscription page (url=${finalUrl}, mode=${pageMode})`);
    return {
      ok: false,
      status: 'NOT_ELIGIBLE',
      message:
        'Akun tidak berada di halaman ubah paket (kemungkinan keanggotaan tidak aktif / sedang dibatalkan / tidak bisa ubah paket).',
    };
  }

  const { currentPlanId, resolvedTargetPlanId, alreadyPremium } = parseChangePlanHtmlInfo(
    html,
    targetPlanId,
  );
  log(
    `[UpgradeHttp] Parsed /changeplan: currentPlanId=${currentPlanId || 'unknown'}, targetPlanId=${resolvedTargetPlanId}, alreadyPremium=${alreadyPremium}`,
  );

  if (alreadyPremium) {
    return {
      ok: true,
      status: 'ALREADY_PREMIUM',
      message: 'Akun Netflix ini sudah menggunakan paket Premium (UHD).',
      planId: resolvedTargetPlanId,
      planName: 'Premium',
      videoQuality: 'UHD',
    };
  }

  // Step 1.5: POST /graphql GrowthGetNextNodeForMfaFlow (exact pre-check browser runs before continueAction)
  log(`[UpgradeHttp] Step 1.5: POST /graphql GrowthGetNextNodeForMfaFlow (product_choice=${resolvedTargetPlanId})`);
  try {
    const mfaRes = await fetch('https://www.netflix.com/graphql', {
      method: 'POST',
      headers: {
        Accept: '*/*',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        'Content-Type': 'application/json',
        Origin: 'https://www.netflix.com',
        Referer: 'https://www.netflix.com/changeplan',
        'User-Agent': MOBILE_UA,
        'x-netflix.context.app-version': buildId,
        'x-netflix.context.form-factor': 'phone',
        'x-netflix.context.from-app': 'false',
        'x-netflix.context.hawkins-version': HAWKINS_VERSION,
        'x-netflix.context.is-android-stub-app': 'false',
        'x-netflix.context.is-android-webview': 'false',
        'x-netflix.context.is-consumption-only': 'false',
        'x-netflix.context.is-inapp-browser': 'false',
        'x-netflix.context.is-ios-webview': 'false',
        'x-netflix.context.locales': 'id-id',
        'x-netflix.context.operation-name': 'GrowthGetNextNodeForMfaFlow',
        'x-netflix.context.ui-flavor': 'akira',
        'x-netflix.request.attempt': '1',
        'x-netflix.request.client.context': JSON.stringify({ appstate: 'foreground' }),
        'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
        'x-netflix.request.originating.url': 'https://www.netflix.com/changeplan',
        'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
        Cookie: activeCookieHeader,
      },
      body: JSON.stringify({
        operationName: 'GrowthGetNextNodeForMfaFlow',
        variables: {
          currentNode: 'CHANGE_PLAN_ACCOUNT',
          growthActionName: 'CHANGE_PLAN',
          sessionId: '',
          extraContextMap: [
            {
              key: 'product_choice',
              value: String(resolvedTargetPlanId),
            },
          ],
        },
        extensions: {
          persistedQuery: {
            id: MFA_FLOW_PQ_ID,
            version: 102,
          },
        },
      }),
    });

    const mfaSetCookies = extractSetCookies(mfaRes.headers);
    if (mfaSetCookies.length > 0) {
      activeCookieHeader = mergeCookieHeader(activeCookieHeader, mfaSetCookies);
    }

    const mfaText = await mfaRes.text();
    let mfaJson: any = null;
    try {
      mfaJson = JSON.parse(mfaText);
    } catch {}
    const nextNode: string | undefined =
      mfaJson?.data?.growthGetNextNodeForMfaFlow?.userJourneyNodeName;
    log(`[UpgradeHttp] Step 1.5 MFA check: HTTP ${mfaRes.status}, nextNode=${nextNode || 'unknown'}`);

    if (nextNode && nextNode !== 'CHANGE_PLAN_ACCOUNT') {
      return {
        ok: false,
        status: 'MFA_REQUIRED',
        message: `Netflix meminta verifikasi MFA/OTP email (${nextNode}) sebelum upgrade paket.`,
      };
    }
  } catch (mfaErr: any) {
    log(`[UpgradeHttp] Step 1.5 MFA check non-fatal error: ${mfaErr?.message || mfaErr}`);
  }

  // Step 2: POST continueAction -> get changeSubscriptionQuoteId
  log(`[UpgradeHttp] Step 2: POST continueAction (productChoice=${resolvedTargetPlanId})`);
  const step2Body = new URLSearchParams({
    authURL,
    tracingId: buildId,
    tracingGroupId: 'www.netflix.com',
    param: JSON.stringify({
      flow: 'websiteMember',
      mode: 'changeSubscription',
      action: 'continueAction',
      fields: {
        productChoice: {
          value: Number(resolvedTargetPlanId),
        },
      },
    }),
  });

  let step2Res: Response;
  try {
    step2Res = await fetch(AUI_PATH_EVALUATOR_URL, {
      method: 'POST',
      headers: buildAuiHeaders(activeCookieHeader, buildId, esn),
      body: step2Body.toString(),
    });
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal memilih paket Premium (Step 2): ${err?.message || err}`,
    };
  }

  if (step2Res.status === 403 || step2Res.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi permintaan (HTTP ${step2Res.status}). Coba lagi beberapa saat.`,
    };
  }

  const step2SetCookies = extractSetCookies(step2Res.headers);
  if (step2SetCookies.length > 0) {
    activeCookieHeader = mergeCookieHeader(activeCookieHeader, step2SetCookies);
  }

  const step2Raw = await step2Res.text();
  let step2Json: any = null;
  try {
    step2Json = JSON.parse(step2Raw);
  } catch {
    log(`[UpgradeHttp] Step 2 non-JSON response (HTTP ${step2Res.status}): ${step2Raw.slice(0, 300)}`);
    return {
      ok: false,
      status: 'ERROR',
      message: `Respon Netflix pada tahap pilih paket tidak valid (HTTP ${step2Res.status}).`,
    };
  }

  const step2Result = step2Json?.jsonGraph?.aui?.moneyball?.next?.value?.result;
  if (!step2Result) {
    log(`[UpgradeHttp] Step 2 empty moneyball result: ${step2Raw.slice(0, 400)}`);
    return {
      ok: false,
      status: 'ERROR',
      message: 'Netflix tidak mengembalikan konfirmasi perubahan paket.',
    };
  }

  if (step2Result.mode === 'login' || step2Result.mode === 'loginIdentify') {
    return {
      ok: false,
      status: 'SESSION_EXPIRED',
      message: 'Sesi Netflix kedaluwarsa saat memilih paket Premium.',
    };
  }

  const quoteId: string | undefined = step2Result?.fields?.changeSubscriptionQuoteId?.value;
  const isImmediateCharge = Boolean(step2Result?.fields?.isImmediateCharge?.value);
  const previousPlanName: string | undefined =
    step2Result?.fields?.currentSubscriptionPackage?.fields?.subscriptionPlan?.fields?.planName?.value;
  const targetPlanName: string | undefined =
    step2Result?.fields?.targetSubscriptionPackage?.fields?.subscriptionPlan?.fields?.planName?.value;
  const targetPlanPrice: string | undefined =
    step2Result?.fields?.targetSubscriptionPackage?.fields?.subscriptionPlan?.fields?.formattedPlanPrice?.value;

  if (!quoteId) {
    const errMsg = extractMoneyballError(step2Result);
    log(
      `[UpgradeHttp] Missing quoteId in Step 2 (mode=${step2Result.mode}, err=${errMsg || '-'}): ${step2Raw.slice(0, 400)}`,
    );
    return {
      ok: false,
      status: 'NOT_ELIGIBLE',
      message:
        errMsg ||
        `Netflix tidak memberikan quote konfirmasi upgrade (mode: ${step2Result.mode || 'unknown'}).`,
    };
  }

  if (step2Result.flwssn) {
    activeCookieHeader = setSingleCookie(
      activeCookieHeader,
      'flwssn',
      String(step2Result.flwssn),
    );
  }

  log(
    `[UpgradeHttp] Step 2 OK: mode=${step2Result.mode}, flwssn=${step2Result.flwssn || '-'}, quoteId=${quoteId}, ${previousPlanName || '?'} -> ${targetPlanName || 'Premium'} (${targetPlanPrice || '-'}), isImmediateCharge=${isImmediateCharge}`,
  );

  // Jeda singkat sebelum konfirmasi agar tidak terdeteksi terlalu cepat oleh anti-fraud Netflix
  await new Promise((resolve) => setTimeout(resolve, 700));

  // Step 3: POST changePlanAction -> finalize upgrade
  log('[UpgradeHttp] Step 3: POST changePlanAction (konfirmasi upgrade Premium)');
  const step3Body = new URLSearchParams({
    authURL,
    tracingId: buildId,
    tracingGroupId: 'www.netflix.com',
    param: JSON.stringify({
      flow: 'websiteMember',
      mode: 'changeSubscription',
      action: 'changePlanAction',
      fields: {
        changeSubscriptionQuoteId: {
          value: quoteId,
        },
        isImmediateCharge: {
          value: isImmediateCharge,
        },
        productChoice: {
          value: String(resolvedTargetPlanId),
        },
      },
    }),
  });

  let step3Res: Response;
  try {
    step3Res = await fetch(AUI_PATH_EVALUATOR_URL, {
      method: 'POST',
      headers: buildAuiHeaders(activeCookieHeader, buildId, esn),
      body: step3Body.toString(),
    });
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal konfirmasi upgrade Premium (Step 3): ${err?.message || err}`,
    };
  }

  if (step3Res.status === 403 || step3Res.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi permintaan konfirmasi (HTTP ${step3Res.status}).`,
    };
  }

  const step3Raw = await step3Res.text();
  let step3Json: any = null;
  try {
    step3Json = JSON.parse(step3Raw);
  } catch {
    log(`[UpgradeHttp] Step 3 non-JSON response (HTTP ${step3Res.status}): ${step3Raw.slice(0, 300)}`);
    return {
      ok: false,
      status: 'ERROR',
      message: `Respon konfirmasi upgrade Netflix tidak valid (HTTP ${step3Res.status}).`,
    };
  }

  const step3Result = step3Json?.jsonGraph?.aui?.moneyball?.next?.value?.result;
  if (!step3Result) {
    log(`[UpgradeHttp] Step 3 empty moneyball result: ${step3Raw.slice(0, 400)}`);
    return {
      ok: false,
      status: 'ERROR',
      message: 'Netflix tidak mengembalikan hasil konfirmasi upgrade paket.',
    };
  }

  const finalMode: string = step3Result.mode || '';
  const confirmFlag: string | undefined = step3Result?.fields?.paramsMap?.value?.confirm;
  const currentPlanFields = step3Result?.fields?.currentPlan?.fields;
  const actualPlanName: string | null = currentPlanFields?.localizedPlanName?.value || null;
  const actualPlanId: string | null = currentPlanFields?.planId?.value
    ? String(currentPlanFields.planId.value)
    : null;
  const finalPlanPrice: string | undefined =
    currentPlanFields?.planPrice?.value || targetPlanPrice;
  const finalVideoQuality: string | undefined = currentPlanFields?.videoQuality?.value;
  const nextBillingDate: string | undefined = step3Result?.fields?.nextBillingDate?.value;

  const isSuccess =
    finalMode === 'yourAccount' ||
    confirmFlag === 'changeplan' ||
    actualPlanId === String(resolvedTargetPlanId) ||
    Boolean(actualPlanName && /premium/i.test(actualPlanName));

  const finalPlanName = actualPlanName || targetPlanName || 'Premium';
  const finalPlanId = actualPlanId || String(resolvedTargetPlanId);

  log(
    `[UpgradeHttp] Step 3 result: mode=${finalMode}, confirm=${confirmFlag || '-'}, actualPlan=${actualPlanName || '-'} (${actualPlanId || '-'}), nextBilling=${nextBillingDate || '-'}, success=${isSuccess}`,
  );

  if (!isSuccess) {
    const errMsg = extractMoneyballError(step3Result);
    log(
      `[UpgradeHttp] Step 3 NOT confirmed (mode=${finalMode}, flwssn=${step3Result.flwssn || '-'}, err=${errMsg || '-'}, fields=${Object.keys(step3Result.fields || {}).join(',')}): ${step3Raw.slice(0, 600)}`,
    );
    const isFraudOrMfa = Boolean(
      errMsg && /fraud|mfa|challenge|verify|otp|blocked|risk|security/i.test(errMsg),
    );
    return {
      ok: false,
      status: isFraudOrMfa ? 'MFA_REQUIRED' : 'ERROR',
      message: isFraudOrMfa
        ? `Netflix memblokir / meminta verifikasi keamanan (${errMsg}) saat upgrade via HTTP.`
        : errMsg ||
          `Upgrade ke Premium ditolak/belum terkonfirmasi oleh Netflix (mode: ${finalMode || 'unknown'}).`,
    };
  }

  return {
    ok: true,
    status: 'SUCCESS',
    message: `Upgrade ke ${finalPlanName}${finalPlanPrice ? ` (${finalPlanPrice})` : ''} berhasil via HTTP!${nextBillingDate ? ` Tagihan berikutnya: ${nextBillingDate}.` : ''}`,
    planId: finalPlanId,
    planName: finalPlanName,
    planPrice: finalPlanPrice,
    videoQuality: finalVideoQuality,
    nextBillingDate,
    previousPlanName,
    isImmediateCharge,
  };
}
