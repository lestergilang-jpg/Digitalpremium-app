import * as crypto from 'crypto';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

const APP_VERSION = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';

const RETRY_PAY_PQ = {
  interstitialLolomo:
    process.env.NETFLIX_PQ_INTERSTITIAL_LOLOMO || '1c180406-5b69-4f58-b287-5a9626c45def',
  interstitialAccount:
    process.env.NETFLIX_PQ_INTERSTITIAL_ACCOUNT || '53f5690b-9997-43a5-baab-12eb045f6ae8',
  sendFeedback:
    process.env.NETFLIX_PQ_SEND_FEEDBACK || '079b2271-196b-4edd-b65c-e9439b22e305',
  screenUpdate:
    process.env.NETFLIX_PQ_SCREEN_UPDATE || '2acce0b3-6b27-4c5c-b3e1-79d35192cc6a',
};

export interface NetflixPaymentRetryInfo {
  available: boolean;
  title?: string;
  description?: string;
  buttonLabel?: string;
}

export interface NetflixPaymentRetryInternal extends NetflixPaymentRetryInfo {
  serverState?: string;
  retryBlob?: string;
  feedbackJson?: string | null;
  referer?: string;
  source?: 'lolomo' | 'account_pages';
}

export interface NetflixRetryPaymentHttpResult {
  ok: boolean;
  status: 'OK' | 'NOT_REQUIRED' | 'PAYMENT_FAILED' | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'TIMEOUT' | 'ERROR';
  message: string;
  polls?: number;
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

async function postRetryGql(
  cookieHeader: string,
  operationName: string,
  pqId: string,
  variables: Record<string, any>,
  referer: string,
  clientContext: Record<string, any> = { appstate: 'foreground' },
  includeClcsBucket = true,
): Promise<{
  status: number;
  ok: boolean;
  json: any;
  raw: string;
  cookieHeader: string;
}> {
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
    'x-netflix.request.client.context': JSON.stringify(clientContext),
    'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
    'x-netflix.request.originating.url': referer,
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
    signal: AbortSignal.timeout(20000),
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

function extractNodeText(node: any): string | null {
  if (!node || typeof node !== 'object') return null;
  const val =
    node.text_plainContent?.value ||
    node.text_richContent?.value ||
    node.plainContent?.value ||
    node.text_content?.value ||
    node.content?.value ||
    node.richContent?.value ||
    node.heading_plainContent?.value ||
    node.heading_content?.value ||
    node.text?.value;
  if (typeof val === 'string' && val.trim()) {
    // Strip simple HTML tags if richContent has markup
    return val.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  }
  return null;
}

function extractButtonLabel(node: any): string | null {
  if (!node || typeof node !== 'object') return null;
  const val =
    node.buttonLike_label?.value ||
    node.label?.value ||
    node.accessibilityDescription?.value;
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

function inspectEffectSubtree(effectTree: any): {
  serverScreenUpdate: string | null;
  serverFeedback: string | null;
  isRetryAction: boolean;
} {
  let serverScreenUpdate: string | null = null;
  let serverFeedback: string | null = null;
  let isRetryAction = false;

  const walk = (obj: any) => {
    if (!obj) return;
    if (Array.isArray(obj)) {
      for (const item of obj) walk(item);
      return;
    }
    if (typeof obj === 'object') {
      if (typeof obj.requestScreenUpdate_serverScreenUpdate === 'string') {
        serverScreenUpdate = obj.requestScreenUpdate_serverScreenUpdate;
      }
      const fb = obj.sendFeedback_serverFeedback || obj.serverFeedback;
      if (typeof fb === 'string' && fb.trim()) {
        serverFeedback = fb;
        if (/RETRY_PAYMENT|payment_failure/i.test(fb)) {
          isRetryAction = true;
        }
      }
      for (const val of Object.values(obj)) {
        walk(val);
      }
    }
  };

  walk(effectTree);
  return { serverScreenUpdate, serverFeedback, isRetryAction };
}

function parsePaymentRetryScreen(
  screen: any,
  referer: string,
  source: 'lolomo' | 'account_pages',
): NetflixPaymentRetryInternal | null {
  if (!screen || typeof screen !== 'object') return null;
  const actualScreen = screen.screen || screen;
  const serverState: string | undefined = actualScreen?.serverState;
  const nodes: any[] = Array.isArray(actualScreen?.componentTree?.nodes)
    ? actualScreen.componentTree.nodes
    : [];

  if (!serverState || nodes.length === 0) return null;

  // Cari tombol Coba Lagi Pembayaran / RETRY_PAYMENT
  let matchedRetryBlob: string | null = null;
  let matchedFeedback: string | null = null;
  let matchedButtonLabel: string | null = null;

  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const pressTree = node.buttonLike_onPress || node.onPress || node.actionListItem_onPress;
    if (!pressTree) continue;

    const label = extractButtonLabel(node) || '';
    const sub = inspectEffectSubtree(pressTree);
    const labelMatchesRetry = /coba lagi pembayaran|retry payment|try payment again/i.test(label);

    if (sub.serverScreenUpdate && (sub.isRetryAction || labelMatchesRetry)) {
      matchedRetryBlob = sub.serverScreenUpdate;
      matchedFeedback = sub.serverFeedback;
      matchedButtonLabel = label || 'Coba Lagi Pembayaran';
      break;
    }
  }

  // Fallback jika screen secara keseluruhan adalah payment_failure_interstitial dan hanya ada 1 primary submit button
  if (!matchedRetryBlob) {
    const rawStr = JSON.stringify(actualScreen);
    if (/payment_failure|RETRY_PAYMENT|pembayaran tidak berhasil/i.test(rawStr)) {
      for (const node of nodes) {
        const pressTree = node?.buttonLike_onPress || node?.onPress;
        if (!pressTree) continue;
        const sub = inspectEffectSubtree(pressTree);
        if (sub.serverScreenUpdate) {
          matchedRetryBlob = sub.serverScreenUpdate;
          matchedFeedback = sub.serverFeedback;
          matchedButtonLabel = extractButtonLabel(node) || 'Coba Lagi Pembayaran';
          break;
        }
      }
    }
  }

  if (!matchedRetryBlob) {
    return null;
  }

  // Kumpulkan teks judul & deskripsi dari node CLCSText / CLCSHeading
  const texts: string[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.__typename === 'CLCSButton') continue;
    const txt = extractNodeText(node);
    if (txt && !texts.includes(txt)) {
      texts.push(txt);
    }
  }

  return {
    available: true,
    title: texts[0] || 'Pembayaran terakhir tidak berhasil',
    description: texts.slice(1, 3).join(' ') || undefined,
    buttonLabel: matchedButtonLabel || 'Coba Lagi Pembayaran',
    serverState,
    retryBlob: matchedRetryBlob,
    feedbackJson: matchedFeedback,
    referer,
    source,
  };
}

/**
 * Cek apakah akun Netflix saat ini menampilkan popup "Coba Lagi Pembayaran" (payment_failure_interstitial).
 * Non-fatal: mengembalikan `{ available: false }` jika akun sehat atau terjadi error jaringan.
 */
export async function fetchNetflixPaymentRetryInfo(
  cookieHeader: string,
  log: (msg: string) => void = () => {},
): Promise<NetflixPaymentRetryInternal> {
  // 1. Cek CLCSInterstitialLolomo (lokasi utama payment_failure_interstitial sesuai HAR)
  try {
    const lolomoRes = await postRetryGql(
      cookieHeader,
      'CLCSInterstitialLolomo',
      RETRY_PAY_PQ.interstitialLolomo,
      {
        format: 'HTML',
        imageFormat: 'PNG',
        locale: 'id-ID',
        resolutionMode: 'WEB_2X',
        commonParameters: { isGamesTabEnabled: false },
      },
      'https://www.netflix.com/browse',
      { appstate: 'foreground' },
      true,
    );

    const lolomoScreen = lolomoRes.json?.data?.clcsInterstitialLolomo;
    if (lolomoScreen) {
      const parsed = parsePaymentRetryScreen(
        lolomoScreen,
        'https://www.netflix.com/browse',
        'lolomo',
      );
      if (parsed) {
        log(
          `[RetryPayHttp] Detected payment failure interstitial (LOLOMO): "${parsed.title}"`,
        );
        return parsed;
      }
    }
  } catch (err: any) {
    log(`[RetryPayHttp] CLCSInterstitialLolomo check warning: ${err?.message || err}`);
  }

  // 2. Fallback cek CLCSInterstitialAccountPages (/account/membership)
  try {
    const accRes = await postRetryGql(
      cookieHeader,
      'CLCSInterstitialAccountPages',
      RETRY_PAY_PQ.interstitialAccount,
      {
        format: 'HTML',
        resolutionMode: 'WEB_2X',
        accountSubpage: '/account/membership',
      },
      'https://www.netflix.com/account/membership',
      { appstate: 'foreground' },
      true,
    );

    const accScreen = accRes.json?.data?.clcsInterstitialAccountPages;
    if (accScreen) {
      const parsed = parsePaymentRetryScreen(
        accScreen,
        'https://www.netflix.com/account/membership',
        'account_pages',
      );
      if (parsed) {
        log(
          `[RetryPayHttp] Detected payment failure interstitial (ACCOUNT): "${parsed.title}"`,
        );
        return parsed;
      }
    }
  } catch (err: any) {
    log(`[RetryPayHttp] CLCSInterstitialAccountPages check warning: ${err?.message || err}`);
  }

  return { available: false };
}

function inspectPollOrFinalResponse(res: {
  status: number;
  ok: boolean;
  json: any;
  raw: string;
}):
  | { state: 'POLL'; intervalMs: number; pollBlob: string }
  | { state: 'SUCCESS'; message?: string }
  | { state: 'FAILED'; status: NetflixRetryPaymentHttpResult['status']; message: string } {
  if (res.status === 403 || res.status === 429) {
    return {
      state: 'FAILED',
      status: 'RATE_LIMITED',
      message: `Netflix membatasi permintaan (HTTP ${res.status}). Coba lagi beberapa saat.`,
    };
  }
  if (res.status === 401) {
    return {
      state: 'FAILED',
      status: 'SESSION_EXPIRED',
      message: 'Cookie sesi Netflix sudah kedaluwarsa. Silakan Import Cookies baru.',
    };
  }

  if (Array.isArray(res.json?.errors) && res.json.errors.length > 0) {
    const errMsg = res.json.errors
      .map((e: any) => e?.message)
      .filter(Boolean)
      .join('; ');
    return {
      state: 'FAILED',
      status: /unauth|login|session/i.test(errMsg) ? 'SESSION_EXPIRED' : 'ERROR',
      message: errMsg || 'Netflix mengembalikan error saat memproses pembayaran.',
    };
  }

  const update = res.json?.data?.result ?? res.json?.data?.clcsScreenUpdate;
  if (!update) {
    if (res.ok && res.json?.data && ('result' in res.json.data || 'clcsScreenUpdate' in res.json.data)) {
      return { state: 'SUCCESS' };
    }
    return {
      state: 'FAILED',
      status: 'ERROR',
      message: 'Netflix tidak mengembalikan status percobaan pembayaran.',
    };
  }

  // Cek effect tree untuk CLCSPollForScreenUpdate, CLCSDismiss, atau CLCSShowSystemAlert
  const effectNodes: any[] = [];
  const collectNodes = (obj: any) => {
    if (!obj) return;
    if (Array.isArray(obj)) {
      for (const item of obj) collectNodes(item);
      return;
    }
    if (typeof obj === 'object') {
      effectNodes.push(obj);
      if (Array.isArray(obj.nodes)) collectNodes(obj.nodes);
      if (obj.effect) collectNodes(obj.effect);
      if (obj.onRender) collectNodes(obj.onRender);
    }
  };
  collectNodes(update.effect);
  collectNodes(update.screen?.onRender);

  for (const node of effectNodes) {
    if (
      node?.__typename === 'CLCSPollForScreenUpdate' &&
      typeof node.pollForScreenUpdate_serverScreenUpdate === 'string'
    ) {
      return {
        state: 'POLL',
        intervalMs: Number(node.pollForScreenUpdate_intervalMs || 1000),
        pollBlob: node.pollForScreenUpdate_serverScreenUpdate,
      };
    }
  }

  for (const node of effectNodes) {
    if (node?.__typename === 'CLCSDismiss') {
      return { state: 'SUCCESS' };
    }
  }

  for (const node of effectNodes) {
    if (node?.__typename === 'CLCSShowSystemAlert' || node?.__typename === 'CLCSAlert') {
      const msg =
        node.showSystemAlert_message?.value ||
        node.alert?.message?.value ||
        node.message?.value ||
        'Pembayaran gagal diproses oleh Netflix. Pastikan saldo mencukupi lalu coba lagi.';
      return {
        state: 'FAILED',
        status: 'PAYMENT_FAILED',
        message: String(msg),
      };
    }
  }

  // Cek jika Netflix mengembalikan effect lain saat gagal bayar (misal CLCSOpenWebView ke halaman update payment, CLCSRequestScreenUpdate, CLCSShowToast, dll)
  for (const node of effectNodes) {
    const anyMsg =
      node?.showSystemAlert_message?.value ||
      node?.alert?.message?.value ||
      node?.toast_message?.value ||
      node?.message?.value;
    if (typeof anyMsg === 'string' && anyMsg.trim()) {
      return {
        state: 'FAILED',
        status: 'PAYMENT_FAILED',
        message: anyMsg.trim(),
      };
    }
    if (node?.__typename === 'CLCSOpenWebView' || typeof node?.uri === 'string') {
      return {
        state: 'FAILED',
        status: 'PAYMENT_FAILED',
        message:
          'Pembayaran ditolak Netflix (kemungkinan saldo belum mencukupi atau metode bayar perlu diperbarui). Isi saldo terlebih dahulu lalu coba lagi.',
      };
    }
  }

  // Jika CLCSScreenUpdateTransition: cek teks layar baru (error saldo kurang vs sukses)
  if (update.__typename === 'CLCSScreenUpdateTransition' || update.screen) {
    const screenNodes: any[] = Array.isArray(update.screen?.componentTree?.nodes)
      ? update.screen.componentTree.nodes
      : [];
    const texts: string[] = [];
    for (const n of screenNodes) {
      if (n?.__typename === 'CLCSButton') continue;
      const t = extractNodeText(n);
      if (t && !texts.includes(t)) texts.push(t);
    }
    const combined = texts.join(' — ');
    if (
      combined &&
      /berhasil|terima kasih|thank you|payment.*success|keanggotaan.*aktif/i.test(combined) &&
      !/tidak berhasil|gagal|failed|tidak mencukupi|insufficient|ditolak|declined/i.test(combined)
    ) {
      return { state: 'SUCCESS', message: combined };
    }
    return {
      state: 'FAILED',
      status: 'PAYMENT_FAILED',
      message:
        combined ||
        'Pembayaran masih gagal. Pastikan saldo metode pembayaran mencukupi lalu coba lagi.',
    };
  }

  const effectTypes = effectNodes
    .map((n) => n?.__typename)
    .filter(Boolean)
    .join(', ');
  return {
    state: 'FAILED',
    status: 'PAYMENT_FAILED',
    message: `Pembayaran gagal diproses oleh Netflix (pastikan saldo mencukupi lalu coba lagi). [${effectTypes || update.__typename || 'effect'}]`,
  };
}

/**
 * Eksekusi klik tombol "Coba Lagi Pembayaran" via HTTP + polling CLCSPollForScreenUpdate hingga CLCSDismiss.
 */
export async function executeNetflixRetryPaymentHttp(
  cookieHeader: string,
  log: (msg: string) => void = () => {},
): Promise<NetflixRetryPaymentHttpResult> {
  let activeCookieHeader = cookieHeader;

  // Step 1: Ambil interstitial terbaru agar serverState & retryBlob selalu fresh
  log('[RetryPayHttp] Step 1: Fetch fresh payment failure interstitial');
  const info = await fetchNetflixPaymentRetryInfo(activeCookieHeader, log);
  if (!info.available || !info.serverState || !info.retryBlob) {
    return {
      ok: false,
      status: 'NOT_REQUIRED',
      message:
        'Tidak ada tagihan gagal bayar yang perlu dicoba ulang pada akun ini (kemungkinan pembayaran sudah berhasil).',
    };
  }

  const referer = info.referer || 'https://www.netflix.com/browse';

  // Step 2: Kirim CLCSSendFeedback (opsional telemetry sesuai Entry [2] HAR)
  if (info.feedbackJson) {
    try {
      const fbRes = await postRetryGql(
        activeCookieHeader,
        'CLCSSendFeedback',
        RETRY_PAY_PQ.sendFeedback,
        {
          inputFields: [],
          serverFeedback: info.feedbackJson,
        },
        referer,
        {
          appView: 'clcsInitialInterstitialView',
          action: 'clcsSendFeedback',
          appstate: 'foreground',
        },
        true,
      );
      activeCookieHeader = fbRes.cookieHeader;
    } catch (err: any) {
      log(`[RetryPayHttp] CLCSSendFeedback non-fatal warning: ${err?.message || err}`);
    }
  }

  // Step 3: Trigger CLCSScreenUpdate (Entry [3] HAR)
  log('[RetryPayHttp] Step 2: POST CLCSScreenUpdate (trigger RETRY_PAYMENT)');
  let currentRes: Awaited<ReturnType<typeof postRetryGql>>;
  try {
    currentRes = await postRetryGql(
      activeCookieHeader,
      'CLCSScreenUpdate',
      RETRY_PAY_PQ.screenUpdate,
      {
        format: 'HTML',
        imageFormat: 'PNG',
        serverState: info.serverState,
        inputFields: [],
        serverScreenUpdate: info.retryBlob,
      },
      referer,
      {
        appView: 'clcsInitialInterstitialView',
        action: 'Submitted',
        appstate: 'foreground',
      },
      true,
    );
    activeCookieHeader = currentRes.cookieHeader;
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal memicu Coba Lagi Pembayaran ke Netflix: ${err?.message || err}`,
    };
  }

  let outcome = inspectPollOrFinalResponse(currentRes);
  log(`[RetryPayHttp] Trigger outcome: ${outcome.state}`);

  // Step 4: Polling loop CLCSPollForScreenUpdate (Entries [4], [5], [6] HAR)
  const MAX_POLLS = 15;
  let polls = 0;

  while (outcome.state === 'POLL' && polls < MAX_POLLS) {
    polls += 1;
    const waitMs = Math.min(Math.max(outcome.intervalMs || 1000, 1000), 3000);
    await new Promise((resolve) => setTimeout(resolve, waitMs));

    log(`[RetryPayHttp] Poll #${polls}/${MAX_POLLS} (wait=${waitMs}ms)`);
    try {
      currentRes = await postRetryGql(
        activeCookieHeader,
        'CLCSScreenUpdate',
        RETRY_PAY_PQ.screenUpdate,
        {
          format: 'HTML',
          imageFormat: 'PNG',
          serverState: info.serverState,
          inputFields: [],
          serverScreenUpdate: outcome.pollBlob,
        },
        referer,
        {
          appView: 'clcsInitialInterstitialView',
          appstate: 'foreground',
        },
        true,
      );
      activeCookieHeader = currentRes.cookieHeader;
    } catch (err: any) {
      return {
        ok: false,
        status: 'ERROR',
        message: `Gagal mengecek status pembayaran (poll #${polls}): ${err?.message || err}`,
        polls,
      };
    }

    outcome = inspectPollOrFinalResponse(currentRes);
    log(`[RetryPayHttp] Poll #${polls} outcome: ${outcome.state}`);
  }

  if (outcome.state === 'SUCCESS') {
    return {
      ok: true,
      status: 'OK',
      message:
        outcome.message ||
        'Coba Lagi Pembayaran berhasil! Tagihan diterima oleh Netflix.',
      polls,
    };
  }

  if (outcome.state === 'POLL') {
    return {
      ok: false,
      status: 'TIMEOUT',
      message:
        'Netflix masih memproses pembayaran setelah 15x pengecekan. Klik Refresh beberapa saat lagi untuk memastikan statusnya.',
      polls,
    };
  }

  log(
    `[RetryPayHttp] Payment retry failed: ${outcome.status} | ${outcome.message} | raw=${currentRes.raw.slice(0, 500)}`,
  );
  return {
    ok: false,
    status: outcome.status,
    message: outcome.message,
    polls,
  };
}
