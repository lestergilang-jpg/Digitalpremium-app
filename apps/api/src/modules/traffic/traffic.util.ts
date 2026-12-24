const UUID_V4_OR_V7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BOT_UA_REGEX =
  /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|whatsapp|telegrambot|discordbot|twitterbot|linkedinbot|slackbot|headlesschrome|puppeteer|playwright|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake|curl|wget|python-requests|python-urllib|axios|node-fetch|postman|insomnia|java\/|go-http-client|ruby|php/i;

export type TrafficChannel =
  | 'TIKTOK'
  | 'INSTAGRAM'
  | 'GOOGLE'
  | 'WHATSAPP'
  | 'TELEGRAM'
  | 'DISCORD'
  | 'FACEBOOK'
  | 'TWITTER_X'
  | 'YOUTUBE'
  | 'SHORTLINK'
  | 'DIRECT'
  | 'REFERRAL';

export interface ParsedUserAgent {
  deviceType: 'mobile' | 'tablet' | 'desktop';
  osName: string;
  browserName: string;
  isInAppBrowser: boolean;
}

export interface DetectedTrafficSource {
  sourceChannel: TrafficChannel;
  referrerDomain: string | null;
  referrerUrl: string | null;
}

/** Validates UUID strings safely before persisting to PostgreSQL UUID columns. */
export function normalizeTrafficUuid(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return UUID_V4_OR_V7_REGEX.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** Filters automated crawlers, link-preview fetchers, and scripted probes. */
export function isBotUserAgent(userAgent?: string | null): boolean {
  const ua = (userAgent || '').trim();
  if (!ua) return true;
  return BOT_UA_REGEX.test(ua);
}

/** Extracts device type, OS, browser, and social WebView indicators from a User-Agent string. */
export function parseUserAgentInfo(userAgent?: string | null): ParsedUserAgent {
  const ua = (userAgent || '').trim();

  let osName = 'Other';
  if (/android/i.test(ua)) osName = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) osName = 'iOS';
  else if (/windows/i.test(ua)) osName = 'Windows';
  else if (/mac os x|macintosh/i.test(ua)) osName = 'macOS';
  else if (/linux/i.test(ua)) osName = 'Linux';

  let deviceType: 'mobile' | 'tablet' | 'desktop' = 'desktop';
  if (/ipad|tablet|playbook|silk/i.test(ua)) {
    deviceType = 'tablet';
  } else if (/mobi|iphone|ipod|android.*mobile/i.test(ua) || osName === 'Android' || osName === 'iOS') {
    deviceType = /ipad/i.test(ua) ? 'tablet' : 'mobile';
  }

  let browserName = 'Other';
  let isInAppBrowser = false;

  if (/bytelocale|musical_ly|tiktok/i.test(ua)) {
    browserName = 'TikTok WebView';
    isInAppBrowser = true;
  } else if (/instagram/i.test(ua)) {
    browserName = 'Instagram WebView';
    isInAppBrowser = true;
  } else if (/fban|fbav|fb_iab/i.test(ua)) {
    browserName = 'Facebook WebView';
    isInAppBrowser = true;
  } else if (/line\//i.test(ua)) {
    browserName = 'LINE WebView';
    isInAppBrowser = true;
  } else if (/edg/i.test(ua)) {
    browserName = 'Edge';
  } else if (/opr|opera/i.test(ua)) {
    browserName = 'Opera';
  } else if (/samsungbrowser/i.test(ua)) {
    browserName = 'Samsung Internet';
  } else if (/firefox|fxios/i.test(ua)) {
    browserName = 'Firefox';
  } else if (/chrome|crios/i.test(ua)) {
    browserName = 'Chrome';
  } else if (/safari/i.test(ua)) {
    browserName = 'Safari';
  }

  return {
    deviceType,
    osName,
    browserName,
    isInAppBrowser,
  };
}

function normalizeHost(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/^www\./, '').split(':')[0];
  return cleaned || null;
}

function extractDomainFromUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    return normalizeHost(parsed.hostname);
  } catch {
    return null;
  }
}

