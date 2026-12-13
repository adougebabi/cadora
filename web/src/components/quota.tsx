// Quota usage per bot and engine (T-76): what the engine reported, per subscription account (an engine's
// login on a space) and per bot sharing it. Unknown stays "未知" with its reason, never 0.
import { EngineLimit, ResetButton } from '@/components/engine-limit'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleHelp, RotateCw, Server, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Pill, QueryView, Section, Segmented, TimeAgo } from '@/components/common'
import { useSpaces, useBotQuota, useProjectQuota } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { AccountQuota, Bot, LimitEvent, QuotaWindowKey, QuotaWindowState, QuotaWindowView, TokenTotals } from '@/lib/types'

const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const full = new Intl.NumberFormat('zh-CN')
const at = (ms: number) => new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export function Tokens({ n }: { n: number }) {
  return <span title={`${full.format(n)} token`}>{compact.format(n)}</span>
}

function WindowSwitch({ value, onChange }: { value: QuotaWindowKey; onChange: (v: QuotaWindowKey) => void }) {
  const { t } = useTranslation()
  return (
    <Segmented<QuotaWindowKey>
      label={t('quota.window')}
      value={value}
      onChange={onChange}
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
  const msg = error instanceof Error && error.message ? error.message : t('quota.loadFailed')
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-muted px-3 py-2.5 text-[13px]">
      <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1 text-pretty">{msg}</span>
      <Button variant="outline" size="touch" onClick={onRetry}>
        <RotateCw />
        {t('quota.retry')}
      </Button>
    </div>
  )
}

function Loading() {
  return (
    <div className="space-y-2.5" aria-busy>
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  )
}

/** The window the numbers cover, as times. */
function WindowRange({ w }: { w: QuotaWindowView }) {
  const { t } = useTranslation()
  return <span className="tabular-nums">{t('quota.range', { label: w.label, from: at(w.start), to: at(w.end) })}</span>
}

function Unknown({ reason }: { reason?: string }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-baseline gap-1">
      <CircleHelp className="size-3.5 shrink-0 translate-y-0.5 text-muted-foreground" aria-hidden />
      {t('quota.unknown')}
      {reason && <span className="sr-only">：{reason}</span>}
    </span>
  )
}

/** This bot's own tokens on its current engine over the window (C1). */
function BotTotals({ usage, w }: { usage: TokenTotals; w: QuotaWindowView }) {
  const { t } = useTranslation()
  const none = usage.runs === 0
  const unknown = !none && usage.knownRuns === 0
  const value = (n: number) => (none ? <span className="text-muted-foreground">{t('quota.noRuns')}</span> : unknown ? <Unknown reason={usage.unknownReason} /> : <Tokens n={n} />)
  return (
    <dl className="grid grid-cols-[minmax(88px,104px)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-[15px]">
      <dt className="text-[13px] text-muted-foreground">{t('quota.windowLabel')}</dt>
      <dd className="m-0 min-w-0 text-[13px]"><WindowRange w={w} /></dd>
      <dt className="text-[13px] text-muted-foreground">{t('quota.input')}</dt>
      <dd className="m-0 min-w-0 tabular-nums">{value(usage.input)}</dd>
      <dt className="text-[13px] text-muted-foreground">{t('quota.output')}</dt>
      <dd className="m-0 min-w-0 tabular-nums">{value(usage.output)}</dd>
      <dt className="text-[13px] text-muted-foreground">{t('quota.runs')}</dt>
      <dd className="m-0 min-w-0 tabular-nums">
        {t('quota.runCount', { count: usage.runs })}
        {usage.unknownRuns > 0 && <span className="text-[13px] text-muted-foreground">{t('quota.someUnknown', { count: usage.unknownRuns })}</span>}
      </dd>
      {usage.unknownRuns > 0 && usage.unknownReason && (
        <>
          <dt className="text-[13px] text-muted-foreground">{t('quota.unknownWhy')}</dt>
          <dd className="m-0 min-w-0 text-[13px] text-pretty [overflow-wrap:anywhere]">{usage.unknownReason}</dd>
        </>
      )}
    </dl>
  )
}

const windowNames: Record<string, string> = { five_hour: '5 小时窗口', seven_day: '7 天窗口', seven_day_opus: '7 天窗口（Opus）', seven_day_sonnet: '7 天窗口（Sonnet）' }

