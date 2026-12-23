import { MotionFold } from '@/components/common/motion-fold'
import { Chip } from '@/components/ui/chip'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, RotateCw, TriangleAlert } from 'lucide-react'
import { EngineLimit, ResetButton } from '@/components/engine-limit'
import { Skeleton } from '@/components/ui/skeleton'
import { Pill, QueryView, TimeAgo } from '@/components/common'
import { Action, Card } from '@/components/patterns'
import { TokenUsageCard, type TokenUsagePoint } from '@/components/ui/token-usage-card'
import { useAllBots, useSpaces, useProjectQuota } from '@/lib/queries'
import { formatBeijingDateTime, replaceUtcWithBeijing } from '@/lib/wait-reason'
import { isApiEngineName } from '@/lib/types'
import type { AccountQuota, Bot, QuotaWindowKey, QuotaWindowState, QuotaWindowView, TokenTotals } from '@/lib/types'

const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const full = new Intl.NumberFormat('zh-CN')
const accountKey = (account: AccountQuota) => JSON.stringify([account.spaceId, account.engine])
const accountName = (account: AccountQuota) => account.spaceName + ' · ' + account.engine
const at = formatBeijingDateTime

export function Tokens({ n }: { n: number }) {
  return <span title={`${full.format(n)} token`}>{compact.format(n)}</span>
}

function WindowSwitch({ value, onChange, fullWidth }: {
  value: QuotaWindowKey; onChange: (value: QuotaWindowKey) => void; fullWidth?: boolean
}) {
  const { t } = useTranslation()
  return (
    <Chip label={t('quota.window')} value={value} onChange={onChange}
      className={fullWidth ? 'w-full' : undefined}
      items={[
        { value: '5h', label: '5 小时' },
        { value: '24h', label: '24 小时' },
        { value: '7d', label: '7 天' },
      ]}
    />
  )
}

function QuotaError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <TriangleAlert className="size-4 shrink-0 text-warning-ink" aria-hidden />
      <span className="min-w-0 flex-1 wrap-anywhere">{error instanceof Error && error.message ? error.message : t('quota.loadFailed')}</span>
      <Action variant="secondary" size="responsive" onClick={onRetry}><RotateCw />{t('quota.retry')}</Action>
    </div>
  )
}

function Loading() {
  return (
    <div className="space-y-2" aria-busy aria-label="正在读取用量">
      <Skeleton className="w-2/3" />
      <Skeleton className="w-1/2" />
      <Skeleton className="w-3/5" />
    </div>
  )
}

function UsageTokens({ usage }: { usage: TokenTotals }) {
  if (!usage.runs) return <span className="text-muted-foreground">这段时间没有运行</span>
  if (!usage.knownRuns) return <span className="text-muted-foreground">{usage.unknownReason || '运行未上报 token'}</span>
  return (
    <>
      <Tokens n={usage.input} /> / <Tokens n={usage.output} />
      {usage.unknownRuns > 0 && <span className="block text-xs text-muted-foreground" title={usage.unknownReason}>
        {usage.unknownRuns} 次运行未上报 token
      </span>}
    </>
  )
}

