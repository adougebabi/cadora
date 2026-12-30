import { Link, trimPathRight, useRouterState } from '@tanstack/react-router'
import { Inbox, LayoutGrid, Settings } from 'lucide-react'
import { useConversations, useInbox } from '@/lib/queries'
import './tab-bar.css'

/** The three global tabs (ui-spec.md §2). Project pages keep their own chrome. Spaces and a project's
 *  settings are scopes of 设置 (switched from the page header), so they keep the bar and mark 设置. */
const tabs = [
  { to: '/', label: '工作台', icon: LayoutGrid },
  { to: '/inbox', label: '收件箱', icon: Inbox },
  { to: '/settings', label: '设置', icon: Settings },
] as const

const settingsScope = /^\/(?:spaces|settings\/feedback\/github|p\/[^/]+\/settings)$/

function tabFor(path: string) {
  return settingsScope.test(path) ? '/settings' : tabs.find(tab => tab.to === path)?.to
}

export function isTabPath(path: string) {
  return tabFor(path) !== undefined
}

export function usePendingInbox() {
  const onInbox = useRouterState({ select: router => trimPathRight(router.location.pathname) === '/inbox' })
  const inbox = useInbox(onInbox)
  const conversations = useConversations()
  if (onInbox) return inbox.data?.filter(item => !item.waiting).length ?? 0
  return conversations.data?.find(c => c.kind === 'inbox')?.pending ?? 0
}

export function MobileTabBar() {
  const pending = usePendingInbox()
  const current = useRouterState({ select: router => tabFor(trimPathRight(router.location.pathname)) })
  return (
    <nav aria-label="主导航" className="tab-bar">
      {tabs.map(({ to, label, icon: Icon }) => {
        const badge = to === '/inbox' && pending > 0
        return (
          <Link key={to} to={to} className="tab-bar-item" aria-current={current === to ? 'page' : undefined}
            activeOptions={{ exact: true, includeSearch: false }}
            aria-label={badge ? `${label}，${pending} 项待处理` : label}>
            <span className="relative">
              <Icon aria-hidden />
              {badge && <span className="tab-bar-badge tabular-nums" aria-hidden>{pending > 99 ? '99+' : pending}</span>}
            </span>
            <span>{label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
