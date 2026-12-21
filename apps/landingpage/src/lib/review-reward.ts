export interface ReviewRewardTier {
  min_price: number
  max_price: number | null
  reward: number
}

export type RewardDurationOption = 'LIFETIME' | '7D' | '3D'

export interface ReviewRewardConfig {
  enabled: boolean
  multiplier: number
  min_comment_length: number
  require_used_status: boolean
  daily_reward_limit: number
  first_review_bonus: number
  max_points_discount_percent: number
  min_order_for_points: number
  eligible_after_iso: string | null
  tiers: ReviewRewardTier[]
}

export const DEFAULT_REVIEW_REWARD_CONFIG: ReviewRewardConfig = {
  enabled: true,
  multiplier: 1,
  min_comment_length: 15,
  require_used_status: true,
  daily_reward_limit: 5,
  first_review_bonus: 500,
  max_points_discount_percent: 100,
  min_order_for_points: 0,
  eligible_after_iso: '2026-12-21T00:00:00.000Z',
  tiers: [
    { min_price: 1, max_price: 9999, reward: 100 },
    { min_price: 10000, max_price: 14999, reward: 200 },
    { min_price: 15000, max_price: 19999, reward: 300 },
    { min_price: 20000, max_price: 34999, reward: 400 },
    { min_price: 35000, max_price: 49999, reward: 500 },
    { min_price: 50000, max_price: null, reward: 1000 },
  ],
}

export function formatPoints(points: number): string {
  return `${Math.max(0, Math.round(Number(points || 0))).toLocaleString('id-ID')} Poin`
}

export function formatPointCountdown(
  expiresAt?: string | null,
  nowMs: number = Date.now(),
): { text: string; compact: string; isUrgent: boolean } | null {
  if (!expiresAt) return null
  const target = new Date(expiresAt).getTime()
  if (Number.isNaN(target)) return null
  const diffMs = target - nowMs
  if (diffMs <= 0) {
    return { text: 'Segera kadaluarsa', compact: 'Hangus', isUrgent: true }
  }

  const totalSec = Math.floor(diffMs / 1000)
  const days = Math.floor(totalSec / 86400)
  const hours = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  const isUrgent = diffMs <= 48 * 3600 * 1000

  if (days >= 1) {
    return {
      text: hours > 0 ? `${days} hari ${hours} jam` : `${days} hari ${mins} menit`,
      compact: hours > 0 ? `${days}h ${hours}j` : `${days}h ${mins}m`,
      isUrgent,
    }
  }
  if (hours >= 1) {
    const padM = String(mins).padStart(2, '0')
    const padS = String(secs).padStart(2, '0')
    return {
      text: `${hours} jam ${padM} mnt ${padS} dtk`,
      compact: `${hours}j ${padM}m`,
      isUrgent: true,
    }
  }
  const padS = String(secs).padStart(2, '0')
  return {
    text: `${mins} menit ${padS} detik`,
    compact: `${mins}m ${padS}d`,
    isUrgent: true,
  }
}

export function estimateReviewRewardBase(
  paidAmount: number,
  config?: ReviewRewardConfig | null,
): number {
  const cfg = config || DEFAULT_REVIEW_REWARD_CONFIG
  if (!cfg.enabled) return 0
  const safePaid = Math.max(0, Math.round(Number(paidAmount || 0)))
  if (safePaid <= 0) return 0

  for (const tier of cfg.tiers) {
    const minOk = safePaid >= tier.min_price
    const maxOk = tier.max_price === null || safePaid <= tier.max_price
    if (minOk && maxOk) {
      return Math.round(tier.reward * Math.max(1, Number(cfg.multiplier || 1)))
    }
  }
  return 0
}

export function estimateReviewReward(
  paidAmount: number,
  config?: ReviewRewardConfig | null,
  option: RewardDurationOption = '3D',
): number {
  const base = estimateReviewRewardBase(paidAmount, config)
  if (base <= 0) return 0
  const mult = option === '3D' ? 3 : option === '7D' ? 2 : 1
  return base * mult
}

export function getMaxProductReviewReward(
  variants: Array<{ price?: number; flash_sale?: { flash_price?: number } | null }>,
  config?: ReviewRewardConfig | null,
): number {
  if (!variants || variants.length === 0) return 0
  let max = 0
  for (const v of variants) {
    const p = v.flash_sale?.flash_price ?? v.price ?? 0
    const r = estimateReviewReward(Number(p), config, '3D')
    if (r > max) max = r
  }
  return max
}
