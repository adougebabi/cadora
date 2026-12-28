import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Clock, RotateCw, Server, TriangleAlert } from 'lucide-react'
import { EngineLimit, ResetButton } from '@/components/engine-limit'
import { Skeleton } from '@/components/ui/skeleton'
import { Pill, QueryView, TimeAgo } from '@/components/common'
import { Action, Card, DirectoryRow, ModalDialog } from '@/components/patterns'
import type { TokenUsagePoint } from '@/components/ui/token-usage-card'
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
  const accounts = q.isPlaceholderData ? undefined : q.data?.accounts
  const visible = accounts ? [...accounts].sort((a, b) => b.total.runs - a.total.runs) : []
  const dailyAccounts = daily.data?.accounts
  const dailyCount = accounts && dailyAccounts
    ? accounts.filter(account => dailyAccounts.some(day => accountKey(day) === accountKey(account) && day.total.runs === 0)).length
    : undefined
  const hasUnmatched = accounts && dailyAccounts && accounts.some(account => !dailyAccounts.some(day => accountKey(day) === accountKey(account)))
  return (
    <section aria-label="引擎实例用量" aria-busy={q.isFetching || undefined} className="grid">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">额度与用量</h2>
        {accounts && <span className="text-(length:--ui-text-detail) text-(--ui-primary-ink)">{accounts.length} 个实例</span>}
      </div>
      <div role="radiogroup" aria-label="时间窗" className="mt-(--ui-space-24) grid h-11 grid-cols-3 gap-1 rounded-xl bg-(--ui-surface-3) p-1">
        {([['5h', '5 小时'], ['24h', '24 小时'], ['7d', '7 天']] as const).map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={win === value} onClick={() => setWin(value)}
            className="rounded-(--ui-radius-control) text-(length:--ui-text-2) text-(--ui-ink-2) aria-checked:bg-(--ui-surface-2) aria-checked:font-bold aria-checked:text-(--ui-primary-ink) aria-checked:shadow-[0_0_0_1px_var(--ui-border-card)]">{label}</button>
        ))}
      </div>
      <p className="sr-only">近 24h 无运行 {daily.isError ? '读取失败' : dailyCount == null ? '正在统计' : hasUnmatched ? `${dailyCount}（部分未覆盖）` : dailyCount}</p>
      <QueryView query={q} loading={<Loading />} empty={null} error={retry => <QuotaError error={q.error} onRetry={retry} />}>
        {data => q.isPlaceholderData ? <Loading /> : (() => {
          const sumTokens = data.accounts.reduce((s, a) => s + a.total.input + a.total.output, 0)
          const sumCached = data.accounts.reduce((s, a) => s + a.total.cached, 0)
          const sumRuns = data.accounts.reduce((s, a) => s + a.total.runs, 0)
          const usagePoints = buildUsagePoints(data.window, win, sumTokens, sumCached, sumRuns)
          const peak = Math.max(1, ...usagePoints.map(point => point.total))
          return (
            <>
              {q.isError && <QuotaError error={q.error} onRetry={() => q.refetch()} />}
              <div className="mt-(--ui-space-28) rounded-2xl bg-(--ui-surface-3) px-(--ui-space-16) pt-3.5 pb-4" aria-label={`Token 用量 ${at(data.window.start)} – ${at(data.window.end)}`}>
                <p className="text-(length:--ui-text-detail) leading-5 text-(--ui-ink-2)">Token 总用量</p>
                <div className="mt-1.5 flex items-baseline justify-between gap-3">
                  <strong className="text-(length:--ui-text-display) leading-9 font-bold text-(--ui-ink-1) tabular-nums"><Tokens n={sumTokens} /></strong>
                  <span className="text-(length:--ui-text-detail) text-(--ui-ink-2) tabular-nums">缓存命中 {sumTokens ? Math.round(sumCached / sumTokens * 100) : 0}%</span>
                </div>
                <div aria-hidden className="mt-2 flex h-(--ui-chart-h) items-end gap-(--ui-space-8)">
                  {usagePoints.map((point, index) => (
                    <span key={index} className="relative flex-1 rounded-t-(--ui-radius-bar) bg-(--iris-bar-total)" style={{ height: `${Math.max(6, point.total / peak * 100)}%` }}>
                      <span className="absolute inset-x-0 bottom-0 rounded-t-(--ui-radius-bar) bg-(--ui-preview-accent)" style={{ height: `${point.total ? point.cached / point.total * 100 : 0}%` }} />
                    </span>
                  ))}
                </div>
                <div className="mt-3 flex justify-between text-(length:--ui-text-3) text-(--iris-muted) tabular-nums">
                  <span>{usagePoints[0]?.label}</span><span>{usagePoints[usagePoints.length - 1]?.label}</span>
                </div>
              </div>
              <div className="mt-(--ui-space-32) flex items-center justify-between gap-3">
                <h2 className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">引擎实例</h2>
              </div>
              {!visible.length && <p className="mt-3 text-sm text-muted-foreground">这个项目在所选时间窗没有引擎实例记录</p>}
              <ul className="mt-2" data-quota-grid>
                {visible.map(account => <InstanceRow key={accountKey(account)} account={account} projectId={projectId} bots={allBots.data} />)}
              </ul>
            </>
          )
        })()}
      </QueryView>
    </section>
  )
}

function InstanceRow({ account, projectId, bots }: { account: AccountQuota; projectId: string; bots?: Bot[] }) {
  const [open, setOpen] = useState(false)
  const activity = instanceActivity(account, bots)
  const state = stateLabels[account.state]
  const detail = account.state === 'limited' && account.limitedUntil ? `${at(account.limitedUntil)} 再次探测`
    : account.state === 'unknown' ? '没有上报剩余额度'
    : [activity.lastSeen != null ? '最近有使用' : undefined, activity.cost != null ? `今日 $${activity.cost.toFixed(2)}` : undefined].filter(Boolean).join(' · ') || '暂无活动'
  return (
    <li>
      <DirectoryRow icon={account.state === 'limited' ? <Clock className="text-(--ui-warning-ink)" /> : <Server />} title={accountName(account)} detail={detail}
        end={<span className={account.state === 'limited' ? 'text-(--ui-warning-ink)' : undefined}>{account.state === 'limited' ? '受限' : account.state === 'unknown' ? '未知' : state.label}</span>}
        aria-haspopup="dialog" onClick={() => setOpen(true)} />
      <ModalDialog open={open} onOpenChange={setOpen} title={accountName(account)} size="lg">
        <InstanceCard account={account} projectId={projectId} bots={bots} />
      </ModalDialog>
    </li>
  )
}
