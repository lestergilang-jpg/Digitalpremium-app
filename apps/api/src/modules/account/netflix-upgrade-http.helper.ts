import * as crypto from 'crypto';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

const DEFAULT_BUILD_ID = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';
const DEFAULT_MOBILE_PLAN_ID = process.env.NETFLIX_MOBILE_PLAN_ID || '4120';
const DEFAULT_PREMIUM_PLAN_ID = process.env.NETFLIX_PREMIUM_PLAN_ID || '3108';
const DEFAULT_PRICE_TIER = process.env.NETFLIX_PREMIUM_PRICE_TIER || 'ID_TIER2008';

const UPGRADE_PQ = {
  changePlanTemplate:
    process.env.NETFLIX_PQ_CHANGE_PLAN_TEMPLATE || '66176ed8-e3e3-4f29-a043-f98486f3af00',
  mfaNextNode:
    process.env.NETFLIX_PQ_MFA_FLOW || 'babf907e-fb1f-4064-985c-f0b4b3d1040b',
  clcsHookV2:
    process.env.NETFLIX_PQ_CLCS_HOOK_V2 || 'd3029e4f-3688-478b-b6b9-dde1e7d56980',
  clcsScreenUpdate:
    process.env.NETFLIX_PQ_SCREEN_UPDATE || '2acce0b3-6b27-4c5c-b3e1-79d35192cc6a',
  changePlanConfirm:
    process.env.NETFLIX_PQ_CHANGE_PLAN_CONFIRM || '2bbb6a71-fbfe-4fe4-8fd4-321a4c106064',
  changePlanUpdateMemberPlan:
    process.env.NETFLIX_PQ_CHANGE_PLAN_UPDATE || '4c974f2c-fab5-4a74-8adf-836ccba0ae1a',
};

export type NetflixPlanDirection = 'upgrade' | 'downgrade';

export interface NetflixUpgradeHttpOptions {
  targetPlanId?: string;
  direction?: NetflixPlanDirection;
  waitForOtp?: (requestedAt: Date) => Promise<string | null>;
  log?: (msg: string) => void;
}

export interface NetflixUpgradeHttpResult {
  ok: boolean;
  status:
    | 'SUCCESS'
    | 'ALREADY_PREMIUM'
    | 'ALREADY_MOBILE'
    | 'MFA_REQUIRED'
    | 'SESSION_EXPIRED'
    | 'RATE_LIMITED'
    | 'NOT_ELIGIBLE'
    | 'ERROR';
  message: string;
  usedOtpMfa?: boolean;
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

async function postNetflixGql(
  cookieHeader: string,
  buildId: string,
  operationName: string,
  pqId: string,
  variables: Record<string, any>,
  clientContext: Record<string, any> = { appstate: 'foreground' },
  includeClcsBucket = false,
): Promise<{
  status: number;
  ok: boolean;
  json: any;
  raw: string;
  cookieHeader: string;
}> {
  const headers: Record<string, string> = {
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
    'x-netflix.context.operation-name': operationName,
    'x-netflix.context.ui-flavor': 'akira',
    'x-netflix.request.attempt': '1',
    'x-netflix.request.client.context': JSON.stringify(clientContext),
    'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
    'x-netflix.request.originating.url': 'https://www.netflix.com/changeplan',
    'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
    Cookie: cookieHeader,
  };
  if (includeClcsBucket) {
    headers['x-netflix.request.clcs.bucket'] = 'high';
  }

  const res = await fetch('https://www.netflix.com/graphql', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      operationName,
      variables,
      extensions: {
        persistedQuery: {
          id: pqId,
          version: 102,
        },
      },
    }),
  });

  const setCookies = extractSetCookies(res.headers);
  const nextCookies =
    setCookies.length > 0 ? mergeCookieHeader(cookieHeader, setCookies) : cookieHeader;

  const raw = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(raw);
  } catch {
    json = null;
  }

  return {
    status: res.status,
    ok: res.ok,
    json,
    raw,
    cookieHeader: nextCookies,
  };
}

