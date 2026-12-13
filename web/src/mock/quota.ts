// Demo quota usage (T-76). Two shared accounts: Claude Code on Mac (engine reports its windows) and Codex
// on VPS-A (no windows, paused by a local judgement). Add ?quota=timeout or ?quota=empty to the page URL
// to see the timeout and no-runs states.
import { apiStops, apiResetAt } from './data'
import { ApiError } from '@/lib/http'
import type { AccountQuota, BotQuota, BotShare, LimitEvent, ProjectQuota, QuotaWindowKey, QuotaWindowView, TokenTotals } from '@/lib/types'

const hour = 3_600_000
const windows: Record<QuotaWindowKey, { label: string; ms: number; scale: number }> = {
  '5h': { label: '近 5 小时', ms: 5 * hour, scale: 1 },
  '24h': { label: '近 24 小时', ms: 24 * hour, scale: 2.6 },
  '7d': { label: '近 7 天', ms: 7 * 24 * hour, scale: 9 },
}

function view(key: QuotaWindowKey): QuotaWindowView {
  const w = windows[key] ?? windows['5h']
  const end = Date.now()
  return { key, label: w.label, start: end - w.ms, end }
}

function mode() {
  return typeof location === 'undefined' ? '' : new URLSearchParams(location.search).get('quota') ?? ''
}

const share = (botId: string, name: string, projectId: string, runs: number, unknown: number, input: number, output: number, scale: number, unknownReason?: string): BotShare => {
  const r = Math.max(1, Math.round(runs * Math.sqrt(scale)))
  const u = unknown ? Math.max(1, Math.round(unknown * Math.sqrt(scale))) : 0
  return { botId, name, projectId, runs: r + u, knownRuns: r, unknownRuns: u, input: Math.round(input * scale), output: Math.round(output * scale), cached: Math.round(input * scale * 0.6), unknownReason: u ? unknownReason : undefined }
}

function total(bots: BotShare[]): TokenTotals {
  const t: TokenTotals = { runs: 0, knownRuns: 0, unknownRuns: 0, input: 0, output: 0, cached: 0 }
  for (const b of bots) {
    t.runs += b.runs
    t.knownRuns += b.knownRuns
    t.unknownRuns += b.unknownRuns
    t.input += b.input
    t.output += b.output
    t.cached += b.cached
    t.unknownReason ??= b.unknownReason
  }
  return t
}

const restored = new Set<string>()

export function restoreLimit(spaceId: string, engine: string) {
  restored.delete(spaceId + ':' + engine)
}

export function markReset(spaceId: string, engine: string) {
  restored.add(spaceId + ':' + engine)
}

function accounts(scale: number): AccountQuota[] {
  if (mode() === 'empty') scale = 0
  const now = Date.now()
  const claudeBots = scale
    ? [
        share('cc-dev-2', '小克', 'cc', 4, 0, 812_000, 64_300, scale),
        share('cc-design-1', '阿绘', 'cc', 1, 1, 236_500, 21_800, scale, 'Claude Code 没跑完就结束了，没有返回 token 用量'),
      ]
    : []
  const codexBots = scale
    ? [
        share('cc-dev-1', '码头', 'cc', 2, 1, 418_000, 37_900, scale, 'Codex 因额度不足提前结束，没有返回 token 用量'),
        share('cad-dev', 'Codex Bot', 'cadora', 1, 0, 151_200, 12_400, scale),
      ]
    : []
  const apiBots = scale ? [share('cc-dev-2', '小克', 'cc', 1, 0, 24600, 3200, 1)] : []
  return [
    ...[apiStops[0], apiStops[2]].map((item): AccountQuota => {
      const bots = item.spaceId === 'mac' ? apiBots : []
      const limited = !restored.has(item.spaceId + ':API 引擎') && (item.failure === 'balance' || now < apiResetAt)
      return {
        spaceId: item.spaceId, spaceName: item.spaceId === 'mac' ? 'Mac' : 'VPS-A', engine: 'API 引擎',
        state: limited ? 'limited' : 'unknown', windows: [], limitSource: 'engine',
        limitedUntil: limited && item.failure === 'rate' ? apiResetAt : undefined,
        limitReason: limited ? item.reason : undefined, reason: '服务商未返回可用额度', total: total(bots), bots,
      }
    }),
    {
      spaceId: 'mac', spaceName: 'Mac mini', engine: 'Claude Code', state: 'ok',
      windows: [
        { name: 'five_hour', utilization: 0.42, status: 'allowed', resetAt: now + 2.3 * hour },
        { name: 'seven_day', utilization: 0.18, status: 'allowed', resetAt: now + 86 * hour },
      ],
      checkedAt: now - 4 * 60_000, total: total(claudeBots), bots: claudeBots,
    },
    {
      spaceId: 'vps-a', spaceName: 'VPS-A', engine: 'Codex', state: restored.has('vps-a:Codex') ? 'unknown' : 'limited',
      reason: 'Codex 不返回订阅额度余量，只能看 token 消耗', windows: [],
      limitedUntil: now + 1.2 * hour, limitSource: 'local',
      limitReason: '引擎报错匹配限额关键词，账号未上报，窗口未上报，剩余 未知 / 上限 未知，详见 R-88 日志',
      total: total(codexBots), bots: codexBots,
    },
  ]
}

