export interface BundleItemPricingInput {
  product_variant_id: string;
  unit_price: number;
  quantity: number;
  available_stock?: number;
}

export interface BundlePricingSummary {
  normal_price: number;
  bundle_price: number;
  savings_amount: number;
  savings_percent: number;
}

export function calculateBundlePricing(
  items: BundleItemPricingInput[],
  bundlePrice: number,
): BundlePricingSummary {
  const normalPrice = items.reduce(
    (sum, item) =>
      sum + Math.max(0, Number(item.unit_price || 0)) * Math.max(1, Number(item.quantity || 1)),
    0,
  );
  const safeBundlePrice = Math.max(0, Math.round(Number(bundlePrice || 0)));
  const savingsAmount = Math.max(0, normalPrice - safeBundlePrice);
  const savingsPercent =
    normalPrice > 0 && savingsAmount > 0
      ? Math.round((savingsAmount / normalPrice) * 1000) / 10
      : 0;

  return {
    normal_price: normalPrice,
    bundle_price: safeBundlePrice,
    savings_amount: savingsAmount,
    savings_percent: savingsPercent,
  };
}

export function computeBundleStock(items: BundleItemPricingInput[]): number {
  if (!items || items.length === 0) return 0;

  // Aggregate total required quantity per variant (in case same variant appears twice)
  const requiredByVariant = new Map<string, { qty: number; stock: number }>();
  for (const item of items) {
    const key = String(item.product_variant_id);
    const qty = Math.max(1, Number(item.quantity || 1));
    const stock = Math.max(0, Number(item.available_stock ?? 0));
    const existing = requiredByVariant.get(key);
    if (existing) {
      existing.qty += qty;
    }
    else {
      requiredByVariant.set(key, { qty, stock });
    }
  }

  let minBundleStock = Number.POSITIVE_INFINITY;
  for (const entry of requiredByVariant.values()) {
    const maxSets = Math.floor(entry.stock / entry.qty);
    if (maxSets < minBundleStock) {
      minBundleStock = maxSets;
    }
  }

  return Number.isFinite(minBundleStock) ? Math.max(0, minBundleStock) : 0;
}

/**
 * Allocates `totalPaid` across individual child vouchers proportionally by each item's
 * unit price so that SUM(allocatedPrices) === totalPaid exactly.
 */
export function allocateBundleVoucherPrices(
  unitPricesPerVoucher: number[],
  totalPaid: number,
): number[] {
  const count = unitPricesPerVoucher.length;
  if (count === 0) return [];

  const safeTotal = Math.max(0, Math.round(Number(totalPaid || 0)));
  if (safeTotal === 0) {
    return unitPricesPerVoucher.map(() => 0);
  }

  const normalSum = unitPricesPerVoucher.reduce(
    (sum, price) => sum + Math.max(0, Number(price || 0)),
    0,
  );

  if (normalSum <= 0) {
    const base = Math.floor(safeTotal / count);
    const remainder = safeTotal - base * count;
    return unitPricesPerVoucher.map((_, idx) =>
      idx === count - 1 ? base + remainder : base,
    );
  }

  const allocated: number[] = [];
  let runningSum = 0;

  for (let i = 0; i < count; i++) {
    if (i === count - 1) {
      allocated.push(Math.max(0, safeTotal - runningSum));
    }
    else {
      const share = Math.floor(
        (safeTotal * Math.max(0, Number(unitPricesPerVoucher[i] || 0))) / normalSum,
      );
      allocated.push(share);
      runningSum += share;
    }
  }

  return allocated;
}
