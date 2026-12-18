import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, RotateCw, TriangleAlert } from 'lucide-react'
import { EngineLimit, ResetButton } from '@/components/engine-limit'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Pill, QueryView, TimeAgo } from '@/components/common'
import { Card, Segmented } from '@/components/patterns'
import { useSpaces, useBotQuota, useProjectQuota } from '@/lib/queries'
import { formatBeijingDateTime, replaceUtcWithBeijing } from '@/lib/wait-reason'
import { isApiEngineName } from '@/lib/types'
import type { AccountQuota, Bot, LimitEvent, QuotaWindowKey, QuotaWindowState, QuotaWindowView, TokenTotals } from '@/lib/types'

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
    <Segmented label={t('quota.window')} value={value} onChange={onChange}
      className={fullWidth ? 'w-full [--field-control-height:var(--ui-control-h-touch)] [&>button]:flex-1' : '[--field-control-height:var(--ui-control-h-touch)]'}
      options={[
        { value: '5h', label: t('quota.w5h') },
        { value: '24h', label: t('quota.w24h') },
        { value: '7d', label: t('quota.w7d') },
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
      <Button variant="outline" size="touch" onClick={onRetry}><RotateCw />{t('quota.retry')}</Button>
    </div>
  )
}

function Loading() {
  return (
    <div className="space-y-2" aria-busy aria-label="正在读取用量">
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  )
}

function WindowRange({ window }: { window: QuotaWindowView }) {
  return (
    <span className="tabular-nums" title="北京时间">
      <time dateTime={new Date(window.start).toISOString()}>{at(window.start)}</time>
      {' – '}
      <time dateTime={new Date(window.end).toISOString()}>{at(window.end)}</time>
    </span>
  )
}

