import * as crypto from 'crypto';
import { encryptAleJwe } from './netflix-reset-http.helper';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

const APP_VERSION = process.env.NETFLIX_WEB_APP_VERSION || 'vf7eddfd4';
const HAWKINS_VERSION = process.env.NETFLIX_HAWKINS_VERSION || '6.1.1';

const PIN_PQ = {
  mfaNext:
    process.env.NETFLIX_PQ_MFA_FLOW || 'babf907e-fb1f-4064-985c-f0b4b3d1040b',
  clcsHook:
    process.env.NETFLIX_PQ_CLCS_HOOK_V2 || 'd3029e4f-3688-478b-b6b9-dde1e7d56980',
  clcsUpdate:
    process.env.NETFLIX_PQ_SCREEN_UPDATE || '2acce0b3-6b27-4c5c-b3e1-79d35192cc6a',
  ale:
    process.env.NETFLIX_PQ_ALE_PROVISION || '40fdbbd2-af28-4962-bb30-e0025648e2de',
  lockTemplate:
    process.env.NETFLIX_PQ_LOCK_TEMPLATE || 'd821963d-5bb5-43c7-a2d1-2cf7eab9f44e',
  clcsFeedback:
    process.env.NETFLIX_PQ_SEND_FEEDBACK || '079b2271-196b-4edd-b65c-e9439b22e305',
  updatePin:
    process.env.NETFLIX_PQ_UPDATE_PROFILE_PIN || 'd1528f2f-ed01-4dc1-b870-ee91bb2c3850',
  removePin:
    process.env.NETFLIX_PQ_REMOVE_PROFILE_PIN || 'f490f470-b47c-4788-98e0-b13dac06f611',
};

export interface NetflixPinHttpOptions {
  profileGuid: string;
  /** "" untuk hapus PIN, atau tepat 4 digit "0000"-"9999" untuk pasang/ganti PIN */
  pin: string;
  password?: string;
  requirePinToCreateProfiles?: boolean;
  waitForOtp?: () => Promise<string | null>;
  log?: (msg: string) => void;
}

