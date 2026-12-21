export type MemberLevelBadgeTheme = 'white' | 'slate' | 'amber' | 'emerald' | 'violet' | 'blue';

export interface MemberLevelDefinition {
  id: string;
  code: string;
  name: string;
  description: string | null;
  min_orders: number;
  max_orders: number | null;
  discount_percent: number;
  max_discount_amount: number | null;
  review_bonus_percent: number;
  allow_stack_promo: boolean;
  allow_stack_flash_sale: boolean;
  badge_theme: MemberLevelBadgeTheme;
  custom_benefits: string[];
  sort_order: number;
  is_active: boolean;
}

export interface MemberLevelRulesConfig {
  enabled: boolean;
  count_basis: 'VOUCHER' | 'ORDER';
  min_paid_amount_to_count: number;
  inactivity_downgrade_enabled: boolean;
  inactivity_downgrade_days: number;
  inactivity_warning_days: number;
  inactivity_recovery_mode: 'INSTANT_REACTIVATE' | 'STRICT_STEP';
}

export const DEFAULT_MEMBER_LEVEL_RULES: MemberLevelRulesConfig = {
  enabled: true,
  count_basis: 'ORDER',
  min_paid_amount_to_count: 1,
  inactivity_downgrade_enabled: true,
  inactivity_downgrade_days: 35,
  inactivity_warning_days: 7,
  inactivity_recovery_mode: 'INSTANT_REACTIVATE',
};

export const MEMBER_LEVEL_PAID_AMOUNT_SQL =
  `COALESCE(v.allocated_price, GREATEST(0, COALESCE(pv.price, 0) - COALESCE(v.discount_amount, 0) - COALESCE(v.member_discount_amount, 0)))`;

export const DEFAULT_MEMBER_LEVEL_SEEDS: Array<Omit<MemberLevelDefinition, 'id'>> = [
  {
    code: 'REGULER',
    name: 'Nasabah Reguler',
    description: 'Level awal otomatis untuk setiap pelanggan yang menautkan akun Google.',
    min_orders: 0,
    max_orders: 15,
    discount_percent: 0,
    max_discount_amount: null,
    review_bonus_percent: 0,
    allow_stack_promo: true,
    allow_stack_flash_sale: false,
    badge_theme: 'white',
    custom_benefits: [
      'Riwayat order & voucher tersimpan otomatis di akun Google',
      'Bisa bayar instan pakai Saldo Dompet & Poin Ulasan',
    ],
    sort_order: 1,
    is_active: true,
  },
  {
    code: 'PRIORITAS',
    name: 'Nasabah Prioritas',
    description: 'Pelanggan rutin dengan 16 hingga 30 order lunas.',
    min_orders: 16,
    max_orders: 30,
    discount_percent: 1,
    max_discount_amount: null,
    review_bonus_percent: 10,
    allow_stack_promo: true,
    allow_stack_flash_sale: false,
    badge_theme: 'amber',
    custom_benefits: [
      'Diskon otomatis 1% untuk semua produk tanpa kode promo',
      'Ekstra +10% bonus Poin saat menulis ulasan terverifikasi',
      'Prioritas antrean penanganan kendala akun',
    ],
    sort_order: 2,
    is_active: true,
  },
  {
    code: 'SOLITAIRE',
    name: 'Nasabah Solitaire',
    description: 'Pelanggan setia kelas atas dengan 31 hingga 50 order lunas.',
    min_orders: 31,
    max_orders: 50,
    discount_percent: 2,
    max_discount_amount: null,
    review_bonus_percent: 25,
    allow_stack_promo: true,
    allow_stack_flash_sale: false,
    badge_theme: 'emerald',
    custom_benefits: [
      'Diskon otomatis 2% untuk semua produk tanpa minimal belanja',
      'Ekstra +25% bonus Poin saat menulis ulasan terverifikasi',
      'Prioritas VIP penggantian & garansi akun',
    ],
    sort_order: 3,
    is_active: true,
  },
  {
    code: 'PRIVATE',
    name: 'Nasabah Private',
    description: 'Tier tertinggi untuk pelanggan loyal & reseller dengan lebih dari 50 order lunas.',
    min_orders: 51,
    max_orders: null,
    discount_percent: 3,
    max_discount_amount: null,
    review_bonus_percent: 50,
    allow_stack_promo: true,
    allow_stack_flash_sale: false,
    badge_theme: 'violet',
    custom_benefits: [
      'Diskon otomatis 3% untuk semua produk & paket bundle',
      'Ekstra +50% bonus Poin saat menulis ulasan terverifikasi',
      'Akses prioritas tertinggi CS & promo khusus Private',
    ],
    sort_order: 4,
    is_active: true,
  },
];

