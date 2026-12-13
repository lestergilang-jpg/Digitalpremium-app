import {
  calculateRefund,
  maskPromoCode,
  MS_PER_DAY,
  REFUND_SERVICE_FEE,
  verifyVoucherOwnership,
} from './refund-calculator.util';

describe('calculateRefund', () => {
  const fixedNow = new Date('2026-12-13T10:00:00.000Z');

  it('calculates refund accurately for active USED voucher with fixed 0.5 service fee', () => {
    const result = calculateRefund({
      voucherCode: 'VC-CAPCUT01',
      status: 'USED',
      paymentStatus: 'PAID',
      productName: 'CapCut Pro',
      variantName: '1 Bulan',
      originalPrice: 17000,
      transactionTotalPrice: 17000,
      variantDurationMs: 30 * MS_PER_DAY,
      startedAt: new Date(fixedNow.getTime() - 10 * MS_PER_DAY),
      expiredAt: new Date(fixedNow.getTime() + 20 * MS_PER_DAY),
      now: fixedNow,
    });

    expect(result.eligible).toBe(true);
    expect(result.ineligible_reason).toBeNull();
    expect(result.service_fee).toBe(REFUND_SERVICE_FEE);
    expect(result.total_duration_days).toBe(30);
    expect(result.remaining_duration_days).toBe(20);
    expect(result.used_duration_days).toBe(10);
    // 17000 * 20 / 30 * 0.5 = 5666.666... -> floor = 5666
    expect(result.total_refund).toBe(5666);
  });

  it('rounds remaining duration UP (Math.ceil) for fractional remaining days', () => {
    const nineteenDaysTwoHoursMs = 19 * MS_PER_DAY + 2 * 60 * 60 * 1000;
    const result = calculateRefund({
      voucherCode: 'VC-CEIL01',
      status: 'USED',
      paymentStatus: 'PAID',
      productName: 'CapCut Pro',
      variantName: '1 Bulan',
      originalPrice: 30000,
      transactionTotalPrice: 30000,
      variantDurationMs: 30 * MS_PER_DAY,
      expiredAt: new Date(fixedNow.getTime() + nineteenDaysTwoHoursMs),
      now: fixedNow,
    });

    expect(result.eligible).toBe(true);
    expect(result.remaining_duration_days).toBe(20);
    // 30000 * 20 / 30 * 0.5 = 10000
    expect(result.total_refund).toBe(10000);
  });

  it('caps remaining duration at total duration days', () => {
    const result = calculateRefund({
      voucherCode: 'VC-CAP01',
      status: 'USED',
      paymentStatus: 'PAID',
      productName: 'CapCut Pro',
      variantName: '1 Minggu',
      originalPrice: 10000,
      transactionTotalPrice: 10000,
      variantDurationMs: 7 * MS_PER_DAY,
      expiredAt: new Date(fixedNow.getTime() + 9 * MS_PER_DAY),
      now: fixedNow,
    });

    expect(result.eligible).toBe(true);
    expect(result.total_duration_days).toBe(7);
    expect(result.remaining_duration_days).toBe(7);
    expect(result.total_refund).toBe(5000);
  });

  it('falls back to originalPrice minus discountAmount when transactionTotalPrice is absent', () => {
    const result = calculateRefund({
      voucherCode: 'VC-PROMO01',
      status: 'USED',
      paymentStatus: 'PAID',
      productName: 'Netflix',
      variantName: '1 Bulan',
      originalPrice: 35000,
      discountAmount: 5000,
      transactionTotalPrice: null,
      variantDurationMs: 30 * MS_PER_DAY,
      expiredAt: new Date(fixedNow.getTime() + 15 * MS_PER_DAY),
      now: fixedNow,
    });

    expect(result.purchase_price).toBe(30000);
    // 30000 * 15 / 30 * 0.5 = 7500
    expect(result.total_refund).toBe(7500);
  });

  it('rejects UNUSED voucher since refund calculator only applies to USED vouchers', () => {
    const result = calculateRefund({
      voucherCode: 'VC-UNUSED01',
      status: 'UNUSED',
      paymentStatus: 'PAID',
      productName: 'CapCut Pro',
      variantName: '1 Minggu',
      originalPrice: 17000,
      transactionTotalPrice: 17000,
      variantDurationMs: 7 * MS_PER_DAY,
      expiredAt: new Date(fixedNow.getTime() + 7 * MS_PER_DAY),
      now: fixedNow,
    });

    expect(result.eligible).toBe(false);
    expect(result.total_refund).toBe(0);
    expect(result.remaining_duration_days).toBe(0);
    expect(result.ineligible_reason).toContain('belum diredeem');
  });

  it('rejects USED voucher whose subscription has already expired', () => {
    const result = calculateRefund({
      voucherCode: 'VC-EXP01',
      status: 'USED',
      paymentStatus: 'PAID',
      productName: 'CapCut Pro',
      variantName: '1 Minggu',
      originalPrice: 17000,
      transactionTotalPrice: 17000,
      variantDurationMs: 7 * MS_PER_DAY,
      expiredAt: new Date(fixedNow.getTime() - 60 * 1000),
      now: fixedNow,
    });

    expect(result.eligible).toBe(false);
    expect(result.remaining_duration_days).toBe(0);
    expect(result.total_refund).toBe(0);
    expect(result.ineligible_reason).toContain('habis');
  });

  it('rejects PENDING or unpaid vouchers', () => {
    const result = calculateRefund({
      voucherCode: 'VC-PEND01',
      status: 'PENDING',
      paymentStatus: 'PENDING',
      productName: 'CapCut Pro',
      variantName: '1 Minggu',
      originalPrice: 17000,
      transactionTotalPrice: 17000,
      variantDurationMs: 7 * MS_PER_DAY,
      now: fixedNow,
    });

    expect(result.eligible).toBe(false);
    expect(result.total_refund).toBe(0);
    expect(result.ineligible_reason).toContain('belum selesai');
  });

  it('rejects already REFUNDED vouchers', () => {
    const result = calculateRefund({
      voucherCode: 'VC-REFUNDED01',
      status: 'REFUNDED',
      paymentStatus: 'PAID',
      productName: 'CapCut Pro',
      variantName: '1 Bulan',
      originalPrice: 17000,
      transactionTotalPrice: 17000,
      variantDurationMs: 30 * MS_PER_DAY,
      expiredAt: new Date(fixedNow.getTime() + 15 * MS_PER_DAY),
      now: fixedNow,
    });

    expect(result.eligible).toBe(false);
    expect(result.total_refund).toBe(0);
    expect(result.ineligible_reason).toContain('sudah direfund');
  });
});

describe('verifyVoucherOwnership', () => {
  it('accepts matching last 4 digits of buyer WhatsApp', () => {
    expect(verifyVoucherOwnership('7255', '6285189307255', 'buyer@example.com')).toBe(true);
    expect(verifyVoucherOwnership('085189307255', '6285189307255', 'buyer@example.com')).toBe(true);
  });

  it('accepts case-insensitive buyer email', () => {
    expect(verifyVoucherOwnership('BUYER@Example.com', '6285189307255', 'buyer@example.com')).toBe(true);
  });

  it('rejects non-matching verification input or too-short digits', () => {
    expect(verifyVoucherOwnership('255', '6285189307255', 'buyer@example.com')).toBe(false);
    expect(verifyVoucherOwnership('9999', '6285189307255', 'buyer@example.com')).toBe(false);
    expect(verifyVoucherOwnership('wrong@example.com', '6285189307255', 'buyer@example.com')).toBe(false);
  });
});

describe('maskPromoCode', () => {
  it('masks middle characters of RFD promo code', () => {
    expect(maskPromoCode('RFD-8X9K2M4P')).toBe('RFD-****2M4P');
  });
});
