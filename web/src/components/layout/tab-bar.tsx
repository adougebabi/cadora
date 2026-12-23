import { Link, trimPathRight, useRouterState } from '@tanstack/react-router'
import { Inbox, LayoutGrid, Settings } from 'lucide-react'
import { useConversations, useInbox } from '@/lib/queries'
import './tab-bar.css'

/** The three global tabs (ui-spec.md §2). Project pages keep their own chrome. */
const tabs = [
  { to: '/', label: '工作台', icon: LayoutGrid },
  { to: '/inbox', label: '收件箱', icon: Inbox },
  { to: '/settings', label: '设置', icon: Settings },
] as const

export function isTabPath(path: string) {
  return tabs.some(tab => tab.to === path)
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
  return (
    <nav aria-label="主导航" className="tab-bar">
      {tabs.map(({ to, label, icon: Icon }) => {
        const badge = to === '/inbox' && pending > 0
        return (
          <Link key={to} to={to} className="tab-bar-item" activeOptions={{ exact: true, includeSearch: false }}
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
