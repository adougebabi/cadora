import { Chip } from '@/components/ui/chip'
import { useId, useState } from 'react'
import { Tokens, buildUsagePoints } from '@/components/quota'
import { TokenUsageCard } from '@/components/ui/token-usage-card'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, RotateCw, TriangleAlert } from 'lucide-react'
import { EngineLimit, ResetButton } from '@/components/engine-limit'
import { Action } from '@/components/patterns'
import { Skeleton } from '@/components/ui/skeleton'
import { Pill, QueryView, TimeAgo } from '@/components/common'
import { useSpaces, useBotQuota } from '@/lib/queries'
import { formatBeijingDateTime, replaceUtcWithBeijing } from '@/lib/wait-reason'
import { isApiEngineName } from '@/lib/types'
import type { AccountQuota, Bot, LimitEvent, QuotaWindowKey, QuotaWindowState, QuotaWindowView, TokenTotals } from '@/lib/types'

const accountKey = (account: AccountQuota) => JSON.stringify([account.spaceId, account.engine])
const accountName = (account: AccountQuota) => account.spaceName + ' · ' + account.engine
const at = formatBeijingDateTime

function WindowSwitch({ value, onChange }: {
  value: QuotaWindowKey; onChange: (value: QuotaWindowKey) => void
}) {
  const { t } = useTranslation()
  return (
    <Chip label={t('quota.window')} value={value} onChange={onChange}
      className="w-full"
      items={[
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
      <Action variant="secondary" size="compact" onClick={onRetry}><RotateCw />{t('quota.retry')}</Action>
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
          ? <dl className="border-b pb-2 text-sm [&>div]:bg-transparent [&>div]:px-0"><EngineLimit compact standardAction engine={engine} spaceId={account.spaceId} /></dl>
          : (
            <div role="status" className="space-y-1 border-b pb-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{account.limitedUntil ? t('quota.pausedUntil', { at: at(account.limitedUntil) }) : t('quota.paused')}</span>
                <SourcePill source={account.limitSource} />
              </div>
              <p className="wrap-anywhere text-muted-foreground">{replaceUtcWithBeijing(account.limitReason || t('quota.noReason'))}</p>
              <div className="flex justify-end"><ResetButton standardAction spaceId={account.spaceId} name={account.engine} localPause={account.localPause} /></div>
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
      <WindowSwitch value={win} onChange={setWin} />
      <QueryView query={q} loading={<Loading />} empty={null} error={retry => <QuotaError error={q.error} onRetry={retry} />}>
        {data => q.isPlaceholderData ? <Loading /> : (
          <>
            {q.isError && <QuotaError error={q.error} onRetry={() => q.refetch()} />}
            {data.noQuota ? (
              <BotTotals usage={data.usage} window={data.window} noQuota />
            ) : (
              <TokenUsageCard
                rangeLabel={`${at(data.window.start)} – ${at(data.window.end)}`}
                points={buildUsagePoints(data.window, win, data.usage.input + data.usage.output, data.usage.cached, data.usage.runs)}
                totals={{ total: data.usage.input + data.usage.output, cached: data.usage.cached, runs: data.usage.runs }}
              />
            )}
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