function findRequestScreenUpdateInEffectTree(effectTree: any): string | null {
  if (!effectTree || typeof effectTree !== 'object') return null;
  if (typeof effectTree.requestScreenUpdate_serverScreenUpdate === 'string') {
    return effectTree.requestScreenUpdate_serverScreenUpdate;
  }
  if (Array.isArray(effectTree.nodes)) {
    for (const node of effectTree.nodes) {
      if (
        node?.__typename === 'CLCSRequestScreenUpdate' &&
        typeof node.requestScreenUpdate_serverScreenUpdate === 'string'
      ) {
        return node.requestScreenUpdate_serverScreenUpdate;
      }
    }
  }
  return null;
}

function findClcsErrorMessage(nodes: any[]): string | null {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.inputPinCode_initialErrorMessage?.value) {
      return String(node.inputPinCode_initialErrorMessage.value);
    }
    if (node.pinEntry_initialErrorMessage?.value) {
      return String(node.pinEntry_initialErrorMessage.value);
    }
    if (node.initialErrorMessage?.value) {
      return String(node.initialErrorMessage.value);
    }
    if (node.errorMessage?.value) {
      return String(node.errorMessage.value);
    }
  }
  return null;
}

function extractGqlErrorText(json: any): string | null {
  if (!Array.isArray(json?.errors) || json.errors.length === 0) return null;
  return (
    json.errors
      .map((e: any) => e?.message || e?.extensions?.errorType)
      .filter(Boolean)
      .join('; ') || 'GraphQL error'
  );
}

/**
 * Change a Netflix account plan (e.g. Premium 3108 or Mobile 4120) via pure GraphQL HTTP flow:
 *   1) GET  /changeplan -> warm cookies, detect /login redirect, grab BUILD_IDENTIFIER
 *   2) POST ChangePlanTemplate -> get ownerGuid, currentPlanId, eligibility, target priceTier
 *   3) POST GrowthGetNextNodeForMfaFlow -> check if MFA OTP is needed
 *   4) If MFA_SELECT_FACTOR:
 *        4a) POST CLCSHookV2 (initiateMfaFlow) -> extract Email OTP button token
 *        4b) POST CLCSScreenUpdate (mfaSelectFactor) -> trigger Email OTP & extract Submit button token
 *        4c) Wait for 6-digit OTP email from GAS via `waitForOtp(otpRequestedAt)`
 *        4d) POST CLCSScreenUpdate (CollectOtpInput, challengeOtp) -> verify OTP -> CLCSDismiss
 *   5) POST ChangePlanConfirm (targetPlanId) -> get quoteId, isImmediateCharge, plan metadata
 *   6) POST ChangePlanUpdateMemberPlan -> finalize -> PLAN_CHANGE_SUCCESS
 */
