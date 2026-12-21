export interface ReviewRewardTier {
  min_price: number;
  max_price: number | null;
  reward: number;
}

export type RewardDurationOption = 'LIFETIME' | '7D' | '3D';

export const REWARD_OPTION_META: Record<
  RewardDurationOption,
  { multiplier: number; durationDays: number | null; label: string }
> = {
  LIFETIME: { multiplier: 1, durationDays: null, label: 'Poin Lifetime (1x)' },
  '7D': { multiplier: 2, durationDays: 7, label: 'Poin 7 Hari (2x)' },
  '3D': { multiplier: 3, durationDays: 3, label: 'Poin 3 Hari (3x)' },
};

export interface ReviewRewardConfig {
  enabled: boolean;
  multiplier: number;
  min_comment_length: number;
  require_used_status: boolean;
  daily_reward_limit: number;
  first_review_bonus: number;
  max_points_discount_percent: number;
  min_order_for_points: number;
  eligible_after_iso: string | null;
  tiers: ReviewRewardTier[];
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
};

export function parseReviewRewardConfig(raw?: string | null): ReviewRewardConfig {
  if (!raw) return DEFAULT_REVIEW_REWARD_CONFIG;
  try {
    const parsed = JSON.parse(raw);
    const tiers = Array.isArray(parsed?.tiers) && parsed.tiers.length > 0
      ? parsed.tiers.map((t: any) => ({
          min_price: Math.max(0, Number(t.min_price || 0)),
          max_price: t.max_price === null || t.max_price === undefined || t.max_price === '' ? null : Number(t.max_price),
          reward: Math.max(0, Math.round(Number(t.reward || 0))),
        }))
      : DEFAULT_REVIEW_REWARD_CONFIG.tiers;

    return {
      enabled: parsed?.enabled !== false,
      multiplier: Math.min(10, Math.max(1, Number(parsed?.multiplier || 1))),
      min_comment_length: Math.min(200, Math.max(0, Math.round(Number(parsed?.min_comment_length ?? 15)))),
      require_used_status: parsed?.require_used_status !== false,
      daily_reward_limit: Math.min(50, Math.max(1, Math.round(Number(parsed?.daily_reward_limit ?? 5)))),
      first_review_bonus: Math.max(0, Math.round(Number(parsed?.first_review_bonus ?? 500))),
      max_points_discount_percent: Math.min(
        100,
        Math.max(1, Math.round(Number(parsed?.max_points_discount_percent ?? 100))),
      ),
      min_order_for_points: Math.max(0, Math.round(Number(parsed?.min_order_for_points ?? 0))),
      eligible_after_iso:
        typeof parsed?.eligible_after_iso === 'string' && parsed.eligible_after_iso.trim()
          ? parsed.eligible_after_iso.trim()
          : parsed?.eligible_after_iso === null
            ? null
            : DEFAULT_REVIEW_REWARD_CONFIG.eligible_after_iso,
      tiers,
    };
  } catch {
    return DEFAULT_REVIEW_REWARD_CONFIG;
  }
}

export function normalizeRewardOption(option?: string | null): RewardDurationOption {
  const upper = String(option || 'LIFETIME').trim().toUpperCase();
  if (upper === '7D' || upper === '3D') return upper;
  return 'LIFETIME';
}

export function calculateReviewRewardAmount(
  paidAmount: number,
  config: ReviewRewardConfig,
  isFirstRewardedReview = false,
  rewardOption: RewardDurationOption = 'LIFETIME',
): {
  base1xReward: number;
  baseReward: number;
  optionMultiplier: number;
  durationDays: number | null;
  firstReviewBonus: number;
  totalReward: number;
} {
  const safePaid = Math.max(0, Math.round(Number(paidAmount || 0)));
  const meta = REWARD_OPTION_META[normalizeRewardOption(rewardOption)];
  if (!config.enabled || safePaid <= 0) {
    return {
      base1xReward: 0,
      baseReward: 0,
      optionMultiplier: meta.multiplier,
      durationDays: meta.durationDays,
      firstReviewBonus: 0,
      totalReward: 0,
    };
  }

  let matchedReward = 0;
  for (const tier of config.tiers) {
    const minOk = safePaid >= tier.min_price;
    const maxOk = tier.max_price === null || safePaid <= tier.max_price;
    if (minOk && maxOk) {
      matchedReward = tier.reward;
      break;
    }
  }

  if (matchedReward <= 0) {
    return {
      base1xReward: 0,
      baseReward: 0,
      optionMultiplier: meta.multiplier,
      durationDays: meta.durationDays,
      firstReviewBonus: 0,
      totalReward: 0,
    };
  }

  const base1xReward = Math.round(matchedReward * Math.max(1, config.multiplier));
  const baseReward = Math.round(base1xReward * meta.multiplier);
  const firstReviewBonus = isFirstRewardedReview ? Math.max(0, config.first_review_bonus) : 0;
  return {
    base1xReward,
    baseReward,
    optionMultiplier: meta.multiplier,
    durationDays: meta.durationDays,
    firstReviewBonus,
    totalReward: baseReward + firstReviewBonus,
  };
}

export function calculateReviewRewardOptions(
  paidAmount: number,
  config: ReviewRewardConfig,
  isFirstRewardedReview = false,
) {
  const lifetime = calculateReviewRewardAmount(paidAmount, config, isFirstRewardedReview, 'LIFETIME');
  const sevenDays = calculateReviewRewardAmount(paidAmount, config, isFirstRewardedReview, '7D');
  const threeDays = calculateReviewRewardAmount(paidAmount, config, isFirstRewardedReview, '3D');

  return {
    base_1x: lifetime.base1xReward,
    first_review_bonus: lifetime.firstReviewBonus,
    lifetime: {
      option: 'LIFETIME' as RewardDurationOption,
      multiplier: 1,
      duration_days: null,
      points: lifetime.baseReward,
      first_review_bonus: lifetime.firstReviewBonus,
      total: lifetime.totalReward,
    },
    seven_days: {
      option: '7D' as RewardDurationOption,
      multiplier: 2,
      duration_days: 7,
      points: sevenDays.baseReward,
      first_review_bonus: sevenDays.firstReviewBonus,
      total: sevenDays.totalReward,
    },
    three_days: {
      option: '3D' as RewardDurationOption,
      multiplier: 3,
      duration_days: 3,
      points: threeDays.baseReward,
      first_review_bonus: threeDays.firstReviewBonus,
      total: threeDays.totalReward,
    },
    max_total: threeDays.totalReward,
  };
}