export function parseMemberLevelRules(raw?: string | null): MemberLevelRulesConfig {
  if (!raw) return DEFAULT_MEMBER_LEVEL_RULES;
  try {
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed?.enabled !== false,
      count_basis: parsed?.count_basis === 'VOUCHER' ? 'VOUCHER' : 'ORDER',
      min_paid_amount_to_count: Math.max(0, Math.round(Number(parsed?.min_paid_amount_to_count ?? 1))),
      inactivity_downgrade_enabled: parsed?.inactivity_downgrade_enabled !== false,
      inactivity_downgrade_days: Math.min(365, Math.max(7, Math.round(Number(parsed?.inactivity_downgrade_days ?? 35)))),
      inactivity_warning_days: Math.min(30, Math.max(1, Math.round(Number(parsed?.inactivity_warning_days ?? 7)))),
      inactivity_recovery_mode:
        parsed?.inactivity_recovery_mode === 'STRICT_STEP' ? 'STRICT_STEP' : 'INSTANT_REACTIVATE',
    };
  } catch {
    return DEFAULT_MEMBER_LEVEL_RULES;
  }
}

export function normalizeBadgeTheme(theme?: string | null): MemberLevelBadgeTheme {
  const val = String(theme || 'slate').trim().toLowerCase();
  if (val === 'white' || val === 'amber' || val === 'emerald' || val === 'violet' || val === 'blue') {
    return val;
  }
  return 'slate';
}

export function formatMemberLevelRow(row: any): MemberLevelDefinition {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    description: row.description ? String(row.description) : null,
    min_orders: Math.max(0, Number(row.min_orders || 0)),
    max_orders:
      row.max_orders !== null && row.max_orders !== undefined && row.max_orders !== ''
        ? Number(row.max_orders)
        : null,
    discount_percent: Math.min(50, Math.max(0, Number(row.discount_percent || 0))),
    max_discount_amount:
      row.max_discount_amount !== null && row.max_discount_amount !== undefined && row.max_discount_amount !== ''
        ? Math.max(0, Number(row.max_discount_amount))
        : null,
    review_bonus_percent: Math.min(500, Math.max(0, Math.round(Number(row.review_bonus_percent || 0)))),
    allow_stack_promo: row.allow_stack_promo !== false,
    allow_stack_flash_sale: Boolean(row.allow_stack_flash_sale),
    badge_theme: normalizeBadgeTheme(row.badge_theme),
    custom_benefits: Array.isArray(row.custom_benefits)
      ? row.custom_benefits.map((b: any) => String(b).trim()).filter(Boolean)
      : [],
    sort_order: Math.max(1, Number(row.sort_order || 1)),
    is_active: row.is_active !== false,
  };
}

export interface EvaluatedCustomerLevel {
  enabled: boolean;
  current_level: MemberLevelDefinition | null;
  earned_level: MemberLevelDefinition | null;
  next_level: MemberLevelDefinition | null;
  paid_orders_count: number;
  effective_orders_count: number;
  orders_to_next_level: number;
  progress_percent: number;
  is_manual_override: boolean;
  is_downgraded: boolean;
  downgrade_steps: number;
  days_since_last_order: number | null;
  days_until_downgrade: number | null;
  is_downgrade_warning: boolean;
  downgrade_deadline_at: string | null;
  inactivity_downgrade_enabled: boolean;
  inactivity_downgrade_days: number;
  inactivity_recovery_mode: 'INSTANT_REACTIVATE' | 'STRICT_STEP';
}

