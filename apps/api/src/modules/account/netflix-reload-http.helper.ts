import * as crypto from 'crypto';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

const APP_VERSION = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';

const RELOAD_PQ = {
  cancelAccount:
    process.env.NETFLIX_PQ_CANCEL_ACCOUNT || 'f3d674ce-5014-4be1-8e00-c0c9e5730be8',
  hellfire:
    process.env.NETFLIX_PQ_HELLFIRE || 'c77fc3ad-75f5-43e6-b591-12db4e51a9f0',
  hellfireInnerPqid:
    process.env.NETFLIX_PQ_HELLFIRE_INNER || '8ac2d6d6-1f55-41b2-9079-7686ba154c43',
  preloadScreens:
    process.env.NETFLIX_PQ_PRELOAD_SCREENS || 'a03875d1-9d37-4f48-acce-aec6599fd979',
  screenUpdate:
    process.env.NETFLIX_PQ_SCREEN_UPDATE || '2acce0b3-6b27-4c5c-b3e1-79d35192cc6a',
  sendFeedback:
    process.env.NETFLIX_PQ_SEND_FEEDBACK || '079b2271-196b-4edd-b65c-e9439b22e305',
  orderFinalDecline:
    process.env.NETFLIX_PQ_ORDER_DECLINE || 'a4cb6adb-fa6d-4f8d-bbfb-d86ccfebebdf',
};

export const NETFLIX_RELOAD_PLANS: Record<string, { id: string; name: string; price: string }> = {
  '4120': { id: '4120', name: 'Ponsel', price: 'Rp54.000' },
  '4001': { id: '4001', name: 'Dasar', price: 'Rp65.000' },
  '3088': { id: '3088', name: 'Standar', price: 'Rp120.000' },
  '3108': { id: '3108', name: 'Premium', price: 'Rp186.000' },
};

export function resolveReloadPlanIdFromVariant(variantName: string, overridePlanId?: string): string {
  if (overridePlanId && NETFLIX_RELOAD_PLANS[overridePlanId]) {
    return overridePlanId;
  }
  const v = (variantName || '').toLowerCase();
  if (/harian|mingguan|mobile|ponsel/i.test(v)) return '4120';
  if (/dasar|basic/i.test(v)) return '4001';
  if (/premium|uhd|4k/i.test(v)) return '3108';
  return '3088'; // Default bulanan / standar
}

export function calculateReloadExpiryDate(variantName: string): Date {
  const now = new Date();
  const isHarianOrMingguan = /harian|mingguan/i.test(variantName || '');
  if (isHarianOrMingguan) {
    const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
    const nowWIB = new Date(now.getTime() + WIB_OFFSET_MS);
    const hourWIB = nowWIB.getUTCHours();
    const daysToAdd = hourWIB >= 22 ? 10 : 9;
    const result = new Date(now);
    result.setDate(result.getDate() + daysToAdd);
    return result;
  }
  const result = new Date(now);
  result.setDate(result.getDate() + 30);
  return result;
}

export interface HttpReloadPreparedState {
  cookieHeader: string;
  serverState: string;
  ctaConfirmBlob: string;
  planId: string;
  planName: string;
  planPrice: string;
  maskedPayment?: string;
  wasCancelledFirst: boolean;
}

export interface HttpReloadPrepareResult {
  ok: boolean;
  status: 'AWAITING_TOPUP' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'ERROR';
  message: string;
  prepared?: HttpReloadPreparedState;
}

export interface HttpReloadConfirmResult {
  ok: boolean;
  status: 'SUCCESS' | 'PAYMENT_DECLINED' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'ERROR';
  message: string;
  signupOrderId?: string;
  planName?: string;
  planPrice?: string;
  maskedPayment?: string;
  declineReason?: string | null;
}

function decodeNetflixEscapes(raw: string): string {
  return raw
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/');
}

function buildMobileGqlHeaders(
  cookieHeader: string,
  operationName: string,
  referer: string,
  clientContext: Record<string, any>,
  includeClcsBucket = true,
): Record<string, string> {
  const headers: Record<string, string> = {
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
    'x-netflix.context.operation-name': operationName,
    'x-netflix.context.ui-flavor': 'akira',
    'x-netflix.request.attempt': '1',
    'x-netflix.request.client.context': JSON.stringify(clientContext),
    'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
    'x-netflix.request.originating.url': referer,
    'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
    Cookie: cookieHeader,
  };
  if (includeClcsBucket) {
    headers['x-netflix.request.clcs.bucket'] = 'high';
  }
  return headers;
}