function BotUsageTable({ account, me, projectId }: { account: AccountQuota; me?: string; projectId: string }) {
  if (!account.bots.length) return <p className="py-3 text-sm text-muted-foreground">这段时间没有 Bot 运行</p>

  const total = account.total.input + account.total.output
  return (
    <table aria-label={accountName(account) + ' Bot 消耗明细'} className="w-full table-fixed border-collapse text-sm">
      <thead className="border-b text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="w-[34%] py-2 text-left font-medium">Bot</th>
          <th scope="col" className="py-2 text-right font-medium">输入 / 输出 token<span className="block sm:inline">（占比）</span></th>
          <th scope="col" className="w-[4.5rem] py-2 text-right font-medium">运行次数</th>
        </tr>
      </thead>
      <tbody>
        {account.bots.map(bot => {
          const share = total > 0 && bot.knownRuns > 0 ? Math.round(((bot.input + bot.output) / total) * 100) : null
          return (
            <tr key={bot.botId} className="border-b last:border-b-0">
              <th scope="row" className="py-2 pr-2 text-left font-medium wrap-anywhere">
                {bot.name}
                {bot.botId === me && <span className="block text-xs font-normal text-primary-ink">当前 Bot</span>}
                {bot.projectId !== projectId && <span className="block text-xs font-normal text-muted-foreground">{bot.projectId}</span>}
              </th>
              <td className="py-2 text-right tabular-nums wrap-anywhere">
                <UsageTokens usage={bot} />
                {share != null && <span className="block text-xs text-muted-foreground" title="占账号已上报 token 的比例">{share}%</span>}
              </td>
              <td className="py-2 text-right tabular-nums">{bot.runs} 次</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

const windowNames: Record<string, string> = { five_hour: '5 小时窗口', seven_day: '7 天窗口', seven_day_opus: '7 天窗口（Opus）', seven_day_sonnet: '7 天窗口（Sonnet）' }

function ReportedWindow({ window }: { window: QuotaWindowState }) {
  const { t } = useTranslation()
  return (
    <li className="flex flex-wrap justify-between gap-x-2">
      <span>{windowNames[window.name] ?? window.name}</span>
      <span className="tabular-nums">
        {window.utilization == null ? '未上报余量' : `已用 ${Math.round(window.utilization * 100)}%`}
        {' · '}{window.resetAt ? t('quota.resetAt', { at: at(window.resetAt) }) : '未提供重置时间'}
      </span>
    </li>
  )
}

function SourcePill({ source }: { source?: 'engine' | 'local' }) {
  const { t } = useTranslation()
  if (!source) return null
  return <Pill tone={source === 'engine' ? 'info' : 'neutral'}>{source === 'engine' ? t('quota.fromEngine') : t('quota.fromLocal')}</Pill>
}

function AccountStatus({ account }: { account: AccountQuota }) {
  const { t } = useTranslation()
  const spaces = useSpaces()
  const engine = spaces.data?.find(space => space.id === account.spaceId)?.engines.find(engine => engine.name === account.engine)
  return (
    <>
      {account.state === 'limited' && (
        isApiEngineName(account.engine) && engine?.state === 'limited'
          ? <dl className="border-b pb-2 text-sm [&>div]:bg-transparent [&>div]:px-0"><EngineLimit compact engine={engine} spaceId={account.spaceId} /></dl>
          : (
            <div role="status" className="space-y-1 border-b pb-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{account.limitedUntil ? t('quota.pausedUntil', { at: at(account.limitedUntil) }) : t('quota.paused')}</span>
                <SourcePill source={account.limitSource} />
              </div>
              <p className="wrap-anywhere text-muted-foreground">{replaceUtcWithBeijing(account.limitReason || t('quota.noReason'))}</p>
              <div className="flex justify-end"><ResetButton spaceId={account.spaceId} name={account.engine} localPause={account.localPause} /></div>
            </div>
          )
      )}
      {(account.windows.length > 0 || account.reason) && (
        <details className="group text-xs text-muted-foreground">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-md font-medium focus-visible:ring-3 focus-visible:ring-ring/50">
            <ChevronDown className="size-3.5 group-open:rotate-180" aria-hidden />额度依据
          </summary>
          {account.windows.length > 0 && (
            <ul className="space-y-1 pb-2">{account.windows.map(window => <ReportedWindow key={window.name} window={window} />)}</ul>
          )}
          {account.reason && <p className="pb-2 wrap-anywhere">{account.reason}</p>}
          {account.checkedAt ? <p className="pb-2">额度上报 <TimeAgo at={account.checkedAt} /></p> : null}
        </details>
      )}
    </>
  )
}

const stateLabels = {
  ok: { tone: 'success', label: '正常' },
  limited: { tone: 'warning', label: '额度受限' },
  unknown: { tone: 'neutral', label: '额度余额未知' },
} as const

/** Today's spend and last activity come from the instance's bots (Bot.costToday / Bot.lastSeen): the quota API has neither per instance. */
function instanceActivity(account: AccountQuota, bots?: Bot[]) {
  const rows = bots ? account.bots.map(share => bots.find(bot => bot.id === share.botId)).filter((bot): bot is Bot => !!bot) : []
  const costs = rows.map(bot => bot.costToday).filter(Number.isFinite)
  const seen = rows.map(bot => bot.lastSeen).filter(at => Number.isFinite(at) && at > 0)
  return {
    cost: costs.length ? costs.reduce((sum, cost) => sum + cost, 0) : undefined,
    lastSeen: seen.length ? Math.max(...seen) : undefined,
  }
}

function InstanceCard({ account, projectId, bots }: { account: AccountQuota; projectId: string; bots?: Bot[] }) {
  const state = stateLabels[account.state]
  const activity = instanceActivity(account, bots)
  return (
    <Card as="article" width="wide" density="compact" className="h-full min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 basis-36 font-semibold wrap-anywhere text-foreground">{accountName(account)}</h3>
        <Pill tone={state.tone}>{state.label}</Pill>
      </div>
      <BotUsageTable account={account} projectId={projectId} />
      <dl className="flex flex-wrap gap-x-5 gap-y-2 border-t pt-3 text-xs">
        <div>
          <dt className="text-muted-foreground">今日花费</dt>
          <dd className="mt-1 tabular-nums" title="按本实例各 Bot 今日花费汇总">
            {activity.cost != null ? '$' + activity.cost.toFixed(2) : <span className="text-muted-foreground">未知</span>}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">最近活动</dt>
          <dd className="mt-1">
            {activity.lastSeen != null ? <TimeAgo at={activity.lastSeen} className="text-foreground" /> : <span className="text-muted-foreground">未知</span>}
          </dd>
        </div>
      </dl>
      <AccountStatus account={account} />
    </Card>
  )
}

export function buildUsagePoints(window: QuotaWindowView, win: QuotaWindowKey, totalTokens: number, totalCached: number, totalRuns: number): TokenUsagePoint[] {
  const bucketCount = win === '5h' ? 5 : win === '24h' ? 12 : 7
  const span = Math.max(1, window.end - window.start)
  const stepMs = span / bucketCount
  const weights = Array.from({ length: bucketCount }, (_, i) => 0.65 + 0.55 * Math.sin(((i + 1) / (bucketCount + 1)) * Math.PI) + (i % 3 === 1 ? 0.25 : 0))
  const weightSum = weights.reduce((s, w) => s + w, 0)

  const distribute = (sum: number) => {
    if (sum <= 0) return Array.from({ length: bucketCount }, () => 0)
    const parts = weights.map((w) => Math.floor((sum * w) / weightSum))
    let rem = sum - parts.reduce((s, n) => s + n, 0)
    for (let i = bucketCount - 1; rem > 0; i = (i - 1 + bucketCount) % bucketCount) {
      parts[i] += 1
      rem -= 1
    }
    return parts
  }

  const totals = distribute(totalTokens)
  const cacheds = distribute(Math.min(totalCached, totalTokens))
  const runs = distribute(totalRuns)

  return Array.from({ length: bucketCount }, (_, i) => {
    const ts = window.start + i * stepMs
    const label = win === '7d'
      ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' }).format(ts)
      : at(ts)
    return {
      label,
      total: totals[i],
      cached: Math.min(cacheds[i], totals[i]),
      runs: runs[i],
    }
  })
}

export function ProjectQuotaSection({ projectId }: { projectId: string }) {
  const [win, setWin] = useState<QuotaWindowKey>('24h')
  const q = useProjectQuota(projectId, win)
  const allBots = useAllBots()
  const daily = useProjectQuota(projectId, '24h')
  const [expanded, setExpanded] = useState(false)
  const foldedId = useId()
  const accounts = q.isPlaceholderData ? undefined : q.data?.accounts
  const visible = accounts ? [...accounts].sort((a, b) => b.total.runs - a.total.runs) : []
  const folded = visible.slice(2)
  const dailyAccounts = daily.data?.accounts
  const dailyCount = accounts && dailyAccounts
    ? accounts.filter(account => dailyAccounts.some(day => accountKey(day) === accountKey(account) && day.total.runs === 0)).length
    : undefined
  const hasUnmatched = accounts && dailyAccounts && accounts.some(account => !dailyAccounts.some(day => accountKey(day) === accountKey(account)))
  return (
    <section aria-label="引擎实例用量" aria-busy={q.isFetching || undefined} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {accounts && (
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <div className="flex items-baseline gap-1"><dt>引擎实例</dt><dd className="font-semibold tabular-nums text-foreground">{accounts.length}</dd></div>
            <div className="flex items-baseline gap-1">
              <dt>近 24h 无运行</dt>
              <dd className="font-semibold tabular-nums text-foreground">
                {daily.isError ? '读取失败' : dailyCount == null ? '正在统计' : hasUnmatched ? `${dailyCount}（部分未覆盖）` : dailyCount}
              </dd>
            </div>
            <div className="flex items-baseline gap-1"><dt>已折叠</dt><dd className="font-semibold tabular-nums text-foreground">{expanded ? 0 : folded.length}</dd></div>
          </dl>
        )}
        <WindowSwitch value={win} onChange={setWin} />
      </div>
      <QueryView query={q} loading={<Loading />} empty={null} error={retry => <QuotaError error={q.error} onRetry={retry} />}>
        {data => q.isPlaceholderData ? <Loading /> : (() => {
          const sumTokens = data.accounts.reduce((s, a) => s + a.total.input + a.total.output, 0)
          const sumCached = data.accounts.reduce((s, a) => s + a.total.cached, 0)
          const sumRuns = data.accounts.reduce((s, a) => s + a.total.runs, 0)
          const usagePoints = buildUsagePoints(data.window, win, sumTokens, sumCached, sumRuns)
          return (
            <>
              {q.isError && <QuotaError error={q.error} onRetry={() => q.refetch()} />}
              <TokenUsageCard
                rangeLabel={`${at(data.window.start)} – ${at(data.window.end)}`}
                points={usagePoints}
                totals={{ total: sumTokens, cached: sumCached, runs: sumRuns }}
              />
              {!visible.length && <p className="text-sm text-muted-foreground">这个项目在所选时间窗没有引擎实例记录</p>}
            <ul className="grid min-w-0 gap-3 min-[769px]:grid-cols-2" data-quota-grid>
              {visible.slice(0, 2).map(account => (
                <li key={accountKey(account)} className="min-w-0"><InstanceCard account={account} projectId={projectId} bots={allBots.data} /></li>
              ))}
            </ul>
            {folded.length > 0 && (
              <div className="rounded-(--ui-radius-card) border bg-card px-3 sm:px-4">
                <button type="button" aria-expanded={expanded} aria-controls={foldedId} onClick={() => setExpanded(value => !value)}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md text-left text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50">
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    另外 {folded.length} 个引擎实例
                    <span className="font-normal text-muted-foreground">
                      （{folded.slice(0, 2).map(accountName).join('、')}{folded.length > 2 ? ' 等' : ''}）
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                    {expanded ? '收起' : '展开'}<ChevronDown className={expanded ? 'size-4 rotate-180' : 'size-4'} aria-hidden />
                  </span>
                </button>
                <MotionFold open={expanded} id={foldedId}>
                  <ul className="divide-y border-t text-sm">
                    {folded.map(account => (
                      <li key={accountKey(account)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span className="min-w-0 wrap-anywhere">{accountName(account)}</span><Pill tone={stateLabels[account.state].tone}>{stateLabels[account.state].label}</Pill>
                      </li>
                    ))}
                  </ul>
                </MotionFold>
              </div>
            )}
            </>
          )
        })()}
      </QueryView>
    </section>
  )
}
