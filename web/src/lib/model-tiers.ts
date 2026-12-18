// Global model tiers (设置 → 模型档位): per engine, the model and thinking effort a bot takes on small,
// medium and large work when its own rung says 「默认」. A rung overridden in a project keeps its own.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './backend'
import type { ModelTier, TaskSize } from './types'

/** GET/PUT /model-tiers: engine key → size → rung. Missing engines or sizes were never saved. */
export type GlobalTiers = Record<string, Partial<Record<TaskSize, ModelTier>>>

export const useGlobalTiers = () => useQuery({ queryKey: ['model-tiers'], queryFn: api.modelTiers })

export function useSaveGlobalTiers() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (tiers: GlobalTiers) => api.saveModelTiers(tiers),
    onSuccess: v => qc.setQueryData(['model-tiers'], v),
  })
}