async function postNetflixGql(
  cookieHeader: string,
  operationName: string,
  pqId: string,
  variables: Record<string, any>,
  referer: string,
  clientContext: Record<string, any>,
  includeClcsBucket = true,
): Promise<{ status: number; json: any; raw: string }> {
  const response = await fetch('https://www.netflix.com/graphql', {
    method: 'POST',
    headers: buildMobileGqlHeaders(
      cookieHeader,
      operationName,
      referer,
      clientContext,
      includeClcsBucket,
    ),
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
    signal: AbortSignal.timeout(25000),
  });

  const raw = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(raw);
  } catch {
    // non-json response
  }
  return { status: response.status, json, raw };
}

/**
 * Cari blob requestScreenUpdate_serverScreenUpdate dari CLCSButton dengan testId tertentu.
 */
function findClcsButtonBlob(screen: any, targetTestIds: string[]): string | null {
  const nodes: any[] = screen?.componentTree?.nodes || [];
  for (const tid of targetTestIds) {
    const btn = nodes.find((n) => n && n.testId === tid);
    if (!btn) continue;

    // Jalur utama: buttonLike_onPress.nodes[].requestScreenUpdate_serverScreenUpdate
    const pressNodes: any[] = btn?.buttonLike_onPress?.nodes || [];
    for (const pn of pressNodes) {
      if (pn?.requestScreenUpdate_serverScreenUpdate) {
        return pn.requestScreenUpdate_serverScreenUpdate;
      }
    }

    // Fallback: recursive scan di dalam node button
    const stack: any[] = [btn];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object') continue;
      if (typeof cur.requestScreenUpdate_serverScreenUpdate === 'string') {
        return cur.requestScreenUpdate_serverScreenUpdate;
      }
      for (const v of Object.values(cur)) {
        if (v && typeof v === 'object') stack.push(v);
      }
    }
  }
  return null;
}

/**
 * Ekstrak ringkasan teks dari layar Konfirmasi (nama paket, nomor dompet digital tersensor, harga)
 */
function extractConfirmScreenSummary(screen: any, fallbackPlanId: string): {
  planName: string;
  planPrice: string;
  maskedPayment?: string;
} {
  const fallback = NETFLIX_RELOAD_PLANS[fallbackPlanId] || {
    name: `Plan ${fallbackPlanId}`,
    price: '-',
  };
  const nodes: any[] = screen?.componentTree?.nodes || [];
  const texts: string[] = [];

  for (const n of nodes) {
    const val = n?.text_plainContent?.value || n?.plainContent?.value;
    if (typeof val === 'string' && val.trim()) {
      texts.push(val.trim());
    }
  }

  let planName = fallback.name;
  let planPrice = fallback.price;
  let maskedPayment: string | undefined;

  for (const t of texts) {
    if (/^(Ponsel|Mobile|Dasar|Basic|Standar|Standard|Premium)$/i.test(t)) {
      planName = t;
    }
    if (/Rp\s?[\d.,]+/.test(t)) {
      const m = t.match(/Rp\s?[\d.,]+/);
      if (m) planPrice = m[0];
    }
    if (/\*{2,}/.test(t) || /^62-\d+\*+\d+$/.test(t)) {
      maskedPayment = t;
    }
  }

  return { planName, planPrice, maskedPayment };
}

function buildIdReferer(serverState?: string): string {
  if (!serverState) return 'https://www.netflix.com/id/';
  return `https://www.netflix.com/id/?serverState=${encodeURIComponent(serverState)}`;
}

/**
 * FASE 1: Jalankan Langkah 1-9 hingga berhenti tepat di Layar Konfirmasi LIVE [273]
 * (sebelum tombol "Mulai Keanggotaan" diklik).
 */
