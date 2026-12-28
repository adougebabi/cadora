import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useRouter, useRouterState, type ErrorComponentProps } from '@tanstack/react-router'
import { Check, ChevronRight, Copy, RefreshCw } from 'lucide-react'
import { Action } from '@/components/patterns'
import { ErrorState } from '@/components/common'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { useIsDesktop } from '@/lib/use-desktop'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { isChunkError, isRequestFailure, reloadNow } from '@/lib/chunk-recovery'

const sections = [
  { to: '/inbox', key: 'inbox' },
  { to: '/spaces', key: 'spaces' },
  { to: '/settings', key: 'settings' },
] as const

function useSectionTitle() {
  const { t } = useTranslation()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const key = sections.find(({ to }) => path === to || path.startsWith(to + '/'))?.key ?? 'chats'
  return t(`nav.${key}`)
}

function errorReport(error: unknown, componentStack?: string) {
  const err = error instanceof Error ? error : undefined
  const lines = [
    `${err?.name ?? 'Error'}: ${err?.message ?? String(error)}`,
    `页面：${location.href}`,
    `时间：${new Date().toISOString()}`,
    `浏览器：${navigator.userAgent}`,
  ]
  if (err?.stack) lines.push('', '调用栈：', err.stack)
  if (componentStack?.trim()) lines.push('', '组件栈：', componentStack.replace(/^\n+/, ''))
  return lines.join('\n')
}

/**
 * Content-area error view (ui-spec C-22). Only replaces the page slot; the sidebar, tab bar
 * and the T-91 notice stay mounted. Request and network failures get the light retry state instead.
 */
export function ContentError({ error, componentStack, onReset }: { error: unknown; componentStack?: string; onReset: () => void }) {
  const { t } = useTranslation()
  const title = useSectionTitle()
  const requestFailure = isRequestFailure(error)
  useEffect(() => {
    if (!requestFailure) console.error('[content-error]', error)
  }, [error, requestFailure])

  if (requestFailure) {
    return (
      <>
        <ErrorHeader title={title} />
        <ErrorState onRetry={onReset} title={t('state.errorTitle')} detail={t('state.errorDetail')} />
      </>
    )
  }

  return (
    <div className="flex min-h-full flex-col">
      <ErrorHeader title={title} />
      <div className="flex flex-1 justify-center px-4 py-8 sm:items-center sm:py-12">
        <ErrorCard chunk={isChunkError(error)} onRetry={onReset} report={errorReport(error, componentStack)} />
      </div>
    </div>
  )
}

/** The async Clipboard API is missing on plain-http deployments; fall back to execCommand there. */
async function writeClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    const focused = document.activeElement as HTMLElement | null
    document.body.append(area)
    area.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
    focused?.focus()
    return ok
  }
}

function ErrorCard({ report, chunk, onRetry }: { report: string; chunk: boolean; onRetry: () => void }) {
  const [reloading, setReloading] = useState(false)
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function copyReport() {
    setCopy((await writeClipboard(report)) ? 'done' : 'failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopy('idle'), 2400)
  }

  return (
    <section
      role="alert"
      aria-labelledby="content-error-title"
      data-testid="content-error"
      className="w-full max-w-(--ui-layout-auth) self-start rounded-(--ui-radius-dialog) bg-card shadow-(--ui-shadow-pop) sm:self-auto"
    >
      {/* Cadora Iris 页面更新 (G 28): 22px card, 20px title, one line of copy, the action filling the row. */}
      <div className="flex flex-col gap-(--ui-space-20) px-(--ui-space-20) pt-(--ui-space-24) pb-(--ui-space-20)">
        <h2 id="content-error-title" className="text-(length:--ui-text-1) leading-normal font-bold text-balance text-(--ui-ink-1)">{chunk ? '页面已更新' : '这页出错了'}</h2>
        <p className="text-(length:--ui-text-chat) leading-relaxed text-pretty text-(--ui-ink-2)">
          {chunk ? '刷新后加载最新界面。未发送的消息会恢复到输入框。' : '可以重试，或先去别的页面。'}
        </p>
        <div className="mt-(--ui-space-24) flex [&>*]:flex-1">
          <Action
            variant="primary"
            busy={reloading}
            onClick={() => {
              if (!chunk) return onRetry()
              setReloading(true)
              reloadNow()
            }}
          >
            <RefreshCw className={reloading ? 'animate-spin motion-reduce:animate-none' : undefined} />
            {chunk ? '刷新并恢复' : '重试'}
          </Action>
        </div>
      </div>
      <div className="px-1.5 pb-1.5">
        <details className="group rounded-lg bg-muted">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 text-(length:--ui-text-detail) text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            技术细节
          </summary>
          <div className="flex flex-col gap-2 px-3 pb-3">
            <pre
              data-testid="content-error-detail"
              tabIndex={0}
              aria-label="错误信息与组件栈"
              className="max-h-56 overflow-auto font-mono text-(length:--ui-text-compact-meta) leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground/80 select-text outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {report}
            </pre>
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
                {copy === 'failed' ? '没能写入剪贴板，可以手动选中上面的文字复制' : ''}
              </span>
              <Action variant="secondary" onClick={() => void copyReport()}>
                {copy === 'done' ? <Check /> : <Copy />}
                {copy === 'done' ? '已复制' : '复制错误信息'}
              </Action>
            </div>
          </div>
        </details>
      </div>
    </section>
  )
}

const componentStacks = new WeakMap<object, string>()

/** Router `defaultOnCatch`: TanStack does not hand the component stack to the error component. */
export function rememberComponentStack(error: unknown, info: ErrorInfo) {
  if (error && typeof error === 'object' && info.componentStack) componentStacks.set(error, info.componentStack)
}

/** TanStack route error component: renders inside the root Outlet, i.e. the content area. */
export function RouteError({ error, info, reset }: ErrorComponentProps) {
  const router = useRouter()
  const [stack, setStack] = useState(info?.componentStack)
  // componentDidCatch (and so defaultOnCatch) runs in the commit phase, before this effect.
  useEffect(() => {
    if (error && typeof error === 'object' && componentStacks.has(error)) setStack(componentStacks.get(error))
  }, [error])
  return (
    <ContentError
      error={error}
      componentStack={stack}
      onReset={() => {
        reset()
        void router.invalidate()
      }}
    />
  )
}

/** Fallback boundary around the shell's content slot; resets when the path changes. */
export class ContentErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: unknown; stack?: string; key: string }> {
  state: { error: unknown; stack?: string; key: string } = { error: null, key: this.props.resetKey }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { error: unknown; key: string }) {
    return props.resetKey === state.key ? null : { error: null, stack: undefined, key: props.resetKey }
  }

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('未知错误') }
  }

  componentDidCatch(_error: unknown, info: ErrorInfo) {
    this.setState({ stack: info.componentStack ?? undefined })
  }

  render() {
    if (this.state.error) {
      return <ContentError error={this.state.error} componentStack={this.state.stack} onReset={() => this.setState({ error: null, stack: undefined })} />
    }
    return this.props.children
  }
}

// Phones share the one mobile top bar; desktop keeps the original header untouched.
function ErrorHeader({ title }: { title: string }) {
  const desktop = useIsDesktop('(min-width: 769px)')
  return desktop ? <DesktopPageHeader title={title} /> : <MobilePageHeader testId="content-error-bar" title={`cadora · ${title}`} />
}
