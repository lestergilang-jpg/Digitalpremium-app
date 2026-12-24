import {
  calcPercentageChange,
  detectTrafficSource,
  extractProductSlugFromPath,
  isBotUserAgent,
  normalizeTrafficPath,
  normalizeTrafficUuid,
  parseUserAgentInfo,
} from './traffic.util';

describe('traffic.util', () => {
  it('filters common bots and empty user agents', () => {
    expect(isBotUserAgent('')).toBe(true);
    expect(isBotUserAgent('Googlebot/2.1 (+http://www.google.com/bot.html)')).toBe(true);
    expect(isBotUserAgent('curl/8.5.0')).toBe(true);
    expect(isBotUserAgent('WhatsApp/2.23.20 A')).toBe(true);
    expect(
      isBotUserAgent(
        'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(false);
  });

  it('detects TikTok, Instagram, Google, WhatsApp, and Direct channels while ignoring internal referrers', () => {
    expect(
      detectTrafficSource({
        utmSource: 'tiktok',
        currentHost: 'paytronik.digitalpremium.id',
      }).sourceChannel,
    ).toBe('TIKTOK');

    expect(
      detectTrafficSource({
        referrer: 'https://l.instagram.com/',
        currentHost: 'paytronik.digitalpremium.id',
      }).sourceChannel,
    ).toBe('INSTAGRAM');

    expect(
      detectTrafficSource({
        referrer: 'https://www.google.com/',
        currentHost: 'paytronik.digitalpremium.id',
      }).sourceChannel,
    ).toBe('GOOGLE');

    expect(
      detectTrafficSource({
        referrer: 'https://paytronik.digitalpremium.id/product',
        currentHost: 'paytronik.digitalpremium.id',
      }),
    ).toEqual({
      sourceChannel: 'DIRECT',
      referrerDomain: null,
      referrerUrl: null,
    });
  });

  it('parses device types, OS, browser, and in-app webviews cleanly', () => {
    const tiktokUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 musical_ly_34.1.0';
    expect(parseUserAgentInfo(tiktokUa)).toEqual({
      deviceType: 'mobile',
      osName: 'iOS',
      browserName: 'TikTok WebView',
      isInAppBrowser: true,
    });

    const desktopUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/129.0.0.0 Safari/537.36';
    expect(parseUserAgentInfo(desktopUa)).toEqual({
      deviceType: 'desktop',
      osName: 'Windows',
      browserName: 'Chrome',
      isInAppBrowser: false,
    });
  });

  it('normalizes UUIDs, paths, product slugs, and percentage changes safely', () => {
    expect(normalizeTrafficUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(
      '550e8400-e29b-41d4-a716-446655440000',
    );
    expect(normalizeTrafficUuid('not-a-uuid')).toBeNull();
    expect(normalizeTrafficPath('/product/netflix?utm_source=tiktok#top')).toBe('/product/netflix');
    expect(extractProductSlugFromPath('/product/netflix')).toBe('netflix');
    expect(calcPercentageChange(25, 0)).toBe(100);
    expect(calcPercentageChange(15, 10)).toBe(50);
  });
});
