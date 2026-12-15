import {
  computeFlashSalePricing,
  computeFlashSaleRemainingQuota,
  resolveFlashSaleStatus,
} from './flash-sale-pricing.util';

describe('flash-sale-pricing.util', () => {
  describe('computeFlashSalePricing', () => {
    it('calculates FIXED_PRICE discount accurately (5100 -> 4000)', () => {
      const res = computeFlashSalePricing(5100, 'FIXED_PRICE', 4000);
      expect(res).toEqual({
        normal_price: 5100,
        flash_price: 4000,
        savings_amount: 1100,
        savings_percent: 21.6,
      });
    });

    it('clamps FIXED_PRICE above normal price to normal price', () => {
      const res = computeFlashSalePricing(5100, 'FIXED_PRICE', 7000);
      expect(res.flash_price).toBe(5100);
      expect(res.savings_amount).toBe(0);
    });

    it('calculates PERCENT discount accurately', () => {
      const res = computeFlashSalePricing(50000, 'PERCENT', 20);
      expect(res).toEqual({
        normal_price: 50000,
        flash_price: 40000,
        savings_amount: 10000,
        savings_percent: 20,
      });
    });

    it('calculates FIXED_AMOUNT discount and floors at 0', () => {
      const res = computeFlashSalePricing(90100, 'FIXED_AMOUNT', 11100);
      expect(res.flash_price).toBe(79000);
      expect(res.savings_amount).toBe(11100);

      const zeroFloor = computeFlashSalePricing(5000, 'FIXED_AMOUNT', 9000);
      expect(zeroFloor.flash_price).toBe(0);
    });
  });

  describe('computeFlashSaleRemainingQuota', () => {
    it('follows real stock when quota is 0 (unlimited)', () => {
      expect(computeFlashSaleRemainingQuota(0, 5, 12)).toEqual({
        remaining_quota: null,
        available_units: 12,
        is_available: true,
      });
      expect(computeFlashSaleRemainingQuota(0, 5, 0).is_available).toBe(false);
    });

    it('caps availability by remaining quota when quota > 0', () => {
      expect(computeFlashSaleRemainingQuota(10, 7, 25)).toEqual({
        remaining_quota: 3,
        available_units: 3,
        is_available: true,
      });
      expect(computeFlashSaleRemainingQuota(10, 10, 25)).toEqual({
        remaining_quota: 0,
        available_units: 0,
        is_available: false,
      });
    });

    it('accounts for active pending reservations to prevent concurrent overselling', () => {
      // Quota 1, sold 0, 1 buyer currently paying (PENDING) -> 0 left
      expect(computeFlashSaleRemainingQuota(1, 0, 150, 1)).toEqual({
        remaining_quota: 0,
        available_units: 0,
        is_available: false,
      });
      // Quota 0 (follows stock), stock 2, 2 buyers paying (PENDING) -> 0 left
      expect(computeFlashSaleRemainingQuota(0, 0, 2, 2)).toEqual({
        remaining_quota: null,
        available_units: 0,
        is_available: false,
      });
    });
  });

  describe('resolveFlashSaleStatus', () => {
    it('classifies INACTIVE, SCHEDULED, ACTIVE, and ENDED properly', () => {
      const now = new Date('2026-12-15T10:00:00Z');
      expect(
        resolveFlashSaleStatus(false, '2026-12-15T09:00:00Z', '2026-12-15T12:00:00Z', now),
      ).toBe('INACTIVE');
      expect(
        resolveFlashSaleStatus(true, '2026-12-15T11:00:00Z', '2026-12-15T13:00:00Z', now),
      ).toBe('SCHEDULED');
      expect(
        resolveFlashSaleStatus(true, '2026-12-15T09:00:00Z', '2026-12-15T12:00:00Z', now),
      ).toBe('ACTIVE');
      expect(
        resolveFlashSaleStatus(true, '2026-12-15T07:00:00Z', '2026-12-15T09:30:00Z', now),
      ).toBe('ENDED');
    });
  });
});
