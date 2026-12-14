import { Link } from '@tanstack/react-router'
import { Inbox, LayoutGrid, Settings } from 'lucide-react'
import { useConversations } from '@/lib/queries'
import { useOverviewSegment } from '@/lib/overview'

/** The three global tabs (ui-design-language 二.1). Project pages keep their own chrome. */
const tabs = [
  { to: '/', label: '工作台', icon: LayoutGrid },
  { to: '/inbox', label: '收件箱', icon: Inbox },
  { to: '/settings', label: '设置', icon: Settings },
] as const

export function isTabPath(path: string) {
  return path === '/spaces' || tabs.some(tab => tab.to === path)
}

export function usePendingInbox() {
  const segment = useOverviewSegment('inbox')?.data
  const conversations = useConversations()
  if (segment) return segment.filter(item => !item.waiting).length
  return conversations.data?.find(c => c.kind === 'inbox')?.pending ?? 0
}

export function MobileTabBar({ path }: { path: string }) {
  const pending = usePendingInbox()
  return (
    <nav aria-label="主导航" className="tab-bar">
      {tabs.map(({ to, label, icon: Icon }) => {
        const badge = to === '/inbox' && pending > 0
        return (
          <Link key={to} to={to} className="tab-bar-item" aria-current={path === to ? 'page' : undefined}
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