export function evaluateCustomerLevelStatus(params: {
  levels: MemberLevelDefinition[];
  rules: MemberLevelRulesConfig;
  paidOrdersCount: number;
  lastPaidAt?: Date | string | null;
  manualLevelId?: string | null;
  manualExemptDowngrade?: boolean;
  penaltyOrders?: number;
  nowMs?: number;
}): EvaluatedCustomerLevel {
  const {
    levels,
    rules,
    paidOrdersCount,
    lastPaidAt,
    manualLevelId,
    manualExemptDowngrade = true,
    penaltyOrders = 0,
    nowMs = Date.now(),
  } = params;

  const activeTiers = [...levels]
    .filter((l) => l.is_active)
    .sort((a, b) => a.min_orders - b.min_orders || a.sort_order - b.sort_order);

  if (!rules.enabled || activeTiers.length === 0) {
    return {
      enabled: false,
      current_level: null,
      earned_level: null,
      next_level: null,
      paid_orders_count: paidOrdersCount,
      effective_orders_count: paidOrdersCount,
      orders_to_next_level: 0,
      progress_percent: 100,
      is_manual_override: false,
      is_downgraded: false,
      downgrade_steps: 0,
      days_since_last_order: null,
      days_until_downgrade: null,
      is_downgrade_warning: false,
      downgrade_deadline_at: null,
      inactivity_downgrade_enabled: rules.inactivity_downgrade_enabled,
      inactivity_downgrade_days: rules.inactivity_downgrade_days,
      inactivity_recovery_mode: rules.inactivity_recovery_mode,
    };
  }

  const effectiveOrdersCount =
    rules.inactivity_recovery_mode === 'STRICT_STEP'
      ? Math.max(0, paidOrdersCount - Math.max(0, penaltyOrders))
      : paidOrdersCount;

  let earnedIdx = 0;
  for (let i = 0; i < activeTiers.length; i++) {
    const tier = activeTiers[i];
    if (effectiveOrdersCount >= tier.min_orders) {
      if (tier.max_orders === null || effectiveOrdersCount <= tier.max_orders) {
        earnedIdx = i;
      } else if (i + 1 < activeTiers.length && effectiveOrdersCount < activeTiers[i + 1].min_orders) {
        // Order count falls in a gap between this tier's max_orders and next tier's min_orders
        earnedIdx = i;
      } else {
        earnedIdx = i;
      }
    }
  }
  const earnedLevel = activeTiers[earnedIdx];

  // Check manual override
  const manualTierIdx = manualLevelId
    ? activeTiers.findIndex((t) => t.id === manualLevelId)
    : -1;
  const isManualOverride = manualTierIdx >= 0;

  let daysSinceLastOrder: number | null = null;
  let lastPaidMs: number | null = null;
  if (lastPaidAt) {
    const parsed = new Date(lastPaidAt).getTime();
    if (!Number.isNaN(parsed)) {
      lastPaidMs = parsed;
      daysSinceLastOrder = Math.max(0, Math.floor((nowMs - parsed) / (24 * 60 * 60 * 1000)));
    }
  }

  const baseIdx = isManualOverride ? manualTierIdx : earnedIdx;
  let downgradeSteps = 0;

  if (
    rules.inactivity_downgrade_enabled &&
    baseIdx > 0 &&
    (!isManualOverride || !manualExemptDowngrade) &&
    daysSinceLastOrder !== null &&
    daysSinceLastOrder >= rules.inactivity_downgrade_days
  ) {
    downgradeSteps = Math.floor(daysSinceLastOrder / rules.inactivity_downgrade_days);
  }

  const currentIdx = Math.max(0, baseIdx - downgradeSteps);
  const currentLevel = activeTiers[currentIdx];
  const nextLevel = currentIdx + 1 < activeTiers.length ? activeTiers[currentIdx + 1] : null;
  const ordersToNextLevel = nextLevel ? Math.max(0, nextLevel.min_orders - effectiveOrdersCount) : 0;

  let progressPercent = 100;
  if (nextLevel) {
    const floor = currentLevel.min_orders;
    const span = Math.max(1, nextLevel.min_orders - floor);
    progressPercent = Math.min(100, Math.max(0, Math.round(((effectiveOrdersCount - floor) / span) * 100)));
  }

  let daysUntilDowngrade: number | null = null;
  let downgradeDeadlineAt: string | null = null;
  let isDowngradeWarning = false;

  if (
    rules.inactivity_downgrade_enabled &&
    currentIdx > 0 &&
    (!isManualOverride || !manualExemptDowngrade) &&
    lastPaidMs !== null &&
    daysSinceLastOrder !== null
  ) {
    const cycleDayOffset = (downgradeSteps + 1) * rules.inactivity_downgrade_days;
    const deadlineMs = lastPaidMs + cycleDayOffset * 24 * 60 * 60 * 1000;
    const msLeft = Math.max(0, deadlineMs - nowMs);
    daysUntilDowngrade = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    downgradeDeadlineAt = new Date(deadlineMs).toISOString();
    isDowngradeWarning = daysUntilDowngrade <= rules.inactivity_warning_days;
  }

  return {
    enabled: true,
    current_level: currentLevel,
    earned_level: earnedLevel,
    next_level: nextLevel,
    paid_orders_count: paidOrdersCount,
    effective_orders_count: effectiveOrdersCount,
    orders_to_next_level: ordersToNextLevel,
    progress_percent: progressPercent,
    is_manual_override: isManualOverride,
    is_downgraded: downgradeSteps > 0,
    downgrade_steps: downgradeSteps,
    days_since_last_order: daysSinceLastOrder,
    days_until_downgrade: daysUntilDowngrade,
    is_downgrade_warning: isDowngradeWarning,
    downgrade_deadline_at: downgradeDeadlineAt,
    inactivity_downgrade_enabled: rules.inactivity_downgrade_enabled,
    inactivity_downgrade_days: rules.inactivity_downgrade_days,
    inactivity_recovery_mode: rules.inactivity_recovery_mode,
  };
}

