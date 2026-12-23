import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, ChevronDown, CircleDashed, XCircle } from 'lucide-react'
import { Action, Card } from '@/components/patterns'
import { CopyCommand, Pill, StatusDot, TimeAgo } from '@/components/common'
import { failedChecks, fixCommands } from '@/components/setup/check-repair'
import { Skeleton } from '@/components/ui/skeleton'
import type { useProjectChecks } from '@/lib/queries'
import type { Project, ProjectCheck } from '@/lib/types'

export function AccessChecks({ project, checks, recheckButton }: { project: Project; checks: ReturnType<typeof useProjectChecks>; recheckButton?: ReactNode }) {
  const { t } = useTranslation()
  const setupLink = (
    <Action variant="ghost" nativeButton={false} render={<Link to="/p/$pid/setup" params={{ pid: project.id }} />}>
      完整接入设置
    </Action>
  )
  if (checks.isPending) return <Skeleton className="w-full" aria-label={t('onboard.checking')} />
  if (!checks.data?.length) {
    return (
      <Card width="wide" className="max-w-none!">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>{checks.isError ? '暂时无法读取接入检查结果' : '这个项目还没有分配空间'}</p>
          {recheckButton}
        </div>
        {setupLink}
      </Card>
    )
  }

  const sorted = [...checks.data].sort((a, b) => failedChecks(b).length - failedChecks(a).length
    || Number(b.pending || !b.items.length) - Number(a.pending || !a.items.length))
  return (
    <section aria-label={t('onboard.setupTitle')} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground" aria-live="polite">
          共检查 {sorted.length} 台空间
          {sorted.map(check => {
            const failed = failedChecks(check).length
            const status = failed ? `${failed} 项异常` : check.pending ? '检查中' : check.items.length ? '全部通过' : '等待检查'
            return <span key={check.spaceId}> · {check.spaceName} {status}</span>
          })}
        </p>
        {recheckButton}
      </div>
      <ul className="space-y-3">
        {sorted.map(check => <li key={check.spaceId}><SpaceCheckCard check={check} repo={project.repo} /></li>)}
      </ul>
      <div className="flex justify-end">{setupLink}</div>
    </section>
  )
}

function SpaceCheckCard({ check, repo }: { check: ProjectCheck; repo: string }) {
  const { t } = useTranslation()
  const failed = failedChecks(check)
  const passed = check.pending ? [] : check.items.filter(item => item.ok || item.advisory)
  const time = check.at > 0 && (
    <span className="ml-auto shrink-0 text-xs text-muted-foreground"><TimeAgo at={check.at} />检查</span>
  )
  const offline = check.spaceState !== 'online' && <p className="text-xs text-muted-foreground">{t('onboard.spaceOffline')}</p>

  if (failed.length === 0 && passed.length > 0) {
    return (
      <details className="group/passed rounded-(--ui-radius-card) border bg-card px-3">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0 py-1 text-sm [&::-webkit-details-marker]:hidden">
          <CheckCircle2 className="size-4 shrink-0 text-success-ink" aria-hidden />
          <strong className="min-w-0 wrap-anywhere">{check.spaceName}</strong>
          <span className="text-success-ink">全部 {passed.length} 项检查已通过</span>
          {time}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground group-open/passed:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-2 pb-3 pt-1">
          {offline}
          <PassedItems items={passed} />
        </div>
      </details>
    )
  }

  return (
    <Card width="wide" className="max-w-none! gap-3!">
      <header className="flex flex-wrap items-center gap-2">
        <StatusDot tone="neutral" />
        <h3 className="min-w-0 wrap-anywhere font-semibold text-foreground">{check.spaceName}</h3>
        {failed.length > 0 ? (
          <Pill tone="destructive">{failed.length} 项异常</Pill>
        ) : <Pill tone="neutral"><CircleDashed className="size-4" aria-hidden />{check.pending ? t('onboard.checking') : '等待检查'}</Pill>}
        {!check.pending && time}
      </header>
      {offline}
      {failed.length > 0 && (
        <ul className="space-y-3">
          {failed.map(item => {
            const command = fixCommands(item.key, repo, item.detail)
            const detail = item.key === 'host' && command && item.detail
              ? item.detail.replace(command, '').replace(/[:：]\s*$/, '')
              : item.detail
            return (
              <li key={item.key} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2">
                <XCircle className="mt-0.5 size-4 text-destructive" aria-hidden />
                <div className="min-w-0 space-y-1.5">
                  <h4 className="font-medium text-foreground">{t(`onboard.check.${item.key}`)}</h4>
                  <div className="space-y-2 rounded-(--ui-radius-control) bg-(--ui-danger-soft) px-2.5 py-2 text-sm text-destructive">
                    {detail && <p className="whitespace-pre-wrap wrap-anywhere">{detail}</p>}
                    {item.key !== 'host' || !command ? <p>{t(`onboard.fix.${item.key}`)}</p> : null}
                    {command && <CopyCommand command={command} label="复制命令" />}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {passed.length > 0 && (
        <details className="group/partial min-w-0">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-(--ui-radius-control) bg-(--ui-pill-success-bg) px-2.5 text-sm text-success-ink [&::-webkit-details-marker]:hidden">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            <span className="shrink-0">另外 {passed.length} 项检查已通过</span>
            <span className="hidden min-w-0 truncate text-xs lg:inline" aria-hidden>
              {passed.map(item => t(`onboard.check.${item.key}`)).join(' · ')}
            </span>
            <ChevronDown className="ml-auto size-4 shrink-0 group-open/partial:rotate-180" aria-hidden />
          </summary>
          <div className="pt-2"><PassedItems items={passed} /></div>
        </details>
      )}
    </Card>
  )
}

function PassedItems({ items }: { items: ProjectCheck['items'] }) {
  const { t } = useTranslation()
  return (
    <ul className="grid gap-x-4 gap-y-1 px-2.5 sm:grid-cols-2">
      {items.map(item => (
        <li key={item.key} className="flex min-w-0 items-start gap-2 py-1 text-sm">
          {item.ok
            ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-ink" aria-hidden />
            : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-label="提示，不影响接入" />}
          <span>{t(`onboard.check.${item.key}`)}{item.detail && <span className="block text-xs whitespace-pre-wrap wrap-anywhere text-muted-foreground">{item.detail}</span>}</span>
        </li>
      ))}
    </ul>
  )
}
