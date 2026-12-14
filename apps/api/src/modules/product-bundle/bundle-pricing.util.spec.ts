import {
  allocateBundleVoucherPrices,
  calculateBundlePricing,
  computeBundleStock,
} from './bundle-pricing.util';

describe('bundle-pricing.util', () => {
  it('calculates normal price, savings amount, and savings percent accurately', () => {
    const res = calculateBundlePricing(
      [
        { product_variant_id: '1', unit_price: 50000, quantity: 1 },
        { product_variant_id: '2', unit_price: 45000, quantity: 1 },
      ],
      85000,
    );

    expect(res.normal_price).toBe(95000);
    expect(res.bundle_price).toBe(85000);
    expect(res.savings_amount).toBe(10000);
    expect(res.savings_percent).toBe(10.5);
  });

  it('caps savings at 0 when bundle price >= normal price', () => {
    const res = calculateBundlePricing(
      [
        { product_variant_id: '1', unit_price: 20000, quantity: 1 },
        { product_variant_id: '2', unit_price: 20000, quantity: 1 },
      ],
      45000,
    );

    expect(res.normal_price).toBe(40000);
    expect(res.savings_amount).toBe(0);
    expect(res.savings_percent).toBe(0);
  });

  it('computes effective bundle stock as minimum available sets across items', () => {
    expect(
      computeBundleStock([
        { product_variant_id: '1', unit_price: 50000, quantity: 1, available_stock: 10 },
        { product_variant_id: '2', unit_price: 45000, quantity: 1, available_stock: 2 },
      ]),
    ).toBe(2);

    expect(
      computeBundleStock([
        { product_variant_id: '1', unit_price: 15000, quantity: 2, available_stock: 5 },
        { product_variant_id: '2', unit_price: 20000, quantity: 1, available_stock: 8 },
      ]),
    ).toBe(2);

    expect(
      computeBundleStock([
        { product_variant_id: '1', unit_price: 50000, quantity: 1, available_stock: 10 },
        { product_variant_id: '2', unit_price: 45000, quantity: 1, available_stock: 0 },
      ]),
    ).toBe(0);
  });

  it('allocates bundle price proportionally across child vouchers with exact sum', () => {
    const allocated = allocateBundleVoucherPrices([50000, 45000], 85000);
    expect(allocated.length).toBe(2);
    expect(allocated.reduce((a, b) => a + b, 0)).toBe(85000);
    expect(allocated[0]).toBe(44736);
    expect(allocated[1]).toBe(40264);
  });

  it('handles zero total paid gracefully during price allocation', () => {
    expect(allocateBundleVoucherPrices([50000, 45000], 0)).toEqual([0, 0]);
  });
});