export function computeMemberLevelDiscount(params: {
  subtotal: number;
  hasFlashSale?: boolean;
  level: MemberLevelDefinition | null;
}): {
  discountAmount: number;
  appliedLevelId: string | null;
  appliedLevelName: string | null;
  discountPercent: number;
  blockedByFlashSale: boolean;
} {
  const safeSubtotal = Math.max(0, Math.round(Number(params.subtotal || 0)));
  const level = params.level;
  if (!level || !level.is_active || safeSubtotal <= 0 || level.discount_percent <= 0) {
    return {
      discountAmount: 0,
      appliedLevelId: level?.id || null,
      appliedLevelName: level?.name || null,
      discountPercent: level?.discount_percent || 0,
      blockedByFlashSale: false,
    };
  }

  if (params.hasFlashSale && !level.allow_stack_flash_sale) {
    return {
      discountAmount: 0,
      appliedLevelId: null,
      appliedLevelName: null,
      discountPercent: 0,
      blockedByFlashSale: true,
    };
  }

  let discountAmount = Math.floor((safeSubtotal * Number(level.discount_percent)) / 100);
  if (level.max_discount_amount !== null && level.max_discount_amount > 0) {
    discountAmount = Math.min(discountAmount, level.max_discount_amount);
  }
  discountAmount = Math.min(safeSubtotal, Math.max(0, discountAmount));

  return {
    discountAmount,
    appliedLevelId: discountAmount > 0 ? level.id : null,
    appliedLevelName: discountAmount > 0 ? level.name : null,
    discountPercent: level.discount_percent,
    blockedByFlashSale: false,
  };
}
