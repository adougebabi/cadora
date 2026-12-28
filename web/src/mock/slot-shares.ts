import type { Bot, ProjectSlotShares, SlotOverride, Space, SpaceBot, SpaceProjectShare, Task, TaskSlotLimit } from '@/lib/types'

/** Mock of the server's slot shares: the same fields, worked out from the snapshot's own runs and queues. */

const activeOverride = (overrides: SlotOverride[], projectId: string) =>
  overrides.find(item => item.projectId === projectId && item.until > Date.now())

function boundBots(space: Space, bots: Bot[]) {
  return bots.filter(bot => bot.spaceId === space.id && !bot.deleted && bot.role !== 'pm')
}

function botEngine(space: Space, bot: Bot) {
  return space.engines.find(engine => engine.name === bot.engine && (!engine.limitBot || engine.limitBot === bot.id))
}

const botRuns = (space: Space, bot: Bot) =>
  space.running?.filter(run => run.kind !== 'integrate' && run.botId === bot.id).length ?? 0

const canStart = (space: Space, bot: Bot) => bot.enabled && botEngine(space, bot)?.state !== 'limited'

function projectShares(space: Space, bots: Bot[], overrides: SlotOverride[]): SpaceProjectShare[] {
  const team = boundBots(space, bots)
  const ids = new Set([...space.projects, ...Object.keys(space.runningByProject ?? {})])
  const demands = [...ids].map(projectId => {
    const own = team.filter(bot => bot.projectId === projectId)
    const queued = own.reduce((sum, bot) => sum + (space.queuedByBot?.[bot.id] ?? 0), 0)
    const ready = own.filter(bot => canStart(space, bot)).reduce((sum, bot) => sum + (space.queuedByBot?.[bot.id] ?? 0), 0)
    const running = space.runningByProject?.[projectId] ?? 0
    return { projectId, running, queued, need: running + ready, share: 0, priorityUntil: activeOverride(overrides, projectId)?.until }
  })
  // Hand out the slots one at a time: priority first, then the smallest share so far, then the most already running.
  for (let left = space.slots; left > 0; left--) {
    const next = demands.filter(item => item.share < item.need).sort((a, b) =>
      Number(!!b.priorityUntil) - Number(!!a.priorityUntil) || a.share - b.share || b.running - a.running)[0]
    if (!next) break
    next.share++
  }
  const granted = demands.reduce((sum, item) => sum + item.share, 0)
  return demands.map(({ projectId, running, queued, share, priorityUntil }) => ({
    projectId, running, queued, share, available: Math.max(0, space.slots - (granted - share)),
    others: Math.max(0, space.slotsUsed - running),
    ...(priorityUntil ? { priorityUntil } : {}),
  }))
}

function spaceBots(space: Space, bots: Bot[], shares: SpaceProjectShare[]): SpaceBot[] {
  const team = boundBots(space, bots)
  return team.map(bot => {
    const available = shares.find(item => item.projectId === bot.projectId)?.available
    const queued = space.queuedByBot?.[bot.id] ?? 0
    const engine = botEngine(space, bot)
    const limited = engine?.state === 'limited'
    // Developers split what the project may use here; other roles may use all of it.
    const sharing = team.filter(item => item.projectId === bot.projectId && item.role === 'dev'
      && canStart(space, item) && (space.queuedByBot?.[item.id] ?? 0) > 0)
    const position = sharing.indexOf(bot)
    let slotLimit = available
    if (available != null && bot.role === 'dev') {
      slotLimit = position < 0 ? botRuns(space, bot)
        : Math.floor(available / sharing.length) + Number(position < available % sharing.length)
    }
    return { id: bot.id, projectId: bot.projectId, slotLimit, queued, limited, ...(limited ? { engine: engine!.name, until: engine!.until } : {}) }
  })
}

/** GET /spaces: adds projectShares and the per-bot shares. A space that is not online has no shares to report. */
export function withProjectShares(spaces: Space[], bots: Bot[], overrides: SlotOverride[]): Space[] {
  return spaces.map(space => {
    if (space.state !== 'online' || space.slots == null) return space
    const shares = projectShares(space, bots, overrides)
    return { ...space, projectShares: shares, bots: spaceBots(space, bots, shares) }
  })
}

/** GET /projects/{p}/slot-shares */
export function projectSlotShares(spaces: Space[], bots: Bot[], projectId: string): ProjectSlotShares {
  const rows = spaces.flatMap(space => {
    const own = space.projectShares?.find(item => item.projectId === projectId)
    if (!own) return []
    const others = space.projectShares!.reduce((sum, item) => item.projectId === projectId ? sum : sum + item.running, 0)
    const plans = boundBots(space, bots).filter(bot => bot.projectId === projectId && bot.role === 'dev').map(bot => {
      const entry = space.bots?.find(item => item.id === bot.id)
      const target = entry?.slotLimit ?? 0
      const running = botRuns(space, bot)
      return {
        botId: bot.id, queued: entry?.queued ?? 0, running, hasQuota: !entry?.limited, basis: '', utilization: 0, lastStart: 0,
        guaranteed: target, flexible: 0, target, additional: Math.max(0, target - running),
        reason: entry?.limited ? '当前没有可用额度或引擎，恢复后重算' : entry?.queued ? `本项目在这台空间可用 ${own.available} 个槽位` : '没有可排队的任务',
      }
    })
    return [{
      spaceId: space.id, slots: space.slots, running: own.running, share: own.share, available: own.available, others,
      reason: others ? `其他项目占用 ${others} 个槽位` : '只有本项目在用', bots: plans, occupied: space.slotsUsed,
    }]
  })
  const total = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((sum, row) => sum + pick(row), 0)
  return {
    total: total(row => row.slots), occupied: total(row => row.occupied), offlineFree: 0,
    free: total(row => Math.max(0, row.slots - row.occupied)),
    eligible: total(row => row.bots.filter(bot => bot.queued > 0 && bot.hasQuota).length), flexible: 0,
    bots: rows.flatMap(row => row.bots),
    spaces: rows.map(({ occupied: _, ...row }) => row),
  }
}

/** The slotLimit of GET /projects/{p}/tasks: only for a queued task held back by slots. */
export function taskSlotLimit(task: Task, spaces: Space[], bots: Bot[], overrides: SlotOverride[]): TaskSlotLimit | undefined {
  if (task.state !== 'ready' || task.kind === 'parent' || task.queueWait || !task.queueRank) return undefined
  const bot = bots.find(item => item.id === task.botId)
  const space = spaces.find(item => item.id === bot?.spaceId)
  const own = space?.projectShares?.find(item => item.projectId === task.projectId)
  if (!bot || !space || !own || !canStart(space, bot)) return undefined
  const base = { spaceId: space.id, used: space.slotsUsed, limit: space.slots, projectRunning: own.running }
  if (space.slotsUsed < space.slots) {
    const share = space.bots?.find(item => item.id === bot.id)?.slotLimit
    return bot.role === 'dev' && share != null && botRuns(space, bot) >= share ? { ...base, kind: 'bot_share', overridable: false } : undefined
  }
  if (!space.projectShares!.some(item => item.projectId !== task.projectId && (item.running || item.queued))) {
    return { ...base, kind: 'space_full', overridable: false }
  }
  const override = activeOverride(overrides, task.projectId)
  return { ...base, kind: 'project_turn', overridable: !override, ...(override ? { overrideId: override.id, until: override.until } : {}) }
}
