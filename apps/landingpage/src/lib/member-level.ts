export type MemberLevelBadgeTheme = 'white' | 'slate' | 'amber' | 'emerald' | 'violet' | 'blue'

export function isLightMemberLevelTheme(theme?: string | null): boolean {
  return String(theme || '').trim().toLowerCase() === 'white'
}

export interface MemberLevelDefinition {
  id: string
  code: string
  name: string
  description: string | null
  min_orders: number
  max_orders: number | null
  discount_percent: number
  max_discount_amount: number | null
  review_bonus_percent: number
  allow_stack_promo: boolean
  allow_stack_flash_sale: boolean
  badge_theme: MemberLevelBadgeTheme
  custom_benefits: string[]
  sort_order: number
  is_active: boolean
}

export interface EvaluatedCustomerLevel {
  enabled: boolean
  current_level: MemberLevelDefinition | null
  earned_level: MemberLevelDefinition | null
  next_level: MemberLevelDefinition | null
  paid_orders_count: number
  effective_orders_count: number
  orders_to_next_level: number
  progress_percent: number
  is_manual_override: boolean
  is_downgraded: boolean
  downgrade_steps: number
  days_since_last_order: number | null
  days_until_downgrade: number | null
  is_downgrade_warning: boolean
  downgrade_deadline_at: string | null
  inactivity_downgrade_enabled: boolean
  inactivity_downgrade_days: number
  inactivity_recovery_mode: 'INSTANT_REACTIVATE' | 'STRICT_STEP'
}

export function getMemberLevelBadgeClass(theme?: string | null): string {
  switch (theme) {
    case 'white':
      return 'bg-muted/80 text-muted-foreground border-border'
    case 'amber':
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/35'
    case 'emerald':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35'
    case 'violet':
      return 'bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/35'
    case 'blue':
      return 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/35'
    default:
      return 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30'
  }
}

export function getMemberLevelCardGradient(theme?: string | null): string {
  switch (theme) {
    case 'white':
      return 'bg-muted/30 border-border text-foreground'
    case 'amber':
      return 'bg-gradient-to-br from-amber-600 via-amber-800 to-stone-950 border-amber-400/40 text-white'
    case 'emerald':
      return 'bg-gradient-to-br from-emerald-700 via-teal-900 to-slate-950 border-emerald-400/40 text-white'
    case 'violet':
      return 'bg-gradient-to-br from-violet-700 via-purple-950 to-slate-950 border-violet-400/40 text-white'
    case 'blue':
      return 'bg-gradient-to-br from-sky-700 via-blue-900 to-slate-950 border-sky-400/40 text-white'
    default:
      return 'bg-gradient-to-br from-slate-800 via-slate-900 to-zinc-950 border-slate-700/60 text-white'
  }
}

export function calculateMemberLevelPreviewDiscount(params: {
  subtotal: number
  hasFlashSale?: boolean
  level?: MemberLevelDefinition | null
}): {
  discountAmount: number
  discountPercent: number
  levelName: string | null
  allowStackPromo: boolean
} {
  const safeSubtotal = Math.max(0, Math.round(Number(params.subtotal || 0)))
  const lv = params.level
  if (!lv || !lv.is_active || safeSubtotal <= 0 || lv.discount_percent <= 0) {
    return {
      discountAmount: 0,
      discountPercent: lv?.discount_percent || 0,
      levelName: lv?.name || null,
      allowStackPromo: lv ? lv.allow_stack_promo !== false : true,
    }
  }
  if (params.hasFlashSale && !lv.allow_stack_flash_sale) {
    return {
      discountAmount: 0,
      discountPercent: 0,
      levelName: lv.name,
      allowStackPromo: lv.allow_stack_promo !== false,
    }
  }
  let discountAmount = Math.floor((safeSubtotal * Number(lv.discount_percent)) / 100)
  if (lv.max_discount_amount !== null && lv.max_discount_amount > 0) {
    discountAmount = Math.min(discountAmount, lv.max_discount_amount)
  }
  discountAmount = Math.min(safeSubtotal, Math.max(0, discountAmount))

  return {
    discountAmount,
    discountPercent: lv.discount_percent,
    levelName: lv.name,
    allowStackPromo: lv.allow_stack_promo !== false,
  }
}
