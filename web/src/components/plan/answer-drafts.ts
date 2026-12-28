import type { PlanVersion, TechPlan } from '@/lib/types'

export type PlanQuestionItem = NonNullable<TechPlan['questions']>[number]
export type Draft = { choice: string; note: string }

/** The answer typed under a question of this version (question is 1-based). */
export function cardAnswer(v: PlanVersion, question: number) {
  return v.answers?.findLast(a => a.version === v.version && a.question === question && !a.messageId)
}

/** A saved answer that starts with an option's label reads back as that option plus the rest as a note. */
export function toDraft(q: PlanQuestionItem, text = ''): Draft {
  for (const o of q.options ?? []) {
    if (text === o.label) return { choice: o.label, note: '' }
    if (text.startsWith(o.label + '：')) return { choice: o.label, note: text.slice(o.label.length + 1) }
  }
  return { choice: '', note: text }
}

export const fromDraft = ({ choice, note }: Draft) => choice ? (note.trim() ? `${choice}：${note}` : choice) : note.trim()
