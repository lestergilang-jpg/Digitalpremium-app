export type PurchaseNotifMaskMode = 'INITIAL' | 'ASTERISK' | 'ANONYMOUS';

export interface PurchaseNotifConfig {
  enabled: boolean;
  includeMarketplace: boolean;
  maskMode: PurchaseNotifMaskMode;
  intervalSec: number;
}

export interface RecentPurchaseNotificationItem {
  id: string;
  display_name: string;
  source: string;
  item_type: 'VARIANT' | 'BUNDLE' | 'MARKETPLACE';
  product_name: string;
  variant_name: string;
  product_slug: string | null;
  variant_id: string | null;
  bundle_slug: string | null;
  is_flash_sale: boolean;
  remaining_stock: number | null;
  purchased_at: string;
}

function maskWordAsterisk(word: string): string {
  if (word.length <= 1) return '*';
  if (word.length === 2) return `${word[0]}*`;
  const stars = '*'.repeat(Math.min(4, word.length - 2));
  return `${word.slice(0, 2)}${stars}`;
}

export function maskBuyerName(
  rawName: string | null | undefined,
  mode: PurchaseNotifMaskMode = 'INITIAL',
  source = 'landing',
): string {
  const normalizedSource = String(source || 'landing').trim().toLowerCase();
  const fallbackName =
    normalizedSource === 'shopee'
      ? 'Pembeli Shopee'
      : normalizedSource !== 'landing' && normalizedSource
        ? `Pembeli ${normalizedSource.charAt(0).toUpperCase()}${normalizedSource.slice(1)}`
        : 'Pelanggan Baru';

  if (mode === 'ANONYMOUS') {
    if (normalizedSource === 'landing' || !normalizedSource) {
      return 'Pelanggan Terverifikasi';
    }
    return fallbackName;
  }

  let cleaned = String(rawName || '').trim();
  if (!cleaned || /^[-_.*]+$/.test(cleaned)) {
    return fallbackName;
  }

  // If buyer entered an email address as name, take local part and mask heavily.
  if (cleaned.includes('@')) {
    const local = cleaned.split('@')[0]?.replace(/[^a-zA-Z0-9]/g, '') || '';
    if (!local) return fallbackName;
    return `${local.slice(0, Math.min(3, local.length))}***`;
  }

  // Collapse multiple whitespace and strip sensitive punctuation.
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length === 0) {
    return fallbackName;
  }

  if (mode === 'ASTERISK') {
    return words.slice(0, 2).map(maskWordAsterisk).join(' ');
  }

  // INITIAL mode (default): "Gilang Pratama" -> "Gilang P.", single word -> masked/shortened cleanly.
  const first = words[0];
  if (words.length >= 2) {
    const secondInitial = words[1][0]?.toUpperCase();
    const safeFirst = first.length > 12 ? `${first.slice(0, 10)}..` : first;
    return secondInitial ? `${safeFirst} ${secondInitial}.` : safeFirst;
  }

  // Single-word handle (e.g. Shopee username "budi_9981" or "gilang")
  if (first.length <= 4) {
    return `${first[0]}***`;
  }
  return `${first.slice(0, 3)}***`;
}

export function parsePurchaseNotifConfig(
  settings: Record<string, string | undefined>,
): PurchaseNotifConfig {
  const enabled = settings.PURCHASE_NOTIF_ENABLED !== 'false';
  const includeMarketplace = settings.PURCHASE_NOTIF_INCLUDE_MARKETPLACE !== 'false';

  const rawMask = String(settings.PURCHASE_NOTIF_MASK_MODE || 'INITIAL').toUpperCase();
  const maskMode: PurchaseNotifMaskMode =
    rawMask === 'ASTERISK' || rawMask === 'ANONYMOUS' ? rawMask : 'INITIAL';

  const parsedInterval = Number.parseInt(
    String(settings.PURCHASE_NOTIF_INTERVAL_SEC || '15'),
    10,
  );
  const intervalSec = Number.isFinite(parsedInterval)
    ? Math.min(60, Math.max(8, parsedInterval))
    : 15;

  return {
    enabled,
    includeMarketplace,
    maskMode,
    intervalSec,
  };
}
