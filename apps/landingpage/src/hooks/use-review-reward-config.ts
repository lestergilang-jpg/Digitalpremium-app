'use client'

import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import {
  DEFAULT_REVIEW_REWARD_CONFIG,
  type ReviewRewardConfig,
} from '@/lib/review-reward'

export function useReviewRewardConfig(tenantId?: string | null) {
  return useQuery<ReviewRewardConfig>({
    queryKey: ['review-reward-config', tenantId || 'default'],
    queryFn: async () => {
      try {
        const { data } = await api.get<ReviewRewardConfig>('/public/customer/review-reward-config')
        return data || DEFAULT_REVIEW_REWARD_CONFIG
      } catch {
        return DEFAULT_REVIEW_REWARD_CONFIG
      }
    },
    staleTime: 1000 * 60 * 5,
  })
}
