import * as crypto from 'node:crypto';

export interface AffiliateConfig {
  enabled: boolean;
  first_order_percent: number;
  repeat_order_percent: number;
  max_commission_points: number;
  min_order_amount: number;
  point_duration_days: number | null;
  referee_bonus_points: number;
  referee_bonus_duration_days: number | null;
  allow_custom_code_once: boolean;
}

export const DEFAULT_AFFILIATE_CONFIG: AffiliateConfig = {
  enabled: true,
  first_order_percent: 5,
  repeat_order_percent: 0,
  max_commission_points: 5000,
  min_order_amount: 5000,
  point_duration_days: 30,
  referee_bonus_points: 500,
  referee_bonus_duration_days: 7,
  allow_custom_code_once: true,
};

const REFERRAL_CODE_REGEX = /^[A-Z0-9_-]{4,16}$/;

export function parseAffiliateConfig(raw?: string | null): AffiliateConfig {
  if (!raw) return { ...DEFAULT_AFFILIATE_CONFIG };
  try {
    const parsed = JSON.parse(raw);
    const num = (v: any, def: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
    };
    const nullableDuration = (v: any, def: number | null) => {
      if (v === null || v === '' || v === 0 || v === '0') return null;
      const n = Math.round(Number(v));
      return Number.isFinite(n) && n > 0 ? Math.min(365, n) : def;
    };
    return {
      enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : DEFAULT_AFFILIATE_CONFIG.enabled,
      first_order_percent: num(parsed.first_order_percent, DEFAULT_AFFILIATE_CONFIG.first_order_percent, 0, 50),
      repeat_order_percent: num(parsed.repeat_order_percent, DEFAULT_AFFILIATE_CONFIG.repeat_order_percent, 0, 50),
      max_commission_points: Math.round(num(parsed.max_commission_points, DEFAULT_AFFILIATE_CONFIG.max_commission_points, 0, 1000000)),
      min_order_amount: Math.round(num(parsed.min_order_amount, DEFAULT_AFFILIATE_CONFIG.min_order_amount, 0, 10000000)),
      point_duration_days: parsed.point_duration_days === undefined
        ? DEFAULT_AFFILIATE_CONFIG.point_duration_days
        : nullableDuration(parsed.point_duration_days, DEFAULT_AFFILIATE_CONFIG.point_duration_days),
      referee_bonus_points: Math.round(num(parsed.referee_bonus_points, DEFAULT_AFFILIATE_CONFIG.referee_bonus_points, 0, 100000)),
      referee_bonus_duration_days: parsed.referee_bonus_duration_days === undefined
        ? DEFAULT_AFFILIATE_CONFIG.referee_bonus_duration_days
        : nullableDuration(parsed.referee_bonus_duration_days, DEFAULT_AFFILIATE_CONFIG.referee_bonus_duration_days),
      allow_custom_code_once:
        parsed.allow_custom_code_once !== undefined
          ? Boolean(parsed.allow_custom_code_once)
          : DEFAULT_AFFILIATE_CONFIG.allow_custom_code_once,
    };
  } catch {
    return { ...DEFAULT_AFFILIATE_CONFIG };
  }
}

export function normalizeReferralCode(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  return REFERRAL_CODE_REGEX.test(cleaned) ? cleaned : null;
}

export function generateDefaultReferralCode(prefix = 'DP'): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${token}`;
}

export function normalizeWhatsappForCompare(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return `62${digits}`;
}

export function maskEmailForAffiliate(email?: string | null): string {
  const trimmed = String(email || '').trim();
  const [local, domain] = trimmed.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

export function computeAffiliateCommission(params: {
  cashPaidAmount: number;
  isFirstOrder: boolean;
  config: AffiliateConfig;
}): { percent: number; points: number } {
  const cash = Math.max(0, Math.round(Number(params.cashPaidAmount || 0)));
  if (!params.config.enabled || cash <= 0 || cash < params.config.min_order_amount) {
    return { percent: 0, points: 0 };
  }
  const rate = params.isFirstOrder
    ? params.config.first_order_percent
    : params.config.repeat_order_percent;
  if (rate <= 0) {
    return { percent: 0, points: 0 };
  }
  const rawPoints = Math.floor((cash * rate) / 100);
  const cappedPoints =
    params.config.max_commission_points > 0
      ? Math.min(rawPoints, params.config.max_commission_points)
      : rawPoints;
  return {
    percent: rate,
    points: Math.max(0, cappedPoints),
  };
}

export function checkAffiliateFraud(params: {
  referrerId: string;
  referrerEmail?: string | null;
  referrerWhatsapp?: string | null;
  buyerCustomerId?: string | null;
  buyerEmail?: string | null;
  buyerWhatsapp?: string | null;
  referrerHasVisitorOverlap?: boolean;
}): { allowed: boolean; reason: string | null } {
  if (params.buyerCustomerId && params.buyerCustomerId === params.referrerId) {
    return { allowed: false, reason: 'SELF_REFERRAL_ACCOUNT' };
  }
  const refEmail = String(params.referrerEmail || '').trim().toLowerCase();
  const buyEmail = String(params.buyerEmail || '').trim().toLowerCase();
  if (refEmail && buyEmail && refEmail === buyEmail) {
    return { allowed: false, reason: 'SELF_REFERRAL_EMAIL' };
  }
  const refWa = normalizeWhatsappForCompare(params.referrerWhatsapp);
  const buyWa = normalizeWhatsappForCompare(params.buyerWhatsapp);
  if (refWa && buyWa && refWa === buyWa) {
    return { allowed: false, reason: 'SAME_WHATSAPP_NUMBER' };
  }
  if (params.referrerHasVisitorOverlap) {
    return { allowed: false, reason: 'SAME_DEVICE_VISITOR' };
  }
  return { allowed: true, reason: null };
}
