import type {
  FlashSaleDiscountType,
} from 'src/database/models/flash-sale-item.model';

export interface FlashSalePricingResult {
  normal_price: number;
  flash_price: number;
  savings_amount: number;
  savings_percent: number;
}

/**
 * Menghitung harga final flash sale berdasarkan harga normal dan tipe diskon.
 */
export function computeFlashSalePricing(
  basePriceRaw: number,
  discountType: FlashSaleDiscountType,
  discountValueRaw: number,
): FlashSalePricingResult {
  const normalPrice = Math.max(0, Math.round(Number(basePriceRaw || 0)));
  const discountValue = Math.max(0, Math.round(Number(discountValueRaw || 0)));

  let flashPrice = normalPrice;

  if (discountType === 'FIXED_PRICE') {
    flashPrice = Math.max(0, Math.min(normalPrice, discountValue));
  }
  else if (discountType === 'PERCENT') {
    const clampedPct = Math.min(100, discountValue);
    flashPrice = Math.max(0, Math.round((normalPrice * (100 - clampedPct)) / 100));
  }
  else if (discountType === 'FIXED_AMOUNT') {
    flashPrice = Math.max(0, normalPrice - discountValue);
  }

  const savingsAmount = Math.max(0, normalPrice - flashPrice);
  const savingsPercent =
    normalPrice > 0
      ? Number(((savingsAmount / normalPrice) * 100).toFixed(1))
      : 0;

  return {
    normal_price: normalPrice,
    flash_price: flashPrice,
    savings_amount: savingsAmount,
    savings_percent: savingsPercent,
  };
}

/**
 * Menghitung apakah item flash sale masih punya kuota dan stok tersedia.
 */
export function computeFlashSaleRemainingQuota(
  quotaRaw: number,
  soldCountRaw: number,
  availableStockRaw: number,
  reservedPendingRaw = 0,
): { remaining_quota: number | null; available_units: number; is_available: boolean } {
  const quota = Math.max(0, Math.round(Number(quotaRaw || 0)));
  const soldCount = Math.max(0, Math.round(Number(soldCountRaw || 0)));
  const stock = Math.max(0, Math.round(Number(availableStockRaw || 0)));
  const reservedPending = Math.max(0, Math.round(Number(reservedPendingRaw || 0)));
  const effectiveStock = Math.max(0, stock - reservedPending);

  if (quota === 0) {
    return {
      remaining_quota: null,
      available_units: effectiveStock,
      is_available: effectiveStock > 0,
    };
  }

  const remainingQuota = Math.max(0, quota - soldCount - reservedPending);
  const availableUnits = Math.min(effectiveStock, remainingQuota);
  return {
    remaining_quota: remainingQuota,
    available_units: availableUnits,
    is_available: availableUnits > 0,
  };
}

/**
 * Menentukan status campaign flash sale secara konsisten untuk dashboard & validasi.
 */
export function resolveFlashSaleStatus(
  isActive: boolean,
  startAt: Date | string,
  endAt: Date | string,
  now: Date = new Date(),
): 'ACTIVE' | 'SCHEDULED' | 'ENDED' | 'INACTIVE' {
  if (!isActive) return 'INACTIVE';
  const startMs = new Date(startAt).getTime();
  const endMs = new Date(endAt).getTime();
  const nowMs = now.getTime();
  if (nowMs < startMs) return 'SCHEDULED';
  if (nowMs > endMs) return 'ENDED';
  return 'ACTIVE';
}
