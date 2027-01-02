import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, CircleDashed, Loader2, Server, XCircle } from 'lucide-react'
import { Action, Card, DirectoryRow, ModalDialog } from '@/components/patterns'
import { CopyCommand, Pill, StatusDot, TimeAgo } from '@/components/common'
import { failedChecks, fixCommands } from '@/components/setup/check-repair'
import { RecheckSpace, useSettledCheck } from '@/components/setup/space-check'
import { Skeleton } from '@/components/ui/skeleton'
import type { useProjectChecks } from '@/lib/queries'
import type { Project, ProjectCheck } from '@/lib/types'

export function AccessChecks({ project, checks, recheckButton }: { project: Project; checks: ReturnType<typeof useProjectChecks>; recheckButton?: ReactNode }) {
  const { t } = useTranslation()
  const [openSpace, setOpenSpace] = useState<string>()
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
  const broken = sorted.filter(check => failedChecks(check).length > 0)
  const rest = sorted.filter(check => failedChecks(check).length === 0)
  const opened = sorted.find(check => check.spaceId === openSpace)
  return (
    <section aria-label={t('onboard.setupTitle')} className="mt-(--ui-space-48) grid">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">接入检查</h2>
        <span className="iris-recheck">{recheckButton}</span>
      </div>
      <p className="sr-only" aria-live="polite">
        共检查 {sorted.length} 台空间{sorted.map(check => ` · ${check.spaceName} ${failedChecks(check).length ? `${failedChecks(check).length} 项异常` : check.failure ? t('onboard.checkFailed') : check.pending ? '检查中' : check.items.length ? '全部通过' : '等待检查'}`)}
      </p>
      {broken.map(check => {
        const failed = failedChecks(check)
        return (
          <div key={check.spaceId} className="mt-(--ui-space-20) grid">
            <div className="rounded-(--ui-radius-bubble) bg-(--ui-pill-warning-bg) px-4 pt-3.5 pb-4">
              <p className="flex items-center gap-2 text-(length:--ui-text-card) leading-6 font-bold text-(--ui-warning-ink)"><Circle aria-hidden className="size-(--ui-icon-md)" strokeWidth={1.75} />{check.spaceName}{failed.length === 1 ? `缺少${t(`onboard.check.${failed[0].key}`)}` : ` ${failed.length} 项异常`}</p>
              <p className="mt-2 text-(length:--ui-text-detail) leading-5 text-(--ui-ink-2)">{failed[0]?.detail?.split('\n')[0] || t(`onboard.fix.${failed[0]?.key}`)}</p>
            </div>
            <ul className="mt-3">
              {check.items.map(item => {
                const bad = !item.ok && !item.advisory
                return (
                  <li key={item.key}>
                    <CheckRow label={t(`onboard.check.${item.key}`)} ok={!bad}
                      fix={bad ? <SpaceCheckCard check={{ ...check, items: [item] }} repo={project.repo} /> : undefined} />
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
      <ul className="mt-6">
        {rest.map(check => (
          <li key={check.spaceId}>
            <SpaceRow check={check} receivedAt={checks.dataUpdatedAt} onOpen={() => setOpenSpace(check.spaceId)} />
          </li>
        ))}
      </ul>
      {/* One dialog for the section, so it stays open when a check's result moves the space to another list. */}
      <ModalDialog open={!!opened} onOpenChange={open => { if (!open) setOpenSpace(undefined) }} title={opened?.spaceName}>
        {opened && <SpaceCheckDialog check={opened} receivedAt={checks.dataUpdatedAt} project={project} />}
      </ModalDialog>
    </section>
  )
}

function CheckRow({ label, ok, fix }: { label: string; ok: boolean; fix?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const body = <>
    <span className={`grid size-9 shrink-0 place-items-center rounded-(--ui-radius-control) bg-(--ui-surface-3) ${ok ? 'text-(--ui-success-ink)' : 'text-(--ui-warning-ink)'}`}>
      {ok ? <Check aria-hidden className="size-(--ui-icon-md)" /> : <AlertTriangle aria-hidden className="size-(--ui-icon-md)" />}
    </span>
    <span className="flex min-h-(--ui-row-h) min-w-0 flex-1 items-center gap-3 border-b border-(--iris-row-seam)">
      <span className="min-w-0 flex-1 truncate text-(length:--ui-text-chat) leading-[23px] text-(--ui-ink-1)">{label}</span>
      {ok ? <span className="text-(length:--ui-text-detail) font-medium text-(--ui-success-ink)">通过</span>
        : <span className="inline-flex items-center gap-2 text-(length:--ui-text-detail) font-medium text-(--ui-warning-ink)">查看修复步骤<ChevronRight aria-hidden className="size-(--ui-icon-md) text-(--ui-ink-2)" /></span>}
    </span>
  </>
  if (!fix) return <div className="flex items-center gap-3.5">{body}</div>
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="flex w-full items-center gap-3.5 text-start">{body}</button>
    <ModalDialog open={open} onOpenChange={setOpen} title={label}>{fix}</ModalDialog>
  </>
}

function SpaceRow({ check: latest, receivedAt, onOpen }: { check: ProjectCheck; receivedAt: number; onOpen: () => void }) {
  const { t } = useTranslation()
  const { check, waited } = useSettledCheck(latest, receivedAt)
  const passed = check.items.filter(item => item.ok || item.advisory).length
  const detail = check.failure ? `${t('onboard.checkFailed')} · ${t(`onboard.checkFailure.${check.failure.code}`)}`
    : check.pending ? `检查中 · 已等待 ${waited} 秒` : check.items.length ? `${passed} 项检查全部通过` : '等待检查'
  return <DirectoryRow icon={<Server />} title={check.spaceName} detail={detail} aria-haspopup="dialog" onClick={onOpen} />
}

function SpaceCheckDialog({ check: latest, receivedAt, project }: { check: ProjectCheck; receivedAt: number; project: Project }) {
  const { check, waited } = useSettledCheck(latest, receivedAt)
  return (
    <div className="grid gap-3">
      <SpaceCheckCard check={check} waited={waited} repo={project.repo} />
      {!check.pending && <div className="flex justify-end"><RecheckSpace projectId={project.id} check={check} /></div>}
    </div>
  )
}

function SpaceCheckCard({ check, waited = 0, repo }: { check: ProjectCheck; waited?: number; repo: string }) {
  const { t } = useTranslation()
  const failed = failedChecks(check)
  const passed = check.pending ? [] : check.items.filter(item => item.ok || item.advisory)
  const time = check.at > 0 && (
    <span className="ml-auto shrink-0 text-xs text-muted-foreground"><TimeAgo at={check.at} />检查</span>
  )
  const offline = check.spaceState !== 'online' && !check.failure && <p className="text-xs text-muted-foreground">{t('onboard.spaceOffline')}</p>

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
        ) : check.failure ? <Pill tone="destructive">{t('onboard.checkFailed')}</Pill>
          : check.pending ? <Pill tone="neutral"><Loader2 className="size-4 animate-spin" aria-hidden />{t('onboard.checking')}</Pill>
          : <Pill tone="neutral"><CircleDashed className="size-4" aria-hidden />等待检查</Pill>}
        {!check.pending && !check.failure && time}
      </header>
      {check.pending && <p className="text-sm text-muted-foreground tabular-nums">{t('onboard.checkWaited', { waited, limit: Math.round(check.timeoutMs / 1000) })}</p>}
      {check.failure && <p role="status" className="text-sm wrap-anywhere text-foreground">{check.failure.message}</p>}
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
