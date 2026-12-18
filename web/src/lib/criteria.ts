// Acceptance criteria by what proves them, and the kinds of a rejection note (docs/task-detail-content.md).
import { hasValue } from '@/lib/task-detail'
import type { Criterion, RejectCategory } from '@/lib/types'

export const rejectCategories: { value: RejectCategory; label: string }[] = [
  { value: 'visual', label: '视觉' },
  { value: 'requirement', label: '需求理解' },
  { value: 'regression', label: '回归' },
  { value: 'process', label: '流程' },
  { value: 'other', label: '其他' },
]
export const categoryName = Object.fromEntries(rejectCategories.map(c => [c.value, c.label])) as Record<RejectCategory, string>

/** What a criterion rests on: proved by a check, judged only by the AI verify bot, or not proved at all. */
export function criterionProof(c: Criterion): 'check' | 'ai' | 'none' | 'fail' {
  if (c.status === 'fail' || c.status === 'error') return 'fail'
  if (c.status === 'pass' || c.status === 'baseline_fail') return c.proof === 'ai' ? 'ai' : 'check'
  return 'none'
}

/** Criteria that pass without a machine proving them: the ones he has to judge himself. */
export function unproven(criteria: Criterion[]) {
  return criteria.filter(c => hasValue(c.text) && criterionProof(c) !== 'check')
}

