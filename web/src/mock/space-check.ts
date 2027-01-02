import type { ProjectCheck } from '@/lib/types'

// Injection for access checks that take time (T-928): ?space-check=<scenario id>, in the page query or in the
// hash route's query. Without it a recheck answers at once, as before. Rechecking starts the scenario.
//   pass      the space answers after 3 s
//   timeout   the space never picks the check up: the server concludes after the timeout, every time
//   recover   the first recheck times out, the retry passes
//   lost      the page can no longer read the result while the check is pending
export const spaceCheckScenarios = ['pass', 'timeout', 'recover', 'lost'] as const
export type SpaceCheckScenario = (typeof spaceCheckScenarios)[number]

const TIMEOUT_MS = 6000
const ANSWER_MS = 3000
const requests = new Map<string, { at: number; count: number }>()

export function spaceCheckScenario(loc: Pick<Location, 'search' | 'hash'> | undefined = globalThis.location): SpaceCheckScenario | null {
  if (!loc) return null
  const value = new URLSearchParams(loc.hash.split('?')[1] ?? '').get('space-check') ?? new URLSearchParams(loc.search).get('space-check')
  return spaceCheckScenarios.find(s => s === value) ?? null
}

export function requestSpaceCheck(projectId: string, spaceIds: string[]) {
  if (!spaceCheckScenario()) return
  for (const id of spaceIds) {
    const key = `${projectId}/${id}`
    requests.set(key, { at: Date.now(), count: (requests.get(key)?.count ?? 0) + 1 })
  }
}

/** What the server would say about the checks requested in this scenario. */
export function injectSpaceCheck(projectId: string, checks: ProjectCheck[], scenario: SpaceCheckScenario | null): ProjectCheck[] {
  if (!scenario) return checks
  return checks.map(c => {
    const request = requests.get(`${projectId}/${c.spaceId}`)
    if (!request) return c
    const waitedMs = Date.now() - request.at
    if (scenario === 'lost' && waitedMs > 1000) throw new Error('offline')
    const answers = scenario === 'pass' || (scenario === 'recover' && request.count > 1)
    if (answers && waitedMs >= ANSWER_MS) return { ...c, at: request.at + ANSWER_MS, items: c.items.map(i => ({ key: i.key, ok: true })) }
    if (waitedMs < TIMEOUT_MS) return { ...c, pending: true, waitedMs, timeoutMs: TIMEOUT_MS }
    return {
      ...c, items: [], waitedMs, timeoutMs: TIMEOUT_MS,
      failure: { code: 'not_picked', message: `节点无响应：${TIMEOUT_MS / 1000} 秒内没有领取检查。请确认空间程序在运行，然后重试。` },
    }
  })
}