const limits = (): LimitEvent[] => [
  ...[apiStops[0], apiStops[2]].map((item): LimitEvent => ({
    runId: 'R-' + item.id.slice(2), at: apiResetAt - 30 * 60_000, engine: 'API 引擎',
    spaceName: item.spaceId === 'mac' ? 'Mac' : 'VPS-A', source: 'engine', kind: item.failure,
    detail: item.reason, raw: item.raw, resetAt: item.failure === 'rate' ? apiResetAt : undefined,
  })),
  {
    runId: 'R-88', at: Date.now() - 40 * 60_000, engine: 'Codex', spaceName: 'VPS-A', source: 'local', kind: 'text',
    detail: '引擎报错匹配限额关键词，账号未上报，窗口未上报，剩余 未知 / 上限 未知，详见 R-88 日志',
    raw: "You've hit your usage limit. Upgrade to Pro (https://openai.com/chatgpt/pricing) or try again at 2:13 PM.",
  },
  {
    runId: 'R-61', at: Date.now() - 30 * hour, engine: 'Claude Code', spaceName: 'Mac mini', source: 'engine', kind: 'rate_limit_event',
    detail: '引擎报告窗口受限，账号未上报，5 小时窗口，剩余 0% / 上限 100%，详见 R-61 日志', resetAt: Date.now() - 27 * hour,
    raw: '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","rateLimitType":"five_hour","resetsAt":1797000000,"unifiedWindows":{"five_hour":{"utilization":1,"status":"rejected"}}}}',
  },
]

async function delay<T>(v: T): Promise<T> {
  await new Promise((r) => setTimeout(r, 300))
  if (mode() === 'timeout') throw new ApiError(504, 'TIMEOUT', '用量查询超时，任务运行不受影响，请稍后重试')
  return structuredClone(v)
}

export function projectQuota(_projectId: string, key: QuotaWindowKey): Promise<ProjectQuota> {
  const w = view(key)
  return delay({ window: w, accounts: accounts(windows[w.key].scale) })
}

export function botQuota(bot: { id: string; engine: string }, key: QuotaWindowKey): Promise<BotQuota> {
  const w = view(key)
  if (bot.engine.startsWith('脚本')) return delay({ botId: bot.id, engine: bot.engine, window: w, usage: total([]), accounts: [], limits: [], noQuota: true })
  const mine = accounts(windows[w.key].scale).filter((a) => a.engine === bot.engine && (bot.engine === 'API 引擎' || a.bots.some((b) => b.botId === bot.id) || mode() === 'empty'))
  const fallback: AccountQuota[] = mine.length
    ? mine
    : [{ spaceId: 'vps-a', spaceName: 'VPS-A', engine: bot.engine, state: 'unknown', reason: `${bot.engine} 不返回订阅额度余量，只能看 token 消耗`, windows: [], total: total([]), bots: [] }]
  const usage = total(mine.flatMap((a) => a.bots.filter((b) => b.botId === bot.id)))
  return delay({ botId: bot.id, engine: bot.engine, window: w, usage, accounts: fallback, limits: limits().filter((l) => l.at >= w.start && l.engine === bot.engine && mine.some((a) => a.spaceName === l.spaceName)) })
}