function WindowMeter({ w }: { w: QuotaWindowState }) {
  const { t } = useTranslation()
  const name = windowNames[w.name] ?? w.name
  const pct = w.utilization == null ? null : Math.round(Math.min(1, Math.max(0, w.utilization)) * 100)
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span>{name}</span>
        <span className="tabular-nums">{pct == null ? <Unknown /> : t('quota.used', { pct })}</span>
      </div>
      {pct != null && (
        <div role="meter" aria-label={t('quota.usedOf', { name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full rounded-full', pct >= 95 ? 'bg-destructive' : pct >= 80 ? 'bg-warning' : 'bg-primary')} style={{ width: `${pct}%` }} />
        </div>
      )}
      <p className="text-xs text-muted-foreground tabular-nums">{w.resetAt ? t('quota.resetAt', { at: at(w.resetAt) }) : t('quota.resetUnknown')}</p>
    </div>
  )
}

function SourcePill({ source }: { source?: 'engine' | 'local' }) {
  const { t } = useTranslation()
  if (!source) return null
  return <Pill tone={source === 'engine' ? 'info' : 'neutral'}>{source === 'engine' ? t('quota.fromEngine') : t('quota.fromLocal')}</Pill>
}

/** One subscription account: what the engine said about its windows, and each bot's share (C3). */
function ApiAccountLimit({ account }: { account: AccountQuota }) {
  const spaces = useSpaces()
  const engine = spaces.data?.find(s => s.id === account.spaceId)?.engines.find(e => e.name === account.engine)
  if (!engine) return <p className="text-[13px]">{account.limitReason}</p>
  if (engine.state !== 'limited' && !engine.resets?.length) return null
  return <dl className="text-[13px]"><EngineLimit engine={engine} spaceId={account.spaceId} /></dl>
}

function AccountBlock({ a, me, projectId }: { a: AccountQuota; me?: string; projectId?: string }) {
  const { t } = useTranslation()
  const known = a.total.input + a.total.output
  const reasons = [...new Set(a.bots.map((b) => b.unknownReason).filter(Boolean))] as string[]
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <Server className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium [overflow-wrap:anywhere]">{t('quota.account', { space: a.spaceName, engine: a.engine })}</p>
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{a.engine === 'API 引擎' ? '模型接口 · 按空间单独记录' : a.account ? t('quota.accountName', { name: a.account }) : t('quota.accountBySpace')}</p>
        </div>
        {a.state === 'limited' && (
          <Pill tone="warning">{t('quota.limited')}</Pill>
        )}
      </div>

      {a.engine === 'API 引擎' ? <ApiAccountLimit account={a} /> : a.state === 'limited' && (
        <div role="status" className="space-y-1.5 rounded-md bg-muted px-3 py-2.5 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{a.limitedUntil ? t('quota.pausedUntil', { at: at(a.limitedUntil) }) : t('quota.paused')}</span>
            <SourcePill source={a.limitSource} />
          </div>
          <p className="text-pretty [overflow-wrap:anywhere]">{a.limitReason || t('quota.noReason')}</p>
          {!a.localPause && <div className="flex justify-end"><ResetButton spaceId={a.spaceId} name={a.engine} /></div>}
        </div>
      )}

      {a.windows.length > 0 ? (
        <div className="space-y-3">
          {a.windows.map((w) => <WindowMeter key={w.name} w={w} />)}
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <SourcePill source="engine" />
            {a.checkedAt ? <>{t('quota.reportedAt')}<TimeAgo at={a.checkedAt} /></> : null}
          </p>
        </div>
      ) : (
        <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground">
          <CircleHelp className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 text-pretty">{t('quota.windowsUnknown')}{a.reason ? `：${a.reason}` : ''}</span>
        </p>
      )}

      {a.bots.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t('quota.noBots')}</p>
      ) : (
        <table className="w-full border-collapse text-[13px]">
          <caption className="pb-1.5 text-left text-xs text-muted-foreground">{t('quota.perBot')}</caption>
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="py-1 text-left font-normal">{t('quota.bot')}</th>
              <th scope="col" className="py-1 text-right font-normal">{t('quota.tokensInOut')}</th>
              <th scope="col" className="w-12 py-1 text-right font-normal">{t('quota.runsShort')}</th>
            </tr>
          </thead>
          <tbody>
            {a.bots.map((b) => {
              const mine = b.input + b.output
              return (
                <tr key={b.botId} className={cn(b.botId === me && 'bg-muted')}>
                  <th scope="row" className="rounded-s-md py-1.5 ps-1 text-left align-baseline font-normal">
                    <span className="[overflow-wrap:anywhere]">{b.name}</span>
                    {b.botId === me && <span className="text-xs text-muted-foreground">{t('quota.thisBot')}</span>}
                    {projectId && b.projectId !== projectId && <span className="block text-xs text-muted-foreground">{t('quota.otherProject', { project: b.projectId })}</span>}
                  </th>
                  <td className="py-1.5 text-right align-baseline tabular-nums">
                    {b.knownRuns === 0 ? (
                      <Unknown reason={b.unknownReason} />
                    ) : (
                      <>
                        <Tokens n={b.input} /> / <Tokens n={b.output} />
                        <span className="block text-xs text-muted-foreground">
                          {known > 0 ? t('quota.share', { pct: Math.round((mine / known) * 100) }) : ''}
                          {b.unknownRuns > 0 ? t('quota.plusUnknown', { count: b.unknownRuns }) : ''}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="rounded-e-md py-1.5 pe-1 text-right align-baseline tabular-nums">{b.runs}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {reasons.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {reasons.map((r) => (
            <li key={r} className="flex items-start gap-1.5">
              <CircleHelp className="mt-px size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">{t('quota.unknownBecause', { reason: r })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Each time the bot hit a limit: who judged it, and the evidence as it came (C2). */
function LimitList({ limits }: { limits: LimitEvent[] }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="space-y-2 border-t pt-3">
      <h4 id={id} className="text-[13px] font-medium">{t('quota.limits')}</h4>
      {limits.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t('quota.noLimits')}</p>
      ) : (
        <ul aria-labelledby={id} className="space-y-3">
          {limits.map((l) => (
            <li key={l.runId} className="space-y-1 text-[13px]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="tabular-nums">{at(l.at)}</span>
                <span className="text-muted-foreground">{l.spaceName} · {l.engine} · <span className="font-mono text-xs">{l.runId}</span></span>
                <SourcePill source={l.source} />
              </div>
              <p className="text-pretty text-muted-foreground [overflow-wrap:anywhere]">{l.detail}</p>
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer items-center text-[13px] text-primary outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-md">
                  {t('quota.raw')}
                </summary>
                <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap select-text [overflow-wrap:anywhere]">{l.raw || t('quota.rawEmpty')}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** In the bot sheet, under its engine settings: its current engine's quota use (C1–C3). */
export function BotQuotaCard({ bot }: { bot: Bot }) {
  const { t } = useTranslation()
  const [win, setWin] = useState<QuotaWindowKey>('5h')
  const q = useBotQuota(bot.id, win, bot.engine)
  const id = useId()
  return (
    <section aria-labelledby={id} aria-busy={q.isFetching || undefined} className="space-y-3 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={id} className="text-[15px]">{t('quota.title')}</h3>
          <p className="text-xs text-muted-foreground">{t('quota.hint', { engine: bot.engine })}</p>
        </div>
        <WindowSwitch value={win} onChange={setWin} />
      </div>
      <QueryView query={q} loading={<Loading />} empty={null} error={(retry) => <QuotaError error={q.error} onRetry={retry} />}>
        {(d) =>
          d.noQuota ? (
            <p className="text-[13px] text-muted-foreground">{t('quota.noQuota')}</p>
          ) : (
            <>
              {q.isError && <QuotaError error={q.error} onRetry={() => q.refetch()} />}
              <BotTotals usage={d.usage} w={d.window} />
              {d.accounts.map((a) => (
                <div key={a.spaceId + a.engine} className="border-t pt-3">
                  <AccountBlock a={a} me={bot.id} projectId={bot.projectId} />
                </div>
              ))}
              <LimitList limits={d.limits} />
            </>
          )
        }
      </QueryView>
    </section>
  )
}

/** Project settings: every account the team uses, split by bot (C3). */
export function ProjectQuotaSection({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const [win, setWin] = useState<QuotaWindowKey>('5h')
  const q = useProjectQuota(projectId, win)
  return (
    <Section title={t('quota.sectionTitle')}>
      <div aria-busy={q.isFetching || undefined} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-1">
          <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground">
            {q.data ? <><WindowRange w={q.data.window} /> · </> : null}
            {t('quota.sectionHint')}
          </p>
          <WindowSwitch value={win} onChange={setWin} />
        </div>
        <QueryView
          query={q}
          loading={<div className="rounded-xl border bg-card p-4"><Loading /></div>}
          isEmpty={(d) => d.accounts.length === 0}
          empty={<p className="rounded-xl border bg-card p-4 text-[13px] text-muted-foreground">{t('quota.noAccounts')}</p>}
          error={(retry) => <QuotaError error={q.error} onRetry={retry} />}
        >
          {(d) => (
            <>
              {q.isError && <QuotaError error={q.error} onRetry={() => q.refetch()} />}
              {d.accounts.map((a) => (
                <div key={a.spaceId + a.engine} className="rounded-xl border bg-card p-4">
                  <AccountBlock a={a} projectId={projectId} />
                </div>
              ))}
            </>
          )}
        </QueryView>
      </div>
    </Section>
  )
}
