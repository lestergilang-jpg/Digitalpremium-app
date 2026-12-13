import * as crypto from 'node:crypto';

export const REFUND_SERVICE_FEE = 0.5;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const REFUND_PROMO_EXPIRY_DAYS = 30;

export function generateRefundPromoCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `RFD-${suffix}`;
}

export interface RefundInfoSummary {
  method: 'PROMO_CODE' | 'DANA';
  status: string;
  refund_amount: number;
  refunded_at: string;
  note?: string | null;
  promo_code_masked?: string | null;
  promo_initial_balance?: number | null;
  promo_remaining_balance?: number | null;
  promo_expires_at?: string | null;
  promo_is_active?: boolean | null;
}

export interface RefundCalculationInput {
  voucherCode: string;
  status: string;
  paymentStatus: string;
  productName: string;
  variantName: string;
  originalPrice: number;
  discountAmount?: number | null;
  transactionTotalPrice?: number | null;
  variantDurationMs: number;
  startedAt?: Date | string | null;
  expiredAt?: Date | string | null;
  now?: Date;
}

export interface RefundCalculationResult {
  voucher_code: string;
  status: string;
  payment_status: string;
  eligible: boolean;
  ineligible_reason: string | null;
  product_name: string;
  variant_name: string;
  purchase_price: number;
  original_price: number;
  discount_amount: number;
  total_duration_days: number;
  used_duration_days: number;
  remaining_duration_days: number;
  started_at: string | null;
  expired_at: string | null;
  service_fee: number;
  raw_refund: number;
  total_refund: number;
  formula_breakdown: {
    purchase_price: number;
    remaining_duration_days: number;
    total_duration_days: number;
    service_fee: number;
    expression: string;
  };
  refund_info?: RefundInfoSummary | null;
  calculated_at: string;
}

export function maskPromoCode(code: string): string {
  const trimmed = (code || '').trim();
  if (trimmed.length <= 6) {
    return trimmed;
  }
  const dashIdx = trimmed.indexOf('-');
  if (dashIdx > 0 && trimmed.length > dashIdx + 4) {
    const prefix = trimmed.slice(0, dashIdx + 1);
    const suffix = trimmed.slice(-4);
    return `${prefix}****${suffix}`;
  }
  return `${trimmed.slice(0, 2)}****${trimmed.slice(-3)}`;
}

export function verifyVoucherOwnership(
  verificationInput: string,
  buyerWhatsapp?: string | null,
  buyerEmail?: string | null,
  buyerName?: string | null,
): boolean {
  const rawInput = (verificationInput || '').trim();
  if (!rawInput) {
    return false;
  }

  const normalizedEmail = (buyerEmail || '').trim().toLowerCase();
  const hasRealEmail = normalizedEmail.length > 0 && normalizedEmail !== '-';
  if (hasRealEmail && rawInput.toLowerCase() === normalizedEmail) {
    return true;
  }

  const phoneDigits = (buyerWhatsapp || '').replace(/\D/g, '');
  const inputDigits = rawInput.replace(/\D/g, '');
  const hasRealPhone = phoneDigits.length >= 4;
  if (hasRealPhone && inputDigits.length >= 4) {
    if (phoneDigits.endsWith(inputDigits)) {
      return true;
    }
    const normalizeIndo = (d: string) =>
      d.startsWith('0') ? `62${d.slice(1)}` : d;
    if (normalizeIndo(phoneDigits) === normalizeIndo(inputDigits)) {
      return true;
    }
  }

  // Fallback only if voucher has neither valid email nor valid phone
  if (!hasRealEmail && !hasRealPhone) {
    const normalizedName = (buyerName || '').trim().toLowerCase();
    if (normalizedName && rawInput.toLowerCase() === normalizedName) {
      return true;
    }
  }

  return false;
}

