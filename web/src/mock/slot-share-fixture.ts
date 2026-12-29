import type { Bot, SlotRun, Space } from '@/lib/types'

/**
 * T-816 slot share scenarios: `#/...?mock-slot-shares=shared|full|unknown` (in the hash route's query).
 * The scenario sets slots, runs and queues; mock/slot-shares.ts works out the shares from them as usual.
 * It is read once per page load, so it survives in-app navigation.
 *
 * - shared: two projects use the same spaces and slots are still free.
 * - full: every slot is taken, and one project holds none on one space (a real 0).
 * - unknown: like shared, but the server does not send the share fields.
 */
export type SlotShareScenario = 'shared' | 'full' | 'space-full' | 'unknown'

interface Load { slots: number; runs: Record<string, number>; queued: Record<string, number> }

const shared: Record<string, Load> = {
  'demo-node-amber': { slots: 4, runs: { 'mist-tide-dev-1': 1, 'cad-dev': 2 }, queued: { 'mist-tide-dev-1': 3, 'cad-dev': 2 } },
  'demo-node-ivory': { slots: 3, runs: { 'mist-tide-dev-2': 1, 'mist-tide-verify-1': 1 }, queued: {} },
}
const LOADS: Record<SlotShareScenario, Record<string, Load>> = {
  shared,
  full: {
    'demo-node-amber': { slots: 4, runs: { 'mist-tide-dev-1': 2, 'cad-dev': 2 }, queued: { 'mist-tide-dev-1': 3, 'cad-dev': 2 } },
    'demo-node-ivory': { slots: 2, runs: { 'cad-qa': 2 }, queued: {} },
  },
  'space-full': {
    'demo-node-amber': shared['demo-node-amber'],
    'demo-node-ivory': { slots: 2, runs: { 'mist-tide-dev-2': 2 }, queued: { 'mist-tide-dev-2': 1 } },
  },
  unknown: shared,
}

function readScenario(): SlotShareScenario | undefined {
  const query = globalThis.location?.hash.split('?')[1]
  const name = query ? new URLSearchParams(query).get('mock-slot-shares') : null
  return name && Object.hasOwn(LOADS, name) ? name as SlotShareScenario : undefined
}

export const slotShareScenario = readScenario()

/** Replaces the worker runs, queues and slots of the scenario's spaces. Merge slots and merge runs stay as they are. */
export function withSlotShareLoad(spaces: Space[], bots: Bot[], scenario = slotShareScenario): Space[] {
  if (!scenario) return spaces
  const now = Date.now()
  return spaces.map(space => {
    const load = LOADS[scenario][space.id]
    if (!load) return space
    const runs = Object.entries(load.runs).flatMap(([botId, count]) => {
      const bot = bots.find(item => item.id === botId)
      return bot ? Array.from({ length: count }, (_, index): SlotRun => ({
        runId: `R-t816-${botId}-${index + 1}`, taskId: `T-t816-${botId}-${index + 1}`, projectId: bot.projectId, projectKnown: true,
        title: `份额演示任务 ${index + 1}`, kind: bot.role === 'verify' ? 'verify' : 'dev', botId, bot: bot.name,
        startedAt: now, lastActivity: now, stalled: false,
      })) : []
    })
    const runningByProject: Record<string, number> = {}
    for (const run of runs) runningByProject[run.projectId!] = (runningByProject[run.projectId!] ?? 0) + 1
    const queuedByBot = Object.fromEntries(Object.keys(space.queuedByBot ?? {}).map(id => [id, load.queued[id] ?? 0]))
    return {
      ...space, slots: load.slots, slotsUsed: runs.length, runningByProject, runningUnknown: 0,
      queuedByBot: { ...queuedByBot, ...load.queued },
      running: [...runs, ...(space.running ?? []).filter(run => run.kind === 'integrate')],
      engines: space.engines.map(({ limitBot: _bot, limitBotName: _name, ...engine }) =>
        engine.state === 'limited' ? { ...engine, state: 'ok' as const, until: undefined, limitReason: undefined, affectedCount: 0 } : engine),
    }
  })
}

/** The unknown scenario: a server that does not send the share fields yet. */
export function withoutSlotShares(spaces: Space[], scenario = slotShareScenario): Space[] {
  if (scenario !== 'unknown') return spaces
  return spaces.map(({ projectShares: _, ...space }) => ({ ...space, bots: space.bots?.map(({ slotLimit: _limit, ...bot }) => bot) }))
}
