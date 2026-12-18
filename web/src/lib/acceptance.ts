import type { AcceptanceItem, AcceptanceResult, ResultCardMessage, Task } from './types'

// Structured verification results (T-328). Records and cards from before T-328 have none, and any field
// may be missing or malformed: readAcceptance returns undefined for anything it cannot show item by item,
// and callers fall back to the one-line summary they always had.

const states = new Set(['running', 'passed', 'failed', 'stopped'])

function readItem(raw: unknown, index: number): AcceptanceItem | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.passed !== 'boolean') return undefined
  const id = typeof r.id === 'string' ? r.id : ''
  const description = typeof r.description === 'string' && r.description.trim() ? r.description.trim() : id
  if (!description) return undefined
  return {
    no: typeof r.no === 'number' && r.no > 0 ? r.no : index + 1,
    id,
    description,
    passed: r.passed,
    status: typeof r.status === 'string' ? r.status : undefined,
    reason: !r.passed && typeof r.reason === 'string' ? r.reason.trim() : '',
    criteria: Array.isArray(r.criteria) ? r.criteria.filter((c): c is string => typeof c === 'string') : undefined,
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** A usable structured result, or undefined (show the old summary). Items that cannot be read are dropped. */
export function readAcceptance(raw: unknown): AcceptanceResult | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.state !== 'string' || !states.has(r.state)) return undefined
  const items = Array.isArray(r.items) ? r.items.map(readItem).filter((x): x is AcceptanceItem => !!x) : undefined
  return {
    state: r.state as AcceptanceResult['state'],
    spaceName: str(r.spaceName),
    runId: str(r.runId),
    summary: str(r.summary),
    items,
    unverified: num(r.unverified),
    current: num(r.current),
    total: num(r.total),
    startedAt: num(r.startedAt),
    endedAt: num(r.endedAt),
    elapsedSec: num(r.elapsedSec),
    reworkCount: num(r.reworkCount),
    botId: str(r.botId),
    botName: str(r.botName),
    escalated: r.escalated === true,
    autoMerge: r.autoMerge === true,
    mergeSha: str(r.mergeSha),
    targetBranch: str(r.targetBranch),
  }
}

/** "42 秒", "3 分 05 秒", "1 小时 02 分"; undefined when unknown (never shown as 0). */
export function formatElapsed(sec?: number): string | undefined {
  if (sec === undefined) return undefined
  const s = Math.floor(sec)
  if (s < 60) return `${s} 秒`
  const pad = (n: number) => String(n).padStart(2, '0')
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${pad(s % 60)} 秒`
  return `${Math.floor(s / 3600)} 小时 ${pad(Math.floor((s % 3600) / 60))} 分`
}

/** "第 2/5 项" while running; undefined when the space has not reported progress. */
export function progressText(a: AcceptanceResult): string | undefined {
  if (!a.total) return undefined
  return `第 ${Math.max(1, Math.min(a.current ?? 1, a.total))}/${a.total} 项`
}

/** Checks that count against the change (a check already failing on the target branch does not). */
export function failedItems(a: AcceptanceResult): AcceptanceItem[] {
  return (a.items ?? []).filter(i => !i.passed && i.status !== 'baseline_fail' && i.status !== 'unverified')
}

/** Criteria nothing proved: neither passed nor failed, the person has to look. */
export function unverifiedItems(a: AcceptanceResult): AcceptanceItem[] {
  return (a.items ?? []).filter(i => i.status === 'unverified')
}

export function acceptanceComparison(evidence: ResultCardMessage['evidence']) {
  type Image = NonNullable<ResultCardMessage['evidence']>[number]
  const targets = new Map<string, Partial<Record<'before' | 'after', Image>>>()
  for (const image of evidence ?? []) {
    if (image.kind !== 'screenshot' || !image.artifactId) continue
    const phase = / · (改动前|改动后)(?: · \d+px)?$/.exec(image.label)
    const side = image.comparison ?? (phase && (phase[1] === '改动前' ? 'before' : 'after'))
    if (!side) continue
    // Historical reports encode the phase in the label. Pair only the same target and viewport.
    const target = phase ? image.label.slice(0, phase.index) : image.label.replace(/^(改动前|改动后).*$/, '')
    const key = JSON.stringify([target, image.viewport])
    const pair = targets.get(key) ?? {}
    pair[side] ??= image
    targets.set(key, pair)
  }
  return [...targets.values()].find(pair => pair.before && pair.after) ?? targets.values().next().value
}

export function eligibleAcceptanceDecision(m: ResultCardMessage) {
  if (!m.conversationId.startsWith('group:') || m.phase !== 'result' || m.development || m.commit || m.unverifiedMerge) return
  const result = readAcceptance(m.acceptanceResult)
  if (result?.state === 'passed' && !result.autoMerge && !m.unverified && !result.unverified && !unverifiedItems(result).length) return result
}

export function acceptanceDecision(m: ResultCardMessage, task?: Task) {
  const result = eligibleAcceptanceDecision(m)
  if (!result) return
  const explicit = m.actions?.some(action => action.id === 'merge')
  const currentManualRun = result.runId && result.runId === task?.acceptanceResult?.runId && !task.acceptanceResult.autoMerge
  if (explicit || currentManualRun) return result
}