export interface NetflixPinHttpResult {
  ok: boolean;
  status:
    | 'OK'
    | 'INVALID_PIN'
    | 'SESSION_EXPIRED'
    | 'WRONG_PASSWORD'
    | 'MFA_FAILED'
    | 'COOLDOWN'
    | 'RATE_LIMITED'
    | 'ERROR';
  message: string;
  mfaMethod?: 'passport_reused' | 'password' | 'otp_email';
  isPinLocked?: boolean;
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

async function postPinGql(
  cookieHeader: string,
  operationName: string,
  pqId: string,
  variables: Record<string, any>,
  referer: string,
  opts?: {
    aleToken?: string;
    clientContext?: Record<string, any>;
    includeClcsBucket?: boolean;
  },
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
    'x-netflix.request.client.context': JSON.stringify(
      opts?.clientContext || { appstate: 'foreground' },
    ),
    'x-netflix.request.id': crypto.randomUUID().replace(/-/g, ''),
    'x-netflix.request.originating.url': referer,
    'x-netflix.request.toplevel.uuid': crypto.randomUUID(),
    Cookie: cookieHeader,
  };
  if (opts?.aleToken) {
    headers['x-netflix.context.ale.token'] = opts.aleToken;
  }
  if (opts?.includeClcsBucket) {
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
    signal: AbortSignal.timeout(25000),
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

/**
 * Recursively find `requestScreenUpdate_serverScreenUpdate` inside a componentTree under a node whose `testId` contains `testIdSubstr`.
 */
function findBlobByTestId(node: any, testIdSubstr: string): string | null {
  let found: string | null = null;
  const walk = (obj: any, inheritedTestId = '') => {
    if (found || !obj) return;
    if (Array.isArray(obj)) {
      for (const item of obj) walk(item, inheritedTestId);
      return;
    }
    if (typeof obj === 'object') {
      const tid = typeof obj.testId === 'string' && obj.testId ? obj.testId : inheritedTestId;
      if (
        typeof obj.requestScreenUpdate_serverScreenUpdate === 'string' &&
        tid.includes(testIdSubstr)
      ) {
        found = obj.requestScreenUpdate_serverScreenUpdate;
        return;
      }
      for (const val of Object.values(obj)) {
        walk(val, tid);
      }
    }
  };
  walk(node);
  return found;
}

function findClcsErrorText(nodes: any[]): string | null {
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    const msg =
      n.inputPinCode_initialErrorMessage?.value ||
      n.pinEntry_initialErrorMessage?.value ||
      n.initialErrorMessage?.value ||
      n.errorMessage?.value ||
      n.showSystemAlert_message?.value ||
      n.banner_message?.value;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim();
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

async function provisionAleForPin(
  cookieHeader: string,
  referer: string,
): Promise<{
  ok: boolean;
  expired?: boolean;
  rateLimited?: boolean;
  aesKey?: Buffer;
  kid?: string;
  aleToken?: string;
  cookieHeader: string;
  error?: string;
}> {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const pubDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const pubB64u = pubDer.toString('base64url');

  const res = await postPinGql(
    cookieHeader,
    'AleProvision',
    PIN_PQ.ale,
    {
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
    referer,
  );

  if (res.status === 403 || res.status === 429) {
    return {
      ok: false,
      rateLimited: true,
      cookieHeader: res.cookieHeader,
      error: `HTTP ${res.status}`,
    };
  }
  if (res.status === 401) {
    return {
      ok: false,
      expired: true,
      cookieHeader: res.cookieHeader,
      error: 'HTTP 401',
    };
  }

  const kp = res.json?.data?.keyProvision;
  const wrappedkey: string | undefined = kp?.keyx?.data?.wrappedkey;
  const kid: string | undefined = kp?.keyx?.kid;
  const aleToken: string | undefined = kp?.token;

  if (!wrappedkey || !kid || !aleToken) {
    const errText = extractGqlErrorText(res.json) || res.raw.slice(0, 240);
    const isUnauth = /unauth|not logged|login/i.test(errText);
    return {
      ok: false,
      expired: isUnauth,
      cookieHeader: res.cookieHeader,
      error: `AleProvision gagal: ${errText}`,
    };
  }

  const aesKey = crypto.privateDecrypt(
    {
      key: privateKey,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    Buffer.from(wrappedkey, 'base64url'),
  );

  return {
    ok: true,
    aesKey,
    kid,
    aleToken,
    cookieHeader: res.cookieHeader,
  };
}

/**
 * Pasang / Ganti / Hapus PIN Profil Netflix via HTTP (Smart Dual-Factor MFA + Passport Reuse):
 *  - Step 1: GrowthGetNextNodeForMfaFlow -> jika sudah SET_PROFILE_LOCK, langsung eksekusi Step 6 (passport reuse!)
 *  - Step 2: CLCSHookV2 (initiateMfaFlow) -> ambil faktor PASSWORD & cadangan OTP_EMAIL
 *  - Step 3A (Utama): Faktor PASSWORD (AleProvision + JWE AES-128-GCM)
 *  - Step 3B (Fallback): Faktor OTP_EMAIL (tunggu 6 digit OTP dari GAS)
 *  - Step 4-5: ProfileLockTemplate + CLCSSendFeedback + cek ulang GrowthGetNextNodeForMfaFlow -> SET_PROFILE_LOCK
 *  - Step 6: UpdateProfileAccessPin (4 digit = pasang/ganti, "" = hapus)
 */
export async function updateNetflixProfilePinHttp(
  cookieHeader: string,
  options: NetflixPinHttpOptions,
): Promise<NetflixPinHttpResult> {
  const { profileGuid, password, waitForOtp } = options;
  const log = options.log || (() => {});
  const cleanPin = (options.pin ?? '').trim();

  if (!profileGuid) {
    return {
      ok: false,
      status: 'ERROR',
      message: 'GUID profil tidak valid.',
    };
  }

  if (cleanPin !== '' && !/^\d{4}$/.test(cleanPin)) {
    return {
      ok: false,
      status: 'INVALID_PIN',
      message: 'PIN profil harus tepat 4 digit angka, atau kosongkan untuk menghapus PIN.',
    };
  }

  const isDelete = cleanPin === '';
  const growthActionName = isDelete ? 'DELETE_PROFILE_LOCK' : 'EDIT_PROFILE_LOCK';
  const expectedPassportNode = isDelete ? 'DELETE_PROFILE_LOCK' : 'SET_PROFILE_LOCK';
  const lockUrl = `https://www.netflix.com/settings/lock/${profileGuid}`;
  const targetPostMfaUrl = isDelete
    ? `https://www.netflix.com/settings/lock/${profileGuid}?deletePin=true`
    : `https://www.netflix.com/settings/lock/pinentry/${profileGuid}`;
  let activeCookieHeader = cookieHeader;

  const checkNextNode = async (referer: string) => {
    const res = await postPinGql(
      activeCookieHeader,
      'GrowthGetNextNodeForMfaFlow',
      PIN_PQ.mfaNext,
      {
        currentNode: 'MANAGE_PROFILE_LOCK',
        growthActionName,
        sessionId: '',
      },
      referer,
    );
    activeCookieHeader = res.cookieHeader;
    return res;
  };

  // Step 1: Cek apakah passport MFA sudah aktif (SET_PROFILE_LOCK / DELETE_PROFILE_LOCK)
  log(
    `[PinHttp] Step 1: GrowthGetNextNodeForMfaFlow (guid=${profileGuid.slice(0, 8)}..., action=${growthActionName})`,
  );
  let step1Res: Awaited<ReturnType<typeof postPinGql>>;
  try {
    step1Res = await checkNextNode(lockUrl);
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal menghubungi Netflix (Step 1): ${err?.message || err}`,
    };
  }

  if (step1Res.status === 403 || step1Res.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi akses sementara (HTTP ${step1Res.status}). Coba lagi nanti.`,
    };
  }

  const step1Err = extractGqlErrorText(step1Res.json);
  if (step1Err) {
    if (/unauth|login|session|not logged/i.test(step1Err)) {
      return {
        ok: false,
        status: 'SESSION_EXPIRED',
        message: `Cookie sesi Netflix kedaluwarsa (${step1Err}). Silakan Import Cookies baru.`,
      };
    }
    return {
      ok: false,
      status: 'ERROR',
      message: `Netflix menolak cek MFA: ${step1Err}`,
    };
  }

  let currentNode: string =
    step1Res.json?.data?.growthGetNextNodeForMfaFlow?.userJourneyNodeName || '';
  log(`[PinHttp] Step 1 node: ${currentNode || 'unknown'}`);

  let mfaMethod: 'passport_reused' | 'password' | 'otp_email' = 'passport_reused';
  let lastMfaState: string | undefined;
  let lastMfaRendition: string | undefined;

  if (currentNode !== expectedPassportNode) {
    const callMfaHook = async () => {
      const hookRes = await postPinGql(
        activeCookieHeader,
        'CLCSHookV2',
        PIN_PQ.clcsHook,
        {
          flowName: 'initiateMfaFlow',
          parameters: [
            { name: 'inputUserJourneyNode', value: { stringValue: 'MANAGE_PROFILE_LOCK' } },
            { name: 'growthAction', value: { stringValue: growthActionName } },
            { name: 'guid', value: { stringValue: profileGuid } },
            { name: 'presentation', value: { stringValue: 'EMBEDDED' } },
          ],
        },
        lockUrl,
        { includeClcsBucket: true },
      );
      activeCookieHeader = hookRes.cookieHeader;
      const screen =
        hookRes.json?.data?.clcsHookV2?.result?.screen ||
        hookRes.json?.data?.clcsHookV2?.screen;
      return {
        hookRes,
        screen,
        serverState: screen?.serverState as string | undefined,
        pwdBlob: screen?.componentTree
          ? findBlobByTestId(screen.componentTree, 'PASSWORD')
          : null,
        otpEmailBlob: screen?.componentTree
          ? findBlobByTestId(screen.componentTree, 'OTP_EMAIL')
          : null,
      };
    };

    // Step 2: CLCSHookV2 initiateMfaFlow
    log('[PinHttp] Step 2: CLCSHookV2 (initiateMfaFlow)');
    let hookData = await callMfaHook();
    if (hookData.hookRes.status === 403 || hookData.hookRes.status === 429) {
      return {
        ok: false,
        status: 'RATE_LIMITED',
        message: `Netflix membatasi akses (HTTP ${hookData.hookRes.status}).`,
      };
    }

    if (!hookData.serverState) {
      const hookErr = extractGqlErrorText(hookData.hookRes.json);
      if (hookErr && /unauth|login|session/i.test(hookErr)) {
        return {
          ok: false,
          status: 'SESSION_EXPIRED',
          message: 'Cookie sesi Netflix sudah kedaluwarsa. Silakan Import Cookies baru.',
        };
      }
      log(`[PinHttp] Step 2 missing screen/serverState: ${hookData.hookRes.raw.slice(0, 400)}`);
      return {
        ok: false,
        status: 'MFA_FAILED',
        message: 'Netflix tidak menampilkan layar verifikasi MFA.',
      };
    }

    log(
      `[PinHttp] Step 2 OK: hasPasswordOption=${Boolean(hookData.pwdBlob)}, hasOtpEmailOption=${Boolean(hookData.otpEmailBlob)}`,
    );

    let mfaPassed = false;
    let passwordFailureReason = '';
    let shouldTryOtpFallback = false;

    // Step 3A: Jalur Utama — Faktor PASSWORD (ALE/JWE)
    if (password && hookData.pwdBlob) {
      log('[PinHttp] Step 3A: Mencoba MFA faktor PASSWORD (ALE/JWE)...');
      const pwdScreenRes = await postPinGql(
        activeCookieHeader,
        'CLCSScreenUpdate',
        PIN_PQ.clcsUpdate,
        {
          format: 'HTML',
          imageFormat: 'PNG',
          locale: 'id-ID',
          serverState: hookData.serverState,
          inputFields: [],
          serverScreenUpdate: hookData.pwdBlob,
        },
        lockUrl,
        {
          clientContext: {
            appView: 'mfaSelectFactor',
            action: 'Submitted',
            appstate: 'foreground',
          },
          includeClcsBucket: true,
        },
      );
      activeCookieHeader = pwdScreenRes.cookieHeader;

      const pwdScreen =
        pwdScreenRes.json?.data?.result?.screen ||
        pwdScreenRes.json?.data?.clcsScreenUpdate?.screen;
      const state2: string | undefined = pwdScreen?.serverState;
      const rendition2: string | undefined = pwdScreen?.renditionId;
      const submitBlob = pwdScreen?.componentTree
        ? findBlobByTestId(pwdScreen.componentTree, 'collect-input-submit-cta')
        : null;

      if (!state2 || !submitBlob) {
        log(`[PinHttp] Step 3A gagal memuat layar password: ${pwdScreenRes.raw.slice(0, 400)}`);
        passwordFailureReason = 'Gagal membuka layar konfirmasi sandi Netflix.';
        shouldTryOtpFallback = true;
      } else {
        // Step 3A.2: AleProvision
        const ale = await provisionAleForPin(activeCookieHeader, lockUrl);
        activeCookieHeader = ale.cookieHeader;
        if (!ale.ok || !ale.aesKey || !ale.kid || !ale.aleToken) {
          if (ale.expired) {
            return {
              ok: false,
              status: 'SESSION_EXPIRED',
              message: 'Cookie sesi Netflix kedaluwarsa saat AleProvision.',
            };
          }
          if (ale.rateLimited) {
            return {
              ok: false,
              status: 'RATE_LIMITED',
              message: 'Netflix membatasi permintaan sementara (AleProvision rate limit).',
            };
          }
          passwordFailureReason = ale.error || 'AleProvision gagal.';
          shouldTryOtpFallback = true;
        } else {
          // Step 3A.3: Encrypt password -> JWE -> Submit challengePassword (+ x-netflix.context.ale.token)
          const jwe = encryptAleJwe(ale.aesKey, ale.kid, password);
          log('[PinHttp] Step 3A: Mengirim challengePassword terenkripsi (JWE)...');
          const submitPwdRes = await postPinGql(
            activeCookieHeader,
            'CLCSScreenUpdate',
            PIN_PQ.clcsUpdate,
            {
              format: 'HTML',
              imageFormat: 'PNG',
              locale: 'id-ID',
              serverState: state2,
              inputFields: [
                {
                  name: 'challengePassword',
                  value: { encryptedStringValue: jwe },
                },
              ],
              serverScreenUpdate: submitBlob,
            },
            lockUrl,
            {
              aleToken: ale.aleToken,
              clientContext: {
                appView: 'CollectPasswordInput',
                action: 'Submitted',
                appstate: 'foreground',
              },
              includeClcsBucket: true,
            },
          );
          activeCookieHeader = submitPwdRes.cookieHeader;

          const submitRawLower = submitPwdRes.raw.toLowerCase();
          const resultObj =
            submitPwdRes.json?.data?.result ?? submitPwdRes.json?.data?.clcsScreenUpdate;
          const resultNodes: any[] = Array.isArray(
            resultObj?.screen?.componentTree?.nodes,
          )
            ? resultObj.screen.componentTree.nodes
            : [];
          const errText = findClcsErrorText(resultNodes);
          const isCooldownError =
            /sepertinya terjadi masalah|coba lagi nanti|something went wrong|try again later|tidak dapat menyelesaikan/i.test(
              `${errText || ''} ${submitRawLower}`,
            );
          const isWrongPwd =
            /sandi tersebut salah|incorrect password|wrong password|password is incorrect/i.test(
              `${errText || ''} ${submitRawLower}`,
            );

          log(
            `[PinHttp] Step 3A submit resp: HTTP ${submitPwdRes.status}, hasPinentry=${submitRawLower.includes('pinentry')}, isWrongPwd=${isWrongPwd}, isCooldown=${isCooldownError}, err=${errText || '-'}`,
          );

          if (isCooldownError && !isWrongPwd) {
            return {
              ok: false,
              status: 'COOLDOWN',
              message:
                'Netflix sedang membatasi MFA sementara pada akun ini (cooldown). Tunggu beberapa menit sebelum mencoba lagi.',
            };
          }

          if (isWrongPwd) {
            passwordFailureReason = 'Sandi akun di database tidak cocok dengan Netflix.';
            shouldTryOtpFallback = true;
          } else {
            mfaPassed = true;
            mfaMethod = 'password';
            lastMfaState = state2;
            lastMfaRendition = rendition2;
          }
        }
      }
    } else {
      passwordFailureReason = !password
        ? 'Sandi akun tidak tersedia di DB.'
        : 'Opsi MFA Password tidak tersedia pada akun ini.';
      shouldTryOtpFallback = true;
    }

    // Step 3B: Fallback Otomatis — Faktor OTP_EMAIL (GAS)
    if (!mfaPassed && shouldTryOtpFallback) {
      if (!waitForOtp) {
        return {
          ok: false,
          status: 'WRONG_PASSWORD',
          message: `${passwordFailureReason} Listener OTP email tidak tersedia.`,
        };
      }

      log(`[PinHttp] Step 3B: Fallback ke MFA OTP Email GAS (${passwordFailureReason})`);
      // Refresh hook state agar serverState fresh jika tadi sudah terpakai untuk PASSWORD
      if (password && hookData.pwdBlob) {
        hookData = await callMfaHook();
      }

      if (!hookData.serverState || !hookData.otpEmailBlob) {
        return {
          ok: false,
          status: 'WRONG_PASSWORD',
          message: `${passwordFailureReason} Opsi fallback OTP Email juga tidak tersedia di Netflix.`,
        };
      }

      const sendOtpRes = await postPinGql(
        activeCookieHeader,
        'CLCSScreenUpdate',
        PIN_PQ.clcsUpdate,
        {
          format: 'HTML',
          imageFormat: 'PNG',
          locale: 'id-ID',
          serverState: hookData.serverState,
          inputFields: [],
          serverScreenUpdate: hookData.otpEmailBlob,
        },
        lockUrl,
        {
          clientContext: {
            appView: 'mfaSelectFactor',
            action: 'Submitted',
            appstate: 'foreground',
          },
          includeClcsBucket: true,
        },
      );
      activeCookieHeader = sendOtpRes.cookieHeader;

      const otpScreen =
        sendOtpRes.json?.data?.result?.screen ||
        sendOtpRes.json?.data?.clcsScreenUpdate?.screen;
      const otpState: string | undefined = otpScreen?.serverState;
      const otpRendition: string | undefined = otpScreen?.renditionId;
      const otpSubmitBlob = otpScreen?.componentTree
        ? findBlobByTestId(otpScreen.componentTree, 'collect-input-submit-cta')
        : null;

      if (!otpState || !otpSubmitBlob) {
        log(`[PinHttp] Step 3B gagal membuka layar input OTP: ${sendOtpRes.raw.slice(0, 400)}`);
        return {
          ok: false,
          status: 'MFA_FAILED',
          message: `${passwordFailureReason} Gagal memicu pengiriman OTP email Netflix.`,
        };
      }

      log('[PinHttp] Step 3B: OTP Email diminta! Menunggu kode 6 digit dari GAS...');
      const otpCode = await waitForOtp();
      if (!otpCode) {
        return {
          ok: false,
          status: 'MFA_FAILED',
          message: `${passwordFailureReason} Kode OTP verifikasi tidak masuk dari email GAS dalam batas waktu tunggu.`,
        };
      }

      log(`[PinHttp] Step 3B: Mengirim challengeOtp (${otpCode.slice(0, 2)}****)...`);
      const verifyOtpRes = await postPinGql(
        activeCookieHeader,
        'CLCSScreenUpdate',
        PIN_PQ.clcsUpdate,
        {
          format: 'HTML',
          imageFormat: 'PNG',
          locale: 'id-ID',
          serverState: otpState,
          inputFields: [
            {
              name: 'challengeOtp',
              value: { stringValue: otpCode.trim() },
            },
          ],
          serverScreenUpdate: otpSubmitBlob,
        },
        lockUrl,
        {
          clientContext: {
            appView: 'CollectOtpInput',
            action: 'Submitted',
            appstate: 'foreground',
          },
          includeClcsBucket: true,
        },
      );
      activeCookieHeader = verifyOtpRes.cookieHeader;

      const otpVerifyObj =
        verifyOtpRes.json?.data?.result ?? verifyOtpRes.json?.data?.clcsScreenUpdate;
      const otpVerifyNodes: any[] = Array.isArray(
        otpVerifyObj?.screen?.componentTree?.nodes,
      )
        ? otpVerifyObj.screen.componentTree.nodes
        : [];
      const otpErr = findClcsErrorText(otpVerifyNodes);
      if (otpErr) {
        return {
          ok: false,
          status: 'MFA_FAILED',
          message: `Verifikasi OTP email ditolak Netflix: ${otpErr}`,
        };
      }

      mfaPassed = true;
      mfaMethod = 'otp_email';
      lastMfaState = otpState;
      lastMfaRendition = otpRendition;
    }

    // Step 4: ProfileLockTemplate
    log('[PinHttp] Step 4: ProfileLockTemplate + CLCSSendFeedback');
    try {
      const tplRes = await postPinGql(
        activeCookieHeader,
        'ProfileLockTemplate',
        PIN_PQ.lockTemplate,
        {},
        targetPostMfaUrl,
      );
      activeCookieHeader = tplRes.cookieHeader;
    } catch (err: any) {
      log(`[PinHttp] ProfileLockTemplate non-fatal warning: ${err?.message || err}`);
    }

    // Step 5: CLCSSendFeedback (inAppNavigation)
    if (lastMfaState && lastMfaRendition) {
      const navPath = isDelete
        ? `/settings/lock/${profileGuid}?deletePin=true`
        : `/settings/lock/pinentry/${profileGuid}`;
      try {
        const fbRes = await postPinGql(
          activeCookieHeader,
          'CLCSSendFeedback',
          PIN_PQ.clcsFeedback,
          {
            inputFields: [],
            serverFeedback: JSON.stringify({
              name: 'system.inAppNavigation',
              metadata: {
                loggingCommand: `Navigating to ${navPath}`,
                renditionId: lastMfaRendition,
              },
            }),
            serverState: lastMfaState,
          },
          targetPostMfaUrl,
        );
        activeCookieHeader = fbRes.cookieHeader;
      } catch (err: any) {
        log(`[PinHttp] CLCSSendFeedback non-fatal warning: ${err?.message || err}`);
      }
    }

    // Verify passport granted (for SET_PROFILE_LOCK; for DELETE_PROFILE_LOCK HAR calls RemoveProfileAccessPin directly)
    if (!isDelete) {
      const verifyPassportRes = await checkNextNode(targetPostMfaUrl);
      currentNode =
        verifyPassportRes.json?.data?.growthGetNextNodeForMfaFlow?.userJourneyNodeName || '';
      log(`[PinHttp] Step 5 passport check: node=${currentNode || 'unknown'}`);

      if (currentNode !== expectedPassportNode) {
        log(`[PinHttp] Passport belum didapat: ${verifyPassportRes.raw.slice(0, 350)}`);
        return {
          ok: false,
          status: 'MFA_FAILED',
          message: `Verifikasi MFA belum menghasilkan izin ubah PIN (node: ${currentNode || 'unknown'}).`,
        };
      }
    }
  }

  // Step 6: RemoveProfileAccessPin (hapus) atau UpdateProfileAccessPin (pasang/ganti 4 digit)
  const opName = isDelete ? 'RemoveProfileAccessPin' : 'UpdateProfileAccessPin';
  const opPq = isDelete ? PIN_PQ.removePin : PIN_PQ.updatePin;
  const opVars = isDelete
    ? { profileGuid }
    : {
        profileGuid,
        profilePin: cleanPin,
        requirePinToCreateProfiles: Boolean(options.requirePinToCreateProfiles),
      };

  log(
    `[PinHttp] Step 6: ${opName} (guid=${profileGuid.slice(0, 8)}..., pin=${isDelete ? '<HAPUS>' : '****'}, mfa=${mfaMethod})`,
  );
  let pinRes: Awaited<ReturnType<typeof postPinGql>>;
  try {
    pinRes = await postPinGql(
      activeCookieHeader,
      opName,
      opPq,
      opVars,
      targetPostMfaUrl,
    );
  } catch (err: any) {
    return {
      ok: false,
      status: 'ERROR',
      message: `Gagal menyimpan PIN ke Netflix: ${err?.message || err}`,
    };
  }

  if (pinRes.status === 403 || pinRes.status === 429) {
    return {
      ok: false,
      status: 'RATE_LIMITED',
      message: `Netflix membatasi permintaan simpan PIN (HTTP ${pinRes.status}).`,
    };
  }

  const gqlErr = extractGqlErrorText(pinRes.json);
  const mutationResult = isDelete
    ? pinRes.json?.data?.growthRemoveProfilePin
    : pinRes.json?.data?.growthSetProfilePin;
  const mutationTypename: string = mutationResult?.__typename || '';
  const mutationErrorCode: string = mutationResult?.errorCode || '';
  const mutationErrorMsg: string = mutationResult?.errorMessage || '';

  log(
    `[PinHttp] Step 6 result: HTTP ${pinRes.status}, typename=${mutationTypename || '-'}, node=${mutationResult?.userJourneyNodeName || '-'}, errCode=${mutationErrorCode || '-'}, gqlErr=${gqlErr || '-'}`,
  );

  if (
    gqlErr ||
    !mutationResult ||
    mutationTypename === 'GrowthMutationError' ||
    mutationErrorCode === 'PERMISSION_DENIED' ||
    Boolean(mutationErrorCode)
  ) {
    log(`[PinHttp] Step 6 failed raw: ${pinRes.raw.slice(0, 400)}`);
    return {
      ok: false,
      status: 'ERROR',
      message:
        mutationErrorMsg ||
        gqlErr ||
        `Netflix menolak perubahan PIN (${mutationErrorCode || mutationTypename || 'error'}).`,
    };
  }

  const isPinLocked = cleanPin.length === 4;
  const methodLabel =
    mfaMethod === 'passport_reused'
      ? 'Passport Aktif'
      : mfaMethod === 'password'
        ? 'MFA Password'
        : 'MFA OTP Email';

  return {
    ok: true,
    status: 'OK',
    mfaMethod,
    isPinLocked,
    message: isPinLocked
      ? `PIN profil berhasil disimpan (${cleanPin}) via ${methodLabel}!`
      : `PIN profil berhasil dihapus via ${methodLabel}!`,
  };
}