function UsageTokens({ usage }: { usage: TokenTotals }) {
  if (!usage.runs) return <span className="text-muted-foreground">这段时间没有用量记录</span>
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

function BotTotals({ usage, window, noQuota }: { usage: TokenTotals; window: QuotaWindowView; noQuota?: boolean }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 rounded-(--ui-radius-control) bg-muted/60 px-3 py-3 text-sm">
      <dt className="text-muted-foreground">统计时间窗</dt>
      <dd className="text-right wrap-anywhere"><WindowRange window={window} /></dd>
      <dt className="text-muted-foreground">输入 / 输出 token</dt>
      <dd className="text-right tabular-nums wrap-anywhere">
        {noQuota ? <span className="text-muted-foreground">脚本不使用模型 token</span> : <UsageTokens usage={usage} />}
      </dd>
      <dt className="text-muted-foreground" title="用量账本记录的运行次数">运行次数</dt>
      <dd className="text-right tabular-nums">
        {noQuota ? <span className="text-muted-foreground">额度接口不统计脚本运行</span> : `${usage.runs} 次`}
      </dd>
    </dl>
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
          <th scope="col" className="w-[3.5rem] py-2 text-right font-medium">运行</th>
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

function LimitList({ limits, noQuota }: { limits: LimitEvent[]; noQuota?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="border-t pt-3 text-sm">
      <h4 id={id} className="flex items-center gap-2 font-medium">
        {limits.length ? <TriangleAlert className="size-4 text-warning-ink" aria-hidden /> : <Check className="size-4 text-muted-foreground" aria-hidden />}
        {t('quota.limits')}
        {!limits.length && <span className="font-normal text-muted-foreground">{noQuota ? '脚本不涉及模型额度限制' : t('quota.noLimits')}</span>}
      </h4>
      {limits.length > 0 && (
        <ul className="mt-2 divide-y">
          {limits.map(limit => (
            <li key={limit.runId} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="tabular-nums">{at(limit.at)}</span>
                <span className="wrap-anywhere text-muted-foreground">{limit.spaceName} · {limit.engine} · {limit.runId}</span>
                <SourcePill source={limit.source} />
              </div>
              <p className="wrap-anywhere">{replaceUtcWithBeijing(limit.detail)}</p>
              {limit.resetAt && <p className="text-xs text-muted-foreground">{t('quota.resetAt', { at: at(limit.resetAt) })}</p>}
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center rounded-md text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50">{t('quota.raw')}</summary>
                <pre className="font-mono text-xs wrap-anywhere whitespace-pre-wrap select-text">{limit.raw || t('quota.rawEmpty')}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function BotQuotaCard({ bot }: { bot: Bot }) {
  const { t } = useTranslation()
  const [win, setWin] = useState<QuotaWindowKey>('5h')
  const q = useBotQuota(bot.id, win, bot.engineKey ?? bot.engine, bot.engineBinding?.spaceId ?? bot.spaceId)
  return (
    <section aria-label="额度与用量" aria-busy={q.isFetching || undefined} className="space-y-3">
      <WindowSwitch value={win} onChange={setWin} fullWidth />
      <QueryView query={q} loading={<Loading />} empty={null} error={retry => <QuotaError error={q.error} onRetry={retry} />}>
        {data => q.isPlaceholderData ? <Loading /> : (
          <>
            {q.isError && <QuotaError error={q.error} onRetry={() => q.refetch()} />}
            <BotTotals usage={data.usage} window={data.window} noQuota={data.noQuota} />
            <section className="space-y-2 border-t pt-3">
              <h3 className="font-semibold">同账号各 Bot 消耗</h3>
              {data.noQuota ? <p className="text-sm text-muted-foreground">{t('quota.noQuota')}</p>
                : !data.accounts.length && <p className="text-sm text-muted-foreground">这段时间没有账号用量记录</p>}
              {data.accounts.map(account => (
                <div key={accountKey(account)} className="space-y-1">
                  <h4 className="text-sm font-medium wrap-anywhere">{accountName(account)}</h4>
                  <BotUsageTable account={account} me={bot.id} projectId={bot.projectId} />
                  <AccountStatus account={account} />
                </div>
              ))}
            </section>
            <LimitList limits={data.limits} noQuota={data.noQuota} />
          </>
        )}
      </QueryView>
    </section>
  )
}

const stateLabels = {
  ok: { tone: 'success', label: '正常' },
  limited: { tone: 'warning', label: '额度受限' },
  unknown: { tone: 'neutral', label: '额度余额未上报' },
} as const

function InstanceCard({ account, projectId }: { account: AccountQuota; projectId: string }) {
  const state = stateLabels[account.state]
  return (
    <Card as="article" width="wide" className="h-full min-w-0 [gap:var(--ui-space-8)]!">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 basis-36 font-semibold wrap-anywhere text-foreground">{accountName(account)}</h3>
        <Pill tone={state.tone}>{state.label}</Pill>
      </div>
      <BotUsageTable account={account} projectId={projectId} />
      <dl className="flex flex-wrap gap-x-5 gap-y-2 border-t pt-3 text-xs">
        <div>
          <dt className="text-muted-foreground">今日花费</dt>
          <dd className="mt-1">账本未提供实例花费</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">最近活动</dt>
          <dd className="mt-1">账本未提供活动时间</dd>
        </div>
      </dl>
      <AccountStatus account={account} />
    </Card>
  )
}

export function ProjectQuotaSection({ projectId }: { projectId: string }) {
  const [win, setWin] = useState<QuotaWindowKey>('24h')
  const q = useProjectQuota(projectId, win)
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
        {data => q.isPlaceholderData ? <Loading /> : (
          <>
            {q.isError && <QuotaError error={q.error} onRetry={() => q.refetch()} />}
            <p className="text-xs text-muted-foreground wrap-anywhere"><WindowRange window={data.window} /></p>
            {!visible.length && <p className="text-sm text-muted-foreground">这个项目在所选时间窗没有引擎实例记录</p>}
            <ul className="grid min-w-0 gap-3 min-[769px]:grid-cols-2" data-quota-grid>
              {visible.slice(0, 2).map(account => (
                <li key={accountKey(account)} className="min-w-0"><InstanceCard account={account} projectId={projectId} /></li>
              ))}
            </ul>
            {folded.length > 0 && (
              <div className="rounded-(--ui-radius-card) border bg-card px-3 sm:px-4">
                <button type="button" aria-expanded={expanded} aria-controls={foldedId} onClick={() => setExpanded(value => !value)}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md text-left text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50">
                  另外 {folded.length} 个引擎实例
                  <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                    {expanded ? '收起' : '展开'}<ChevronDown className={expanded ? 'size-4 rotate-180' : 'size-4'} aria-hidden />
                  </span>
                </button>
                <ul id={foldedId} hidden={!expanded} className="divide-y border-t text-sm">
                  {folded.map(account => (
                    <li key={accountKey(account)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="min-w-0 wrap-anywhere">{accountName(account)}</span><Pill tone={stateLabels[account.state].tone}>{stateLabels[account.state].label}</Pill>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </QueryView>
    </section>
  )
}