export async function changeNetflixPlanHttp(
  cookieHeader: string,
  options: NetflixUpgradeHttpOptions = {},
): Promise<NetflixUpgradeHttpResult> {
  const direction: NetflixPlanDirection =
    options.direction ||
    (options.targetPlanId === DEFAULT_MOBILE_PLAN_ID ? 'downgrade' : 'upgrade');
  const isDowngrade = direction === 'downgrade';
  const targetPlanId =
    options.targetPlanId ||
    (isDowngrade ? DEFAULT_MOBILE_PLAN_ID : DEFAULT_PREMIUM_PLAN_ID);
  const actionLabel = isDowngrade ? 'Downgrade' : 'Upgrade';
  const defaultTargetName = isDowngrade ? 'Ponsel' : 'Premium';
  const tag = isDowngrade ? '[DowngradeHttp]' : '[UpgradeHttp]';
  const log = options.log || (() => {});

  // Step 1: GET https://www.netflix.com/changeplan
  log(`${tag} Step 1: GET https://www.netflix.com/changeplan`);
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
  if (/\/login\b|\/id\/login\b|\/signin\b/i.test(finalUrl) || /"mode":"login"/i.test(html)) {
    log(`[UpgradeHttp] Redirected to login: ${finalUrl}`);
    return {
      ok: false,
      status: 'SESSION_EXPIRED',
      message:
        'Cookie sesi Netflix sudah kedaluwarsa (redirect ke login). Silakan Import Cookies baru.',
    };
  }

  const buildIdMatch = html.match(/"BUILD_IDENTIFIER":"([^"]+)"/);
  const buildId = buildIdMatch ? decodeNetflixEscapes(buildIdMatch[1]) : DEFAULT_BUILD_ID;

  // Step 2: POST ChangePlanTemplate
  log('[UpgradeHttp] Step 2: POST /graphql ChangePlanTemplate');
  let tplRes: Awaited<ReturnType<typeof postNetflixGql>>;
  try {
    tplRes = await postNetflixGql(
      activeCookieHeader,
      buildId,
      'ChangePlanTemplate',
      UPGRADE_PQ.changePlanTemplate,
      {},
    );
    activeCookieHeader = tplRes.cookieHeader;
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal memuat ChangePlanTemplate: ${err?.message || err}`,
    };
  }

  if (tplRes.status === 403 || tplRes.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi permintaan (HTTP ${tplRes.status}).`,
    };
  }

  const tplErr = extractGqlErrorText(tplRes.json);
  if (tplErr) {
    if (/unauth|login|session|member/i.test(tplErr)) {
      return {
        ok: false,
        status: 'SESSION_EXPIRED',
        message: `Sesi Netflix tidak valid (${tplErr}).`,
      };
    }
    return {
      ok: false,
      status: 'ERROR',
      message: `ChangePlanTemplate error: ${tplErr}`,
    };
  }

  const growthAccount = tplRes.json?.data?.growthAccount;
  const ownerGuid: string = growthAccount?.ownerGuid || '';
  const currentPlanId: string = String(growthAccount?.currentPlan?.plan?.planId || '');
  const eligibility: string =
    growthAccount?.subscriptionAttributes?.changePlanAttributes?.eligibility || '';
  const memberPlans: any[] = Array.isArray(tplRes.json?.data?.memberPlans?.plans)
    ? tplRes.json.data.memberPlans.plans
    : [];

  // Resolve target planId + priceTier dynamically from memberPlans
  let resolvedTargetPlanId = String(targetPlanId);
  let resolvedPriceTier = DEFAULT_PRICE_TIER;
  const matchedPlanEntry =
    memberPlans.find((p) => String(p?.plan?.planId) === resolvedTargetPlanId) ||
    memberPlans.find((p) => {
      const planName = String(p?.plan?.name || p?.plan?.displayName || '');
      const quality = String(p?.plan?.attributes?.videoQuality || '').toUpperCase();
      return isDowngrade
        ? /mobile|ponsel/i.test(planName) || quality === 'SD'
        : /premium/i.test(planName) || quality === 'UHD';
    });
  if (matchedPlanEntry?.plan) {
    resolvedTargetPlanId = String(matchedPlanEntry.plan.planId || resolvedTargetPlanId);
    if (matchedPlanEntry.plan.price?.priceTier) {
      resolvedPriceTier = String(matchedPlanEntry.plan.price.priceTier);
    }
  } else if (memberPlans[0]?.plan?.price?.priceTier) {
    resolvedPriceTier = String(memberPlans[0].plan.price.priceTier);
  }

  log(
    `${tag} Template OK: currentPlanId=${currentPlanId || '?'}, targetPlanId=${resolvedTargetPlanId}, priceTier=${resolvedPriceTier}, eligibility=${eligibility || '?'}, ownerGuid=${ownerGuid ? ownerGuid.slice(0, 8) + '...' : 'missing'}`,
  );

  if (currentPlanId && currentPlanId === resolvedTargetPlanId) {
    return {
      ok: true,
      status: isDowngrade ? 'ALREADY_MOBILE' : 'ALREADY_PREMIUM',
      message: isDowngrade
        ? 'Akun Netflix ini sudah menggunakan paket Ponsel (Mobile).'
        : 'Akun Netflix ini sudah menggunakan paket Premium (UHD).',
      planId: resolvedTargetPlanId,
      planName: defaultTargetName,
      videoQuality: isDowngrade ? 'SD' : 'UHD',
    };
  }

  if (eligibility && eligibility !== 'ELIGIBLE') {
    return {
      ok: false,
      status: 'NOT_ELIGIBLE',
      message: `Akun tidak memenuhi syarat ubah paket saat ini (eligibility: ${eligibility}).`,
    };
  }

  // Step 3: POST GrowthGetNextNodeForMfaFlow
  log(`[UpgradeHttp] Step 3: POST /graphql GrowthGetNextNodeForMfaFlow (product_choice=${resolvedTargetPlanId})`);
  let mfaNodeName = 'CHANGE_PLAN_ACCOUNT';
  try {
    const mfaRes = await postNetflixGql(
      activeCookieHeader,
      buildId,
      'GrowthGetNextNodeForMfaFlow',
      UPGRADE_PQ.mfaNextNode,
      {
        currentNode: 'CHANGE_PLAN_ACCOUNT',
        growthActionName: 'CHANGE_PLAN',
        sessionId: '',
        extraContextMap: [
          {
            key: 'product_choice',
            value: resolvedTargetPlanId,
          },
        ],
      },
    );
    activeCookieHeader = mfaRes.cookieHeader;
    mfaNodeName =
      mfaRes.json?.data?.growthGetNextNodeForMfaFlow?.userJourneyNodeName ||
      'CHANGE_PLAN_ACCOUNT';
    log(`[UpgradeHttp] Step 3 MFA node: ${mfaNodeName}`);
  } catch (err: any) {
    log(`[UpgradeHttp] Step 3 MFA check error (continuing): ${err?.message || err}`);
  }

  let usedOtpMfa = false;

  // Step 4 (Conditional): Full HTTP MFA Email OTP Flow if Netflix requires MFA
  if (mfaNodeName !== 'CHANGE_PLAN_ACCOUNT') {
    usedOtpMfa = true;
    if (!ownerGuid) {
      return {
        ok: false,
        status: 'MFA_REQUIRED',
        message: 'MFA OTP diperlukan tetapi ownerGuid akun tidak ditemukan dari ChangePlanTemplate.',
      };
    }

    // Step 4a: POST CLCSHookV2 (initiateMfaFlow)
    log(`[UpgradeHttp] Step 4a: POST /graphql CLCSHookV2 (initiateMfaFlow, node=${mfaNodeName})`);
    let hookRes: Awaited<ReturnType<typeof postNetflixGql>>;
    try {
      hookRes = await postNetflixGql(
        activeCookieHeader,
        buildId,
        'CLCSHookV2',
        UPGRADE_PQ.clcsHookV2,
        {
          flowName: 'initiateMfaFlow',
          parameters: [
            { name: 'inputUserJourneyNode', value: { stringValue: 'CHANGE_PLAN_ACCOUNT' } },
            { name: 'growthAction', value: { stringValue: 'CHANGE_PLAN' } },
            { name: 'guid', value: { stringValue: ownerGuid } },
            { name: 'presentation', value: { stringValue: 'EMBEDDED' } },
          ],
        },
        { appstate: 'foreground' },
        true,
      );
      activeCookieHeader = hookRes.cookieHeader;
    } catch (err: any) {
      return {
        ok: false,
        status: 'MFA_REQUIRED',
        message: `Gagal memulai alur MFA OTP (CLCSHookV2): ${err?.message || err}`,
      };
    }

    const hookScreen =
      hookRes.json?.data?.clcsHookV2?.result?.screen ||
      hookRes.json?.data?.clcsHookV2?.screen;
    const hookNodes: any[] = Array.isArray(hookScreen?.componentTree?.nodes)
      ? hookScreen.componentTree.nodes
      : [];
    const mfaSelectServerState: string | undefined = hookScreen?.serverState;

    // Check whether CLCSHookV2 landed on factor selection (OTP_EMAIL) or already on OTP input screen
    let otpEntryServerState: string | undefined;
    let submitOtpServerScreenUpdate: string | null = null;
    let otpRequestedAt = new Date();

    const submitAlreadyPresent = hookNodes.find(
      (n) => n?.testId === 'collect-input-submit-cta',
    );
    if (submitAlreadyPresent && mfaSelectServerState) {
      otpEntryServerState = mfaSelectServerState;
      submitOtpServerScreenUpdate = findRequestScreenUpdateInEffectTree(
        submitAlreadyPresent.buttonLike_onPress || submitAlreadyPresent.onPress,
      );
      log('[UpgradeHttp] Step 4a landed directly on OTP input screen.');
    } else {
      const emailFactorNode =
        hookNodes.find((n) => n?.testId === 'account-mfa-button-OTP_EMAIL') ||
        hookNodes.find((n) =>
          /email/i.test(String(n?.actionListItem_label?.value || '')) &&
          Boolean(n?.actionListItem_onPress),
        );

      const sendEmailServerScreenUpdate = findRequestScreenUpdateInEffectTree(
        emailFactorNode?.actionListItem_onPress || emailFactorNode?.onPress,
      );

      if (!mfaSelectServerState || !sendEmailServerScreenUpdate) {
        const availableTestIds = hookNodes
          .map((n) => n?.testId)
          .filter(Boolean)
          .join(', ');
        log(
          `[UpgradeHttp] Step 4a missing OTP_EMAIL button (testIds=[${availableTestIds}]): ${hookRes.raw.slice(0, 500)}`,
        );
        return {
          ok: false,
          status: 'MFA_REQUIRED',
          message:
            'Opsi verifikasi OTP Email tidak ditemukan pada layar MFA Netflix.',
        };
      }

      // Step 4b: POST CLCSScreenUpdate -> Trigger Email OTP!
      otpRequestedAt = new Date();
      log('[UpgradeHttp] Step 4b: POST /graphql CLCSScreenUpdate (mfaSelectFactor -> kirim OTP email)');
      let sendOtpRes: Awaited<ReturnType<typeof postNetflixGql>>;
      try {
        sendOtpRes = await postNetflixGql(
          activeCookieHeader,
          buildId,
          'CLCSScreenUpdate',
          UPGRADE_PQ.clcsScreenUpdate,
          {
            format: 'HTML',
            imageFormat: 'PNG',
            locale: 'id-ID',
            serverState: mfaSelectServerState,
            inputFields: [],
            serverScreenUpdate: sendEmailServerScreenUpdate,
          },
          {
            appView: 'mfaSelectFactor',
            action: 'Submitted',
            appstate: 'foreground',
          },
          true,
        );
        activeCookieHeader = sendOtpRes.cookieHeader;
      } catch (err: any) {
        return {
          ok: false,
          status: 'MFA_REQUIRED',
          message: `Gagal memicu pengiriman OTP email Netflix: ${err?.message || err}`,
        };
      }

      const otpScreen =
        sendOtpRes.json?.data?.result?.screen ||
        sendOtpRes.json?.data?.clcsScreenUpdate?.screen;
      const otpNodes: any[] = Array.isArray(otpScreen?.componentTree?.nodes)
        ? otpScreen.componentTree.nodes
        : [];
      otpEntryServerState = otpScreen?.serverState;

      const submitBtnNode =
        otpNodes.find((n) => n?.testId === 'collect-input-submit-cta') ||
        otpNodes.find(
          (n) =>
            n?.__typename === 'CLCSButton' &&
            n?.buttonLike_semanticType === 'SUBMIT',
        );
      submitOtpServerScreenUpdate = findRequestScreenUpdateInEffectTree(
        submitBtnNode?.buttonLike_onPress || submitBtnNode?.onPress,
      );

      if (!otpEntryServerState || !submitOtpServerScreenUpdate) {
        log(
          `[UpgradeHttp] Step 4b missing submit OTP token: ${sendOtpRes.raw.slice(0, 500)}`,
        );
        return {
          ok: false,
          status: 'MFA_REQUIRED',
          message: 'Gagal membaca form input OTP setelah memilih verifikasi Email.',
        };
      }
      log('[UpgradeHttp] Step 4b OK: Email OTP sudah diminta dari Netflix! Menunggu kode OTP dari GAS...');
    }

    // Step 4c: Wait for 6-digit OTP from GAS email webhook
    if (!options.waitForOtp) {
      return {
        ok: false,
        status: 'MFA_REQUIRED',
        message: 'Netflix meminta OTP verifikasi email tetapi listener OTP GAS tidak tersedia.',
      };
    }

    const otpCode = await options.waitForOtp(otpRequestedAt);
    if (!otpCode) {
      return {
        ok: false,
        status: 'MFA_REQUIRED',
        message:
          'Kode OTP verifikasi Netflix belum masuk dari email GAS dalam batas waktu tunggu.',
      };
    }

    // Step 4d: POST CLCSScreenUpdate -> Submit 6-digit challengeOtp!
    log(`[UpgradeHttp] Step 4d: POST /graphql CLCSScreenUpdate (CollectOtpInput, otp=${otpCode.slice(0, 2)}****)`);
    let verifyOtpRes: Awaited<ReturnType<typeof postNetflixGql>>;
    try {
      verifyOtpRes = await postNetflixGql(
        activeCookieHeader,
        buildId,
        'CLCSScreenUpdate',
        UPGRADE_PQ.clcsScreenUpdate,
        {
          format: 'HTML',
          imageFormat: 'PNG',
          locale: 'id-ID',
          serverState: otpEntryServerState,
          inputFields: [
            {
              name: 'challengeOtp',
              value: {
                stringValue: otpCode.trim(),
              },
            },
          ],
          serverScreenUpdate: submitOtpServerScreenUpdate,
        },
        {
          appView: 'CollectOtpInput',
          action: 'Submitted',
          appstate: 'foreground',
        },
        true,
      );
      activeCookieHeader = verifyOtpRes.cookieHeader;
    } catch (err: any) {
      return {
        ok: false,
        status: 'MFA_REQUIRED',
        message: `Gagal mengirim OTP ke Netflix: ${err?.message || err}`,
      };
    }

    const verifyResult =
      verifyOtpRes.json?.data?.result ?? verifyOtpRes.json?.data?.clcsScreenUpdate;
    const verifyNodes: any[] = Array.isArray(verifyResult?.screen?.componentTree?.nodes)
      ? verifyResult.screen.componentTree.nodes
      : [];
    const onRenderType = verifyResult?.screen?.onRender?.__typename || '';
    const effectType = verifyResult?.effect?.__typename || '';
    const otpErrMsg = findClcsErrorMessage(verifyNodes);
    const stillOnOtpInput = verifyNodes.some(
      (n) => n?.testId === 'collect-otp-input-entry' || n?.__typename === 'CLCSPinEntry',
    );

    log(
      `[UpgradeHttp] Step 4d OTP verify result: onRender=${onRenderType || '-'}, effect=${effectType || '-'}, stillOnOtp=${stillOnOtpInput}, err=${otpErrMsg || '-'}`,
    );

    if (otpErrMsg || (stillOnOtpInput && onRenderType !== 'CLCSDismiss')) {
      return {
        ok: false,
        status: 'MFA_REQUIRED',
        message: otpErrMsg
          ? `Verifikasi OTP ditolak Netflix: ${otpErrMsg}`
          : 'Verifikasi OTP belum diterima Netflix.',
      };
    }
  }

  // Step 5: POST ChangePlanConfirm -> get quoteId & billing details
  log(`[UpgradeHttp] Step 5: POST /graphql ChangePlanConfirm (targetPlanId=${resolvedTargetPlanId})`);
  let confirmRes: Awaited<ReturnType<typeof postNetflixGql>>;
  try {
    confirmRes = await postNetflixGql(
      activeCookieHeader,
      buildId,
      'ChangePlanConfirm',
      UPGRADE_PQ.changePlanConfirm,
      {
        targetPlanId: resolvedTargetPlanId,
        localeOverride: 'id-ID',
      },
    );
    activeCookieHeader = confirmRes.cookieHeader;
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal memuat konfirmasi paket (ChangePlanConfirm): ${err?.message || err}`,
    };
  }

  const confirmErr = extractGqlErrorText(confirmRes.json);
  if (confirmErr) {
    return {
      ok: false,
      status: /mfa|fraud|challenge/i.test(confirmErr) ? 'MFA_REQUIRED' : 'ERROR',
      message: `ChangePlanConfirm error: ${confirmErr}`,
    };
  }

  const confirmData = confirmRes.json?.data?.growthConfirmChangePlan;
  const targetPackage = confirmData?.targetPackage;
  const currentPackage = confirmData?.currentPackage;
  const quoteId: string | undefined = targetPackage?.quoteId;
  const isImmediateCharge = Boolean(targetPackage?.isImmediateCharge);
  const previousPlanName: string | undefined =
    currentPackage?.plan?.displayName || currentPackage?.plan?.name;
  const targetPlanName: string =
    targetPackage?.plan?.displayName || targetPackage?.plan?.name || defaultTargetName;
  const targetPlanPrice: string | undefined = targetPackage?.plan?.price?.priceFormatted;
  const videoQuality: string | undefined = targetPackage?.plan?.attributes?.videoQuality;
  const nextBillingDate: string | undefined = targetPackage?.billingImpact?.dateFormatted;

  if (!quoteId) {
    log(`[UpgradeHttp] Step 5 missing quoteId: ${confirmRes.raw.slice(0, 500)}`);
    return {
      ok: false,
      status: 'NOT_ELIGIBLE',
      message: 'Netflix tidak mengembalikan quoteId pada tahap ChangePlanConfirm.',
    };
  }

  log(
    `[UpgradeHttp] Step 5 OK: quoteId=${quoteId}, ${previousPlanName || '?'} -> ${targetPlanName} (${targetPlanPrice || '-'}), isImmediateCharge=${isImmediateCharge}, nextBilling=${nextBillingDate || '-'}`,
  );

  // Step 6: POST ChangePlanUpdateMemberPlan -> finalize upgrade
  log('[UpgradeHttp] Step 6: POST /graphql ChangePlanUpdateMemberPlan (konfirmasi final)');
  let updateRes: Awaited<ReturnType<typeof postNetflixGql>>;
  try {
    updateRes = await postNetflixGql(
      activeCookieHeader,
      buildId,
      'ChangePlanUpdateMemberPlan',
      UPGRADE_PQ.changePlanUpdateMemberPlan,
      {
        planId: resolvedTargetPlanId,
        priceTier: resolvedPriceTier,
        changePlanReason: 'CUSTOMER_REQUEST',
        quoteId,
        isImmediateCharge,
        inputUserJourneyNode: 'CONFIRM_PLAN_CHANGE',
      },
    );
    activeCookieHeader = updateRes.cookieHeader;
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal konfirmasi ${actionLabel.toLowerCase()} (ChangePlanUpdateMemberPlan): ${err?.message || err}`,
    };
  }

  const updateErr = extractGqlErrorText(updateRes.json);
  const finalNode: string =
    updateRes.json?.data?.growthUpdateMemberPlan?.userJourneyNodeName || '';

  log(
    `${tag} Step 6 result: HTTP ${updateRes.status}, finalNode=${finalNode || '-'}, err=${updateErr || '-'}`,
  );

  if (updateErr || finalNode !== 'PLAN_CHANGE_SUCCESS') {
    log(`${tag} Step 6 NOT confirmed: ${updateRes.raw.slice(0, 600)}`);
    const combinedErr = `${updateErr || ''} ${finalNode}`.trim();
    const isFraudOrMfa = /fraud|mfa|challenge|verify|otp|blocked/i.test(combinedErr);
    return {
      ok: false,
      status: isFraudOrMfa ? 'MFA_REQUIRED' : 'ERROR',
      message: updateErr
        ? `${actionLabel} ditolak Netflix: ${updateErr}`
        : `${actionLabel} ke ${defaultTargetName} belum terkonfirmasi (node: ${finalNode || 'unknown'}).`,
    };
  }

  const scheduleNote =
    isDowngrade && !isImmediateCharge && nextBillingDate
      ? ` Berlaku mulai tagihan berikutnya: ${nextBillingDate}.`
      : nextBillingDate
        ? ` Tagihan berikutnya: ${nextBillingDate}.`
        : '';

  return {
    ok: true,
    status: 'SUCCESS',
    usedOtpMfa,
    message: `${actionLabel} ke ${targetPlanName}${targetPlanPrice ? ` (${targetPlanPrice})` : ''} berhasil${isDowngrade && !isImmediateCharge ? ' dijadwalkan' : ''} via HTTP${usedOtpMfa ? ' (+ OTP Email GAS)' : ''}!${scheduleNote}`,
    planId: resolvedTargetPlanId,
    planName: targetPlanName,
    planPrice: targetPlanPrice,
    videoQuality,
    nextBillingDate,
    previousPlanName,
    isImmediateCharge,
  };
}

export async function upgradeNetflixToPremiumHttp(
  cookieHeader: string,
  options: NetflixUpgradeHttpOptions = {},
): Promise<NetflixUpgradeHttpResult> {
  return changeNetflixPlanHttp(cookieHeader, {
    ...options,
    direction: 'upgrade',
    targetPlanId: options.targetPlanId || DEFAULT_PREMIUM_PLAN_ID,
  });
}

export async function downgradeNetflixToMobileHttp(
  cookieHeader: string,
  options: NetflixUpgradeHttpOptions = {},
): Promise<NetflixUpgradeHttpResult> {
  return changeNetflixPlanHttp(cookieHeader, {
    ...options,
    direction: 'downgrade',
    targetPlanId: options.targetPlanId || DEFAULT_MOBILE_PLAN_ID,
  });
}