function matchChannelToken(token: string): TrafficChannel | null {
  const lower = token.toLowerCase();
  if (!lower) return null;
  if (lower.includes('tiktok') || lower === 'tt' || lower.includes('musical_ly')) {
    return 'TIKTOK';
  }
  if (lower.includes('instagram') || lower === 'ig' || lower === 'l.instagram.com') {
    return 'INSTAGRAM';
  }
  if (
    lower.includes('google') ||
    lower.includes('bing.') ||
    lower === 'bing' ||
    lower.includes('yahoo.') ||
    lower.includes('duckduckgo')
  ) {
    return 'GOOGLE';
  }
  if (lower.includes('whatsapp') || lower === 'wa' || lower === 'wa.me') {
    return 'WHATSAPP';
  }
  if (lower.includes('telegram') || lower === 't.me' || lower === 'tg') {
    return 'TELEGRAM';
  }
  if (lower.includes('discord')) {
    return 'DISCORD';
  }
  if (lower.includes('facebook') || lower.includes('fb.') || lower === 'fb' || lower.includes('threads.net')) {
    return 'FACEBOOK';
  }
  if (lower === 't.co' || lower === 'x.com' || lower.includes('twitter')) {
    return 'TWITTER_X';
  }
  if (lower.includes('youtube') || lower === 'youtu.be' || lower === 'yt') {
    return 'YOUTUBE';
  }
  if (lower.includes('shortlink') || lower === 'l') {
    return 'SHORTLINK';
  }
  return null;
}

/** Classifies a session's acquisition source using UTM parameters, referrer URL, and in-app UA fallback. */
export function detectTrafficSource(params: {
  utmSource?: string | null;
  referrer?: string | null;
  currentHost?: string | null;
  userAgent?: string | null;
  path?: string | null;
}): DetectedTrafficSource {
  const utm = (params.utmSource || '').trim().toLowerCase();
  const refDomain = extractDomainFromUrl(params.referrer);
  const currentHost = normalizeHost(params.currentHost);
  const isInternalReferrer = Boolean(
    refDomain &&
      currentHost &&
      (refDomain === currentHost ||
        refDomain.endsWith(`.${currentHost}`) ||
        currentHost.endsWith(`.${refDomain}`)),
  );

  const safeReferrerDomain = isInternalReferrer ? null : refDomain;
  const safeReferrerUrl =
    isInternalReferrer || !params.referrer
      ? null
      : params.referrer.trim().slice(0, 500);

  if (utm) {
    const utmChannel = matchChannelToken(utm);
    if (utmChannel) {
      return {
        sourceChannel: utmChannel,
        referrerDomain: safeReferrerDomain,
        referrerUrl: safeReferrerUrl,
      };
    }
    return {
      sourceChannel: 'REFERRAL',
      referrerDomain: safeReferrerDomain || utm.slice(0, 120),
      referrerUrl: safeReferrerUrl,
    };
  }

  if (safeReferrerDomain) {
    const refChannel = matchChannelToken(safeReferrerDomain);
    return {
      sourceChannel: refChannel || 'REFERRAL',
      referrerDomain: safeReferrerDomain,
      referrerUrl: safeReferrerUrl,
    };
  }

  // Fallback for in-app browsers that strip Referer headers (TikTok/IG/FB WebViews)
  const ua = (params.userAgent || '').toLowerCase();
  if (/tiktok|musical_ly|bytelocale/.test(ua)) {
    return { sourceChannel: 'TIKTOK', referrerDomain: null, referrerUrl: null };
  }
  if (/instagram/.test(ua)) {
    return { sourceChannel: 'INSTAGRAM', referrerDomain: null, referrerUrl: null };
  }
  if (/fban|fbav|fb_iab/.test(ua)) {
    return { sourceChannel: 'FACEBOOK', referrerDomain: null, referrerUrl: null };
  }

  if ((params.path || '').startsWith('/l/')) {
    return { sourceChannel: 'SHORTLINK', referrerDomain: null, referrerUrl: null };
  }

  return {
    sourceChannel: 'DIRECT',
    referrerDomain: null,
    referrerUrl: null,
  };
}

/** Sanitizes a URL path to avoid storing bloated query strings inside top-page aggregates. */
export function normalizeTrafficPath(rawPath?: string | null): string {
  const value = (rawPath || '/').trim();
  if (!value) return '/';
  const withoutQuery = value.split('?')[0].split('#')[0] || '/';
  const ensuredSlash = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  return ensuredSlash.slice(0, 250);
}

export function extractProductSlugFromPath(path: string): string | null {
  const match = path.match(/^\/product\/([^/?#]+)/i);
  return match?.[1] ? decodeURIComponent(match[1]).slice(0, 120) : null;
}

export function calcPercentageChange(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
}