export async function prepareNetflixHttpReload(
  cookieHeader: string,
  targetPlanId: string,
  log?: (msg: string) => void,
): Promise<HttpReloadPrepareResult> {
  const trace = (m: string) => log?.(`[ReloadHTTP] ${m}`);

  // === LANGKAH 1-3: Cek status akun (/account), jika CURRENT_MEMBER lakukan cancelAccount ===
  trace('Mengecek status keanggotaan di /account...');
  const accResp = await fetch('https://www.netflix.com/account', {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': MOBILE_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      Cookie: cookieHeader,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (accResp.status === 403 || accResp.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: 'Netflix membatasi akses (403/429). Tunggu beberapa menit sebelum mencoba lagi.',
    };
  }

  const accHtml = await accResp.text();
  if (accResp.url.includes('/login') || accResp.url.includes('/id/login')) {
    return {
      ok: false,
      status: 'SESSION_EXPIRED',
      message: 'Cookie sesi Netflix sudah mati/logout. Silakan Import Cookies baru terlebih dahulu.',
    };
  }

  const membershipStatus = accHtml.match(/"membershipStatus"\s*:\s*"([^"]+)"/)?.[1];
  let wasCancelledFirst = false;
  trace(`Status keanggotaan terdeteksi: ${membershipStatus || 'unknown'}`);

  if (membershipStatus === 'CURRENT_MEMBER') {
    trace('Akun masih CURRENT_MEMBER — memanggil /cancelplan & cancelAccount...');
    await fetch('https://www.netflix.com/cancelplan', {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': MOBILE_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Cookie: cookieHeader,
      },
      signal: AbortSignal.timeout(20000),
    });

    const cancelRes = await postNetflixGql(
      cookieHeader,
      'cancelAccount',
      RELOAD_PQ.cancelAccount,
      {
        immediateCancellation: false,
        withRefund: false,
        emailOffersConsent: 'NOT_OPTED_IN',
        cancelReason: 'CUSTOMER_REQUEST',
        intent: 'CANCEL_MEMBERSHIP',
      },
      'https://www.netflix.com/cancelplan',
      { appstate: 'foreground' },
      false,
    );

    if (cancelRes.status === 403 || cancelRes.status === 429) {
      return {
        ok: false,
        status: 'RATE_LIMITED',
        message: 'Netflix membatasi request cancelAccount (403/429).',
      };
    }

    const cancelNode = cancelRes.json?.data?.growthCancelMembership?.userJourneyNode;
    trace(`Hasil cancelAccount: ${cancelNode || cancelRes.raw.slice(0, 200)}`);
    if (cancelNode !== 'CANCEL_MEMBERSHIP_SUCCESS') {
      return {
        ok: false,
        status: 'ERROR',
        message: `Gagal membatalkan paket aktif sebelum reload (response: ${cancelNode || 'unknown'}). Pastikan akun memang sudah mendekati habis/bisa dibatalkan.`,
      };
    }

    wasCancelledFirst = true;

    // Langkah 3: Verifikasi /account menjadi FORMER_MEMBER
    const verifyAcc = await fetch('https://www.netflix.com/account', {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': MOBILE_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Cookie: cookieHeader,
      },
      signal: AbortSignal.timeout(20000),
    });
    const verifyHtml = await verifyAcc.text();
    const afterStatus = verifyHtml.match(/"membershipStatus"\s*:\s*"([^"]+)"/)?.[1];
    trace(`Status setelah cancelAccount: ${afterStatus || 'unknown'}`);
  }

  // === LANGKAH 4-5: Masuk langsung lewat GET /signup (lebih universal untuk semua akun FORMER_MEMBER),
  // dengan fallback ke GET /id/ + CLCSHellfireOperation ===
  let currentScreen: any = null;

  trace('Membuka GET /signup untuk mengambil layar CLCS awal...');
  const signupResp = await fetch('https://www.netflix.com/signup', {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': MOBILE_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      Cookie: cookieHeader,
    },
    signal: AbortSignal.timeout(20000),
  });

  if (signupResp.status === 403 || signupResp.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: 'Netflix membatasi akses GET /signup (403/429).',
    };
  }

  const signupHtml = await signupResp.text();
  if (signupResp.url.includes('/login')) {
    return {
      ok: false,
      status: 'SESSION_EXPIRED',
      message: 'Cookie sesi diarahkan ke /login saat membuka /signup.',
    };
  }

  const signupPreloadMatch = signupHtml.match(/"preload"\s*:\s*\["([^"]+)"\]/);
  const signupServerStates = [...signupHtml.matchAll(/"serverState"\s*:\s*"([^"]+)"/g)].map((m) =>
    decodeNetflixEscapes(m[1]),
  );
  const signupBlobMatch = signupHtml.match(
    /"requestScreenUpdate_serverScreenUpdate"\s*:\s*"([^"]+)"/,
  );

  if (signupPreloadMatch?.[1]) {
    const preloadState = decodeNetflixEscapes(signupPreloadMatch[1]);
    trace(`Menemukan preload di /signup (len=${preloadState.length}), menjalankan CLCSPreloadScreens...`);
    const prRes = await postNetflixGql(
      cookieHeader,
      'CLCSPreloadScreens',
      RELOAD_PQ.preloadScreens,
      { serverStates: [preloadState] },
      'https://www.netflix.com/signup',
      { appstate: 'foreground' },
      true,
    );
    if (prRes.status === 403 || prRes.status === 429) {
      return { ok: false, status: 'RATE_LIMITED', message: 'Rate limited saat CLCSPreloadScreens (/signup).' };
    }
    currentScreen = prRes.json?.data?.clcsPreloadScreens?.[0] || null;
  }

  // Fallback jika /signup punya serverState + blob langsung (tanpa preload)
  if (!currentScreen?.serverState && signupServerStates.length > 0 && signupBlobMatch?.[1]) {
    const ss = signupServerStates[signupServerStates.length - 1];
    const blob = decodeNetflixEscapes(signupBlobMatch[1]);
    trace(`Menjalankan CLCSScreenUpdate langsung dari /signup (ss=${ss.length}, blob=${blob.length})...`);
    const suRes = await postNetflixGql(
      cookieHeader,
      'CLCSScreenUpdate',
      RELOAD_PQ.screenUpdate,
      {
        format: 'HTML',
        imageFormat: 'PNG',
        locale: 'id-ID',
        serverState: ss,
        inputFields: [],
        serverScreenUpdate: blob,
      },
      'https://www.netflix.com/signup',
      { appView: 'planSelectionContext', action: 'Submitted', appstate: 'foreground' },
      true,
    );
    currentScreen = suRes.json?.data?.result?.screen || null;
  }

  // Fallback terakhir: GET /id/ + CLCSHellfireOperation (jalur HAR mobile)
  if (!currentScreen?.serverState) {
    trace('Fallback ke GET /id/ + CLCSHellfireOperation...');
    const idResp = await fetch('https://www.netflix.com/id/', {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': MOBILE_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        Cookie: cookieHeader,
      },
      signal: AbortSignal.timeout(20000),
    });

    if (idResp.status === 403 || idResp.status === 429) {
      return { ok: false, status: 'RATE_LIMITED', message: 'Netflix membatasi akses GET /id/ (403/429).' };
    }

    const idHtml = await idResp.text();
    const serverStateMatch = idHtml.match(/"serverState"\s*:\s*"([^"]+)"/);
    if (!serverStateMatch?.[1]) {
      return {
        ok: false,
        status: 'ERROR',
        message:
          'Tidak menemukan layar CLCS pada /signup maupun /id/. Kemungkinan akun belum FORMER_MEMBER atau butuh login ulang.',
      };
    }

    const initialServerState = decodeNetflixEscapes(serverStateMatch[1]);
    const hellfireRes = await postNetflixGql(
      cookieHeader,
      'CLCSHellfireOperation',
      RELOAD_PQ.hellfire,
      {
        serverState: initialServerState,
        variables: '{}',
        growthAction: 'CONTINUE',
        operationName: 'landingPageRegistrationNavigation',
        pqid: RELOAD_PQ.hellfireInnerPqid,
        format: 'HTML',
        imageFormat: 'PNG',
        resolutionMode: 'WEB_2X',
      },
      'https://www.netflix.com/id/',
      {
        appView: 'nonMemberHomePage',
        action: 'landingPageRegistrationNavigation',
        appstate: 'foreground',
      },
      true,
    );
    currentScreen = hellfireRes.json?.data?.result?.screen || null;
  }

  if (!currentScreen?.serverState) {
    return {
      ok: false,
      status: 'ERROR',
      message: 'Gagal mendapatkan layar CLCS awal dari Netflix.',
    };
  }

  // Helper adaptif: deteksi posisi layar saat ini (bisa langsung CONFIRM, PLAN_SELECTION, atau PLAN_SELECTION_CONTEXT)
  let confirmLiveScreen: any = null;
  let planSelected = false;

  for (let step = 0; step < 6; step++) {
    const confirmBlob = findClcsButtonBlob(currentScreen, ['cta-confirm', 'cta-confirm-membership']);
    const planSelectBlob = findClcsButtonBlob(currentScreen, ['cta-plan-selection']);
    const changePlanBlob = findClcsButtonBlob(currentScreen, ['change-plan', 'change-plan-link']);
    const nextCtaBlob = findClcsButtonBlob(currentScreen, ['cta-button']);

    trace(
      `Step ${step + 1}: confirm=${Boolean(confirmBlob)} planSelect=${Boolean(planSelectBlob)} changePlan=${Boolean(changePlanBlob)} nextCta=${Boolean(nextCtaBlob)} preload=${currentScreen.preload?.length || 0}`,
    );

    // Kasus A: Sudah di layar CONFIRM LIVE
    if (confirmBlob) {
      // Cek apakah paket sudah dipilih sesuai target; kalau belum dipilih dan ada tombol "Ubah" (change-plan), ubah paket dulu!
      const summary = extractConfirmScreenSummary(currentScreen, targetPlanId);
      const targetPlanInfo = NETFLIX_RELOAD_PLANS[targetPlanId];
      const planMatches =
        planSelected ||
        (targetPlanInfo &&
          summary.planName.toLowerCase().includes(targetPlanInfo.name.toLowerCase()));

      if (!planMatches && changePlanBlob) {
        trace(`Layar konfirmasi memakai paket "${summary.planName}", mengubah ke "${targetPlanInfo?.name}" via change-plan...`);
        const chRes = await postNetflixGql(
          cookieHeader,
          'CLCSScreenUpdate',
          RELOAD_PQ.screenUpdate,
          {
            format: 'HTML',
            imageFormat: 'PNG',
            locale: 'id-ID',
            serverState: currentScreen.serverState,
            inputFields: [],
            serverScreenUpdate: changePlanBlob,
          },
          buildIdReferer(currentScreen.serverState),
          { appView: 'orderConfirmation', action: 'Submitted', appstate: 'foreground' },
          true,
        );
        currentScreen = chRes.json?.data?.result?.screen;
        if (!currentScreen?.serverState) {
          return { ok: false, status: 'ERROR', message: 'Gagal berpindah ke layar ubah paket.' };
        }
        continue;
      }

      confirmLiveScreen = currentScreen;
      break;
    }

    // Kasus B: Layar PLAN_SELECTION -> pilih paket targetPlanId
    if (planSelectBlob) {
      trace(`Memilih paket planChoice="${targetPlanId}"...`);
      const planRes = await postNetflixGql(
        cookieHeader,
        'CLCSScreenUpdate',
        RELOAD_PQ.screenUpdate,
        {
          format: 'HTML',
          imageFormat: 'PNG',
          locale: 'id-ID',
          serverState: currentScreen.serverState,
          inputFields: [{ name: 'planChoice', value: { stringValue: targetPlanId } }],
          serverScreenUpdate: planSelectBlob,
        },
        buildIdReferer(currentScreen.serverState),
        { appView: 'planSelection', action: 'Submitted', appstate: 'foreground' },
        true,
      );
      if (planRes.status === 403 || planRes.status === 429) {
        return { ok: false, status: 'RATE_LIMITED', message: 'Rate limited saat memilih paket.' };
      }
      currentScreen = planRes.json?.data?.result?.screen;
      planSelected = true;
      if (!currentScreen?.serverState) {
        return { ok: false, status: 'ERROR', message: 'Gagal lanjut setelah memilih paket.' };
      }
      continue;
    }

    // Kasus C: Layar Context ("Selamat datang kembali!" atau "Yang terakhir")
    // Penting: untuk layar "Yang terakhir" (setelah planSelected=true), HARUS pakai CLCSScreenUpdate LIVE [273], BUKAN preload [267]!
    if (!planSelected && Array.isArray(currentScreen.preload) && currentScreen.preload[0]) {
      trace('Preload layar PLAN_SELECTION via CLCSPreloadScreens [203]...');
      const preloadRes = await postNetflixGql(
        cookieHeader,
        'CLCSPreloadScreens',
        RELOAD_PQ.preloadScreens,
        { serverStates: [currentScreen.preload[0]] },
        buildIdReferer(currentScreen.serverState),
        { appstate: 'foreground' },
        true,
      );
      const preloaded = preloadRes.json?.data?.clcsPreloadScreens?.[0];
      if (preloaded?.serverState) {
        currentScreen = preloaded;
        continue;
      }
    }

    if (nextCtaBlob) {
      trace('Lanjut ke layar berikutnya via CLCSScreenUpdate (cta-button)...');
      const nextRes = await postNetflixGql(
        cookieHeader,
        'CLCSScreenUpdate',
        RELOAD_PQ.screenUpdate,
        {
          format: 'HTML',
          imageFormat: 'PNG',
          locale: 'id-ID',
          serverState: currentScreen.serverState,
          inputFields: [],
          serverScreenUpdate: nextCtaBlob,
        },
        buildIdReferer(currentScreen.serverState),
        {
          appView: planSelected ? 'orderConfirmationContext' : 'planSelectionContext',
          action: 'Submitted',
          appstate: 'foreground',
        },
        true,
      );
      if (nextRes.status === 403 || nextRes.status === 429) {
        return { ok: false, status: 'RATE_LIMITED', message: 'Rate limited saat menuju layar konfirmasi.' };
      }
      currentScreen = nextRes.json?.data?.result?.screen;
      if (!currentScreen?.serverState) {
        return { ok: false, status: 'ERROR', message: 'Gagal masuk ke layar konfirmasi pembayaran.' };
      }
      continue;
    }

    break;
  }

  if (!confirmLiveScreen) {
    return {
      ok: false,
      status: 'ERROR',
      message: 'Tidak berhasil mencapai layar konfirmasi pembayaran Netflix (cta-confirm tidak ditemukan).',
    };
  }

  const ctaConfirmBlob = findClcsButtonBlob(confirmLiveScreen, [
    'cta-confirm',
    'cta-confirm-membership',
  ]);
  if (!ctaConfirmBlob) {
    return {
      ok: false,
      status: 'ERROR',
      message: 'Blob cta-confirm tidak ditemukan pada layar konfirmasi LIVE.',
    };
  }

  const summary = extractConfirmScreenSummary(confirmLiveScreen, targetPlanId);
  trace(
    `SIAP BAYAR! serverState len=${confirmLiveScreen.serverState.length}, ctaConfirmBlob len=${ctaConfirmBlob.length}, plan=${summary.planName} (${summary.planPrice}), payment=${summary.maskedPayment || '-'}`,
  );

  return {
    ok: true,
    status: 'AWAITING_TOPUP',
    message: `Layar konfirmasi siap (${summary.planName} ${summary.planPrice}). Silakan top up saldo DANA lalu klik Saya Sudah Bayar.`,
    prepared: {
      cookieHeader,
      serverState: confirmLiveScreen.serverState,
      ctaConfirmBlob,
      planId: targetPlanId,
      planName: summary.planName,
      planPrice: summary.planPrice,
      maskedPayment: summary.maskedPayment,
      wasCancelledFirst,
    },
  };
}

