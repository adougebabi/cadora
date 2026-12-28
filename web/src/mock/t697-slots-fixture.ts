import type { Bot, Space, SlotRun } from '@/lib/types'

/**
 * T-697 browser regression fixture: `#/...?t697-slots=mixed|merge-only|ordinary-only` replaces the mist-tide
 * runs and merge slot counts in the mock space snapshot. Without the hash parameter the snapshot is returned as is.
 */
const PROJECT = 'mist-tide'

/** A mist-tide team bot that carries a fixture run, on the space it runs on. */
interface MockSpaceRun {
  id: string
  name: string
  spaceId: string
}

interface Scenario {
  ordinary: number
  merge: number
  mergeQueued: number
}

const SCENARIOS: Record<string, Scenario> = {
  // Merge queue counts differ from the default demo data (1/1, queue 2), so a test can tell the scenario is active.
  mixed: { ordinary: 2, merge: 1, mergeQueued: 3 },
  'merge-only': { ordinary: 0, merge: 1, mergeQueued: 1 },
  'ordinary-only': { ordinary: 2, merge: 0, mergeQueued: 0 },
}

const ORDINARY_KINDS = ['dev', 'verify']

function scenario(): Scenario | undefined {
  const query = globalThis.location?.hash.split('?')[1]
  const name = query ? new URLSearchParams(query).get('t697-slots') : null
  return name ? SCENARIOS[name] : undefined
}

export function withT697Slots(snapshot: Space[], team: Bot[]): Space[] {
  const picked = scenario()
  if (!picked) return snapshot
  const online = new Set(snapshot.filter(space => space.state === 'online').map(space => space.id))
  const bots: MockSpaceRun[] = team
    .filter(bot => bot.projectId === PROJECT && bot.role !== 'pm' && !bot.deleted && bot.enabled && bot.spaceId && online.has(bot.spaceId))
    .map(bot => ({ id: bot.id, name: bot.name, spaceId: bot.spaceId! }))
  if (bots.length < 2) return snapshot
  const now = Date.now()
  const run = (bot: MockSpaceRun, id: string, kind: string, title: string) => ({
    spaceId: bot.spaceId,
    run: { runId: `R-T697-${id}`, taskId: `T-T697-${id}`, projectId: PROJECT, title, kind, botId: bot.id,
      bot: bot.name, startedAt: now, lastActivity: now, stalled: false } satisfies SlotRun,
  })
  const runs = [
    ...ORDINARY_KINDS.slice(0, picked.ordinary).map((kind, i) => run(bots[i], `ordinary-${i + 1}`, kind, `普通运行 ${i + 1}`)),
    ...(picked.merge ? [run(bots[0], 'merge', 'integrate', '合并运行')] : []),
  ]
  const mergeSpace = bots[0].spaceId
  return snapshot.map(space => {
    if (!space.projects.includes(PROJECT) && space.id !== mergeSpace) return space
    const running = [
      // Merges without a project would add to the scenario's merge count.
      ...(space.running ?? []).filter(r => r.projectId !== PROJECT && !(r.kind === 'integrate' && !r.projectId)),
      ...runs.filter(r => r.spaceId === space.id).map(r => r.run),
    ]
    const merges = running.filter(r => r.kind === 'integrate').length
    const ordinary = running.filter(r => r.kind !== 'integrate' && r.projectId === PROJECT).length
    const { [PROJECT]: _, ...others } = space.runningByProject ?? {}
    return {
      ...space,
      running,
      runningByProject: ordinary ? { ...others, [PROJECT]: ordinary } : others,
      slotsUsed: running.length - merges,
      mergeSlots: {
        limit: space.mergeSlots?.limit ?? 1,
        used: merges,
        queued: space.id === mergeSpace ? picked.mergeQueued : 0,
      },
    }
  })
}