function toValidDate(value?: Date | string | null): Date | null {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function calculateRefund(
  input: RefundCalculationInput,
): RefundCalculationResult {
  const nowDate = input.now ?? new Date();
  const originalPrice = Math.max(0, Number(input.originalPrice || 0));
  const discountAmount = Math.max(0, Number(input.discountAmount || 0));
  const txnPrice = Number(input.transactionTotalPrice || 0);
  const purchasePrice =
    txnPrice > 0 ? txnPrice : Math.max(0, originalPrice - discountAmount);

  const totalDurationMs = Math.max(0, Number(input.variantDurationMs || 0));
  const totalDurationDays = Math.max(1, Math.round(totalDurationMs / MS_PER_DAY));

  const startedAtDate = toValidDate(input.startedAt);
  const expiredAtDate = toValidDate(input.expiredAt);

  let remainingDurationDays = 0;
  let eligible = false;
  let ineligibleReason: string | null = null;

  const status = String(input.status || '').toUpperCase();
  const paymentStatus = String(input.paymentStatus || '').toUpperCase();

  if (status === 'REFUNDED') {
    ineligibleReason = 'Voucher ini sudah direfund sebelumnya.';
  }
  else if (status === 'PENDING' || paymentStatus !== 'PAID') {
    ineligibleReason = 'Pembayaran voucher belum selesai.';
  }
  else if (status === 'EXPIRED') {
    ineligibleReason = 'Voucher sudah kadaluarsa.';
  }
  else if (status === 'UNUSED') {
    ineligibleReason =
      'Voucher belum diredeem. Kalkulator refund hanya berlaku untuk voucher yang sudah digunakan.';
  }
  else if (status !== 'USED') {
    ineligibleReason = 'Status voucher tidak memenuhi syarat refund.';
  }
  else if (!expiredAtDate) {
    ineligibleReason = 'Data masa aktif layanan tidak ditemukan.';
  }
  else {
    const diffMs = expiredAtDate.getTime() - nowDate.getTime();
    if (diffMs <= 0) {
      remainingDurationDays = 0;
      ineligibleReason = 'Masa aktif layanan premium sudah habis.';
    }
    else {
      remainingDurationDays = Math.min(
        totalDurationDays,
        Math.ceil(diffMs / MS_PER_DAY),
      );
      eligible = true;
    }
  }

  const usedDurationDays =
    status === 'USED'
      ? Math.max(0, totalDurationDays - remainingDurationDays)
      : 0;

  const rawRefund = eligible
    ? ((purchasePrice * remainingDurationDays) / totalDurationDays)
      * REFUND_SERVICE_FEE
    : 0;
  const totalRefund = Math.floor(rawRefund);

  const formattedPrice = new Intl.NumberFormat('id-ID').format(purchasePrice);
  const expression = `${formattedPrice} × ${remainingDurationDays} ÷ ${totalDurationDays} × ${REFUND_SERVICE_FEE}`;

  return {
    voucher_code: input.voucherCode,
    status,
    payment_status: paymentStatus,
    eligible,
    ineligible_reason: ineligibleReason,
    product_name: input.productName,
    variant_name: input.variantName,
    purchase_price: purchasePrice,
    original_price: originalPrice,
    discount_amount: discountAmount,
    total_duration_days: totalDurationDays,
    used_duration_days: usedDurationDays,
    remaining_duration_days: remainingDurationDays,
    started_at: startedAtDate ? startedAtDate.toISOString() : null,
    expired_at: expiredAtDate ? expiredAtDate.toISOString() : null,
    service_fee: REFUND_SERVICE_FEE,
    raw_refund: rawRefund,
    total_refund: totalRefund,
    formula_breakdown: {
      purchase_price: purchasePrice,
      remaining_duration_days: remainingDurationDays,
      total_duration_days: totalDurationDays,
      service_fee: REFUND_SERVICE_FEE,
      expression,
    },
    calculated_at: nowDate.toISOString(),
  };
}
