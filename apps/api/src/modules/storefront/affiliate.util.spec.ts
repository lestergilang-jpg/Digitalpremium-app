import {
  DEFAULT_AFFILIATE_CONFIG,
  checkAffiliateFraud,
  computeAffiliateCommission,
  generateDefaultReferralCode,
  maskEmailForAffiliate,
  normalizeReferralCode,
  normalizeWhatsappForCompare,
  parseAffiliateConfig,
} from './affiliate.util';

describe('affiliate.util', () => {
  describe('parseAffiliateConfig', () => {
    it('returns defaults when raw is empty or invalid JSON', () => {
      expect(parseAffiliateConfig(null)).toEqual(DEFAULT_AFFILIATE_CONFIG);
      expect(parseAffiliateConfig('{invalid')).toEqual(DEFAULT_AFFILIATE_CONFIG);
    });

    it('clamps values and handles nullable point durations', () => {
      const parsed = parseAffiliateConfig(
        JSON.stringify({
          enabled: false,
          first_order_percent: 80,
          repeat_order_percent: -5,
          max_commission_points: 25000,
          min_order_amount: 10000,
          point_duration_days: 0,
          referee_bonus_points: 1000,
          referee_bonus_duration_days: null,
          allow_custom_code_once: false,
        }),
      );
      expect(parsed).toEqual({
        enabled: false,
        first_order_percent: 50,
        repeat_order_percent: 0,
        max_commission_points: 25000,
        min_order_amount: 10000,
        point_duration_days: null,
        referee_bonus_points: 1000,
        referee_bonus_duration_days: null,
        allow_custom_code_once: false,
      });
    });
  });

  describe('normalizeReferralCode & generateDefaultReferralCode', () => {
    it('uppercases and trims valid referral codes', () => {
      expect(normalizeReferralCode('  gilang_99  ')).toBe('GILANG_99');
      expect(normalizeReferralCode('dp-ab12cd')).toBe('DP-AB12CD');
    });

    it('rejects empty, too short, too long, or invalid character codes', () => {
      expect(normalizeReferralCode('')).toBeNull();
      expect(normalizeReferralCode('abc')).toBeNull();
      expect(normalizeReferralCode('A'.repeat(17))).toBeNull();
      expect(normalizeReferralCode('BAD CODE!')).toBeNull();
    });

    it('generates valid DP-XXXXXX codes', () => {
      const code = generateDefaultReferralCode();
      expect(code).toMatch(/^DP-[A-F0-9]{6}$/);
      expect(normalizeReferralCode(code)).toBe(code);
    });
  });

  describe('maskEmailForAffiliate', () => {
    it('masks email preserving first 2 chars and domain', () => {
      expect(maskEmailForAffiliate('gilangrich@gmail.com')).toBe('gi***@gmail.com');
      expect(maskEmailForAffiliate('a@example.com')).toBe('a***@example.com');
      expect(maskEmailForAffiliate('invalid')).toBe('***');
    });
  });

  describe('computeAffiliateCommission', () => {
    it('computes first order commission and caps at max_commission_points', () => {
      expect(
        computeAffiliateCommission({
          cashPaidAmount: 50000,
          isFirstOrder: true,
          config: DEFAULT_AFFILIATE_CONFIG,
        }),
      ).toEqual({ percent: 5, points: 2500 });

      expect(
        computeAffiliateCommission({
          cashPaidAmount: 200000,
          isFirstOrder: true,
          config: DEFAULT_AFFILIATE_CONFIG,
        }),
      ).toEqual({ percent: 5, points: 5000 });
    });

    it('handles repeat orders according to repeat_order_percent', () => {
      expect(
        computeAffiliateCommission({
          cashPaidAmount: 50000,
          isFirstOrder: false,
          config: DEFAULT_AFFILIATE_CONFIG,
        }),
      ).toEqual({ percent: 0, points: 0 });

      expect(
        computeAffiliateCommission({
          cashPaidAmount: 50000,
          isFirstOrder: false,
          config: { ...DEFAULT_AFFILIATE_CONFIG, repeat_order_percent: 2 },
        }),
      ).toEqual({ percent: 2, points: 1000 });
    });

    it('returns 0 when disabled, cash is 0, or below min_order_amount', () => {
      expect(
        computeAffiliateCommission({
          cashPaidAmount: 0,
          isFirstOrder: true,
          config: DEFAULT_AFFILIATE_CONFIG,
        }),
      ).toEqual({ percent: 0, points: 0 });

      expect(
        computeAffiliateCommission({
          cashPaidAmount: 4999,
          isFirstOrder: true,
          config: DEFAULT_AFFILIATE_CONFIG,
        }),
      ).toEqual({ percent: 0, points: 0 });

      expect(
        computeAffiliateCommission({
          cashPaidAmount: 50000,
          isFirstOrder: true,
          config: { ...DEFAULT_AFFILIATE_CONFIG, enabled: false },
        }),
      ).toEqual({ percent: 0, points: 0 });
    });
  });

  describe('checkAffiliateFraud & normalizeWhatsappForCompare', () => {
    it('normalizes 08, +62, and 8 prefixes consistently', () => {
      expect(normalizeWhatsappForCompare('0812-3456-7890')).toBe('6281234567890');
      expect(normalizeWhatsappForCompare('+62 812 3456 7890')).toBe('6281234567890');
      expect(normalizeWhatsappForCompare('81234567890')).toBe('6281234567890');
    });

    it('blocks self-referral by customerId or email', () => {
      expect(
        checkAffiliateFraud({
          referrerId: 'cust-1',
          referrerEmail: 'user@gmail.com',
          buyerCustomerId: 'cust-1',
          buyerEmail: 'other@gmail.com',
        }),
      ).toEqual({ allowed: false, reason: 'SELF_REFERRAL_ACCOUNT' });

      expect(
        checkAffiliateFraud({
          referrerId: 'cust-1',
          referrerEmail: 'User@Gmail.com',
          buyerCustomerId: 'cust-2',
          buyerEmail: 'user@gmail.com',
        }),
      ).toEqual({ allowed: false, reason: 'SELF_REFERRAL_EMAIL' });
    });

    it('blocks same WhatsApp number across 08 and 62 formats', () => {
      expect(
        checkAffiliateFraud({
          referrerId: 'cust-1',
          referrerEmail: 'a@gmail.com',
          referrerWhatsapp: '085161377039',
          buyerCustomerId: 'cust-2',
          buyerEmail: 'b@gmail.com',
          buyerWhatsapp: '+62 851-6137-7039',
        }),
      ).toEqual({ allowed: false, reason: 'SAME_WHATSAPP_NUMBER' });
    });

    it('blocks same device/visitor overlap', () => {
      expect(
        checkAffiliateFraud({
          referrerId: 'cust-1',
          referrerEmail: 'a@gmail.com',
          referrerWhatsapp: '08111111111',
          buyerCustomerId: 'cust-2',
          buyerEmail: 'b@gmail.com',
          buyerWhatsapp: '08222222222',
          referrerHasVisitorOverlap: true,
        }),
      ).toEqual({ allowed: false, reason: 'SAME_DEVICE_VISITOR' });
    });

    it('allows legitimate referral with distinct identity and visitor', () => {
      expect(
        checkAffiliateFraud({
          referrerId: 'cust-1',
          referrerEmail: 'a@gmail.com',
          referrerWhatsapp: '08111111111',
          buyerCustomerId: 'cust-2',
          buyerEmail: 'b@gmail.com',
          buyerWhatsapp: '08222222222',
          referrerHasVisitorOverlap: false,
        }),
      ).toEqual({ allowed: true, reason: null });
    });
  });
});