/**
 * FASE 2: Jalankan Langkah 10-14 (Klik "Mulai Keanggotaan" + Polling + OrderFinal + Decline Check)
 */
export async function executeNetflixHttpReloadPayment(
  prepared: HttpReloadPreparedState,
  log?: (msg: string) => void,
): Promise<HttpReloadConfirmResult> {
  const trace = (m: string) => log?.(`[ReloadHTTP-Pay] ${m}`);
  const referer = buildIdReferer(prepared.serverState);

  // === LANGKAH 10: Submit "Mulai Keanggotaan" [283] ===
  trace('Mengirim submit Mulai Keanggotaan (iAgree=true + cta-confirm)...');
  const submitRes = await postNetflixGql(
    prepared.cookieHeader,
    'CLCSScreenUpdate',
    RELOAD_PQ.screenUpdate,
    {
      format: 'HTML',
      imageFormat: 'PNG',
      locale: 'id-ID',
      serverState: prepared.serverState,
      inputFields: [{ name: 'iAgree', value: { booleanValue: true } }],
      serverScreenUpdate: prepared.ctaConfirmBlob,
    },
    referer,
    {
      appView: 'orderConfirmation',
      action: 'Submitted',
      appstate: 'foreground',
    },
    true,
  );

  if (submitRes.status === 403 || submitRes.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: 'Netflix membatasi request submit pembayaran (403/429).',
    };
  }

  const submitResult = submitRes.json?.data?.result;
  if (!submitResult) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Respons submit tidak valid: ${submitRes.raw.slice(0, 240)}`,
    };
  }

  // Deteksi jika submit langsung mengembalikan layar error (misal saldo kurang / serverState expired)
  if (submitResult.__typename === 'CLCSScreenUpdateTransition' && submitResult.screen) {
    const errText = JSON.stringify(submitResult.screen.componentTree || '');
    if (/tidak berhasil|dana tidak mencukupi|declined|gagal|masalah/i.test(errText)) {
      return {
        ok: false,
        status: 'PAYMENT_DECLINED',
        message: 'Pembayaran ditolak Netflix saat submit. Pastikan saldo DANA mencukupi lalu coba lagi.',
      };
    }
  }

  const extractPollInfo = (effect: any): { intervalMs: number; pollBlob: string | null } => {
    const nodes: any[] = effect?.nodes || (effect ? [effect] : []);
    for (const n of nodes) {
      if (n?.pollForScreenUpdate_serverScreenUpdate) {
        return {
          intervalMs: Number(n.pollForScreenUpdate_intervalMs) || 1000,
          pollBlob: n.pollForScreenUpdate_serverScreenUpdate,
        };
      }
    }
    return { intervalMs: 1000, pollBlob: null };
  };

  const extractOpenWebViewInfo = (effect: any): { uri: string | null; feedback: string | null } => {
    const nodes: any[] = effect?.nodes || (effect ? [effect] : []);
    let uri: string | null = null;
    let feedback: string | null = null;
    for (const n of nodes) {
      if (n?.openWebView_uri) uri = n.openWebView_uri;
      if (n?.sendFeedback_serverFeedback) feedback = n.sendFeedback_serverFeedback;
    }
    return { uri, feedback };
  };

  let { intervalMs, pollBlob } = extractPollInfo(submitResult.effect);
  let openWebView = extractOpenWebViewInfo(submitResult.effect);

  // === LANGKAH 11: Loop Polling [285..287] ===
  const MAX_POLLS = 18;
  let pollAttempt = 0;

  while (!openWebView.uri && pollBlob && pollAttempt < MAX_POLLS) {
    pollAttempt++;
    const waitMs = Math.max(intervalMs, 1200);
    await new Promise((r) => setTimeout(r, waitMs));

    trace(`Polling pembayaran ke-${pollAttempt}...`);
    const pollRes = await postNetflixGql(
      prepared.cookieHeader,
      'CLCSScreenUpdate',
      RELOAD_PQ.screenUpdate,
      {
        format: 'HTML',
        imageFormat: 'PNG',
        locale: 'id-ID',
        serverState: prepared.serverState,
        inputFields: [],
        serverScreenUpdate: pollBlob,
      },
      referer,
      {
        appView: 'orderConfirmation',
        appstate: 'foreground',
      },
      true,
    );

    if (pollRes.status === 403 || pollRes.status === 429) {
      return {
        ok: false,
        status: 'RATE_LIMITED',
        message: 'Rate limited saat polling status pembayaran.',
      };
    }

    const pResult = pollRes.json?.data?.result;
    if (!pResult) {
      return {
        ok: false,
        status: 'ERROR',
        message: `Respons polling kosong/tidak valid: ${pollRes.raw.slice(0, 200)}`,
      };
    }

    // Jika berubah ke layar baru (error/retry) bukan effect
    if (pResult.__typename === 'CLCSScreenUpdateTransition' && pResult.screen) {
      const screenTexts: string[] = (pResult.screen.componentTree?.nodes || [])
        .map((n: any) => n?.text_plainContent?.value)
        .filter(Boolean);
      const joined = screenTexts.join(' | ');
      trace(`Polling mengembalikan layar baru: ${joined.slice(0, 200)}`);
      return {
        ok: false,
        status: 'PAYMENT_DECLINED',
        message: `Pembayaran tidak selesai: ${joined.slice(0, 180) || 'Periksa saldo DANA Anda.'}`,
      };
    }

    openWebView = extractOpenWebViewInfo(pResult.effect);
    if (openWebView.uri) {
      trace(`Polling selesai! Perintah buka: ${openWebView.uri}`);
      break;
    }

    const nextPoll = extractPollInfo(pResult.effect);
    if (nextPoll.pollBlob) {
      pollBlob = nextPoll.pollBlob;
      intervalMs = nextPoll.intervalMs;
    } else {
      // Cek apakah ada alert error
      const alertMsg = pResult.effect?.nodes?.find((n: any) => n?.showSystemAlert_message?.value)
        ?.showSystemAlert_message?.value;
      return {
        ok: false,
        status: 'ERROR',
        message: alertMsg || `Polling berhenti tanpa orderfinal (${pollRes.raw.slice(0, 200)})`,
      };
    }
  }

  if (!openWebView.uri) {
    return {
      ok: false,
      status: 'ERROR',
      message: 'Polling status pembayaran timeout (melebihi 18 percobaan). Cek Detail Akun untuk memastikan status terbaru.',
    };
  }

  // === LANGKAH 12: CLCSSendFeedback system.openWebView [288] ===
  if (openWebView.feedback) {
    trace('Mengirim CLCSSendFeedback (system.openWebView)...');
    await postNetflixGql(
      prepared.cookieHeader,
      'CLCSSendFeedback',
      RELOAD_PQ.sendFeedback,
      {
        inputFields: [],
        serverFeedback: openWebView.feedback,
        serverState: prepared.serverState,
      },
      referer,
      {
        appView: 'orderConfirmation',
        action: 'clcsSendFeedback',
        appstate: 'foreground',
      },
      false,
    ).catch(() => {});
  }

  // === LANGKAH 13: GET /simpleSetup/orderfinal [289] ===
  const orderFinalUrl = openWebView.uri.startsWith('http')
    ? openWebView.uri
    : `https://www.netflix.com${openWebView.uri}`;

  trace(`Membuka ${orderFinalUrl} untuk verifikasi...`);
  const finalResp = await fetch(orderFinalUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': MOBILE_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      Cookie: prepared.cookieHeader,
    },
    signal: AbortSignal.timeout(20000),
  });
  const finalHtml = await finalResp.text();

  const isCurrentMember = finalHtml.includes('"CURRENT_MEMBER"');
  const signupOrderId = finalHtml.match(/"signupOrderId"\s*:\s*"([^"]+)"/)?.[1];

  // === LANGKAH 14: OrderFinalSignupChargeDecline [314] ===
  trace('Memverifikasi OrderFinalSignupChargeDecline...');
  const declineRes = await postNetflixGql(
    prepared.cookieHeader,
    'OrderFinalSignupChargeDecline',
    RELOAD_PQ.orderFinalDecline,
    {},
    'https://www.netflix.com/simpleSetup/orderfinal',
    { appstate: 'foreground' },
    false,
  );
  const declineReason =
    declineRes.json?.data?.account?.signupChargeDeclineReason ?? null;

  trace(
    `Verifikasi akhir: isCurrentMember=${isCurrentMember}, signupOrderId=${signupOrderId || '-'}, declineReason=${declineReason}`,
  );

  if (declineReason) {
    return {
      ok: false,
      status: 'PAYMENT_DECLINED',
      declineReason: String(declineReason),
      message: `Pembayaran ditolak Netflix (${declineReason}). Pastikan saldo DANA cukup lalu coba lagi.`,
    };
  }

  if (!isCurrentMember && !signupOrderId) {
    return {
      ok: false,
      status: 'ERROR',
      message:
        'Halaman orderfinal belum menunjukkan status CURRENT_MEMBER. Cek Detail Akun untuk verifikasi manual.',
    };
  }

  return {
    ok: true,
    status: 'SUCCESS',
    message: `Reload via HTTP berhasil! Paket ${prepared.planName} (${prepared.planPrice}) aktif.`,
    signupOrderId,
    planName: prepared.planName,
    planPrice: prepared.planPrice,
    maskedPayment: prepared.maskedPayment,
    declineReason: null,
  };
}
