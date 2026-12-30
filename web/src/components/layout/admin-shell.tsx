import type { ReactNode } from 'react'
import { useIsFrameDesktop } from '@/lib/use-desktop'
import { cn } from '@/lib/utils'
import { TabsList } from '@/components/ui/tabs'
import { PageTopBar } from './page-top-bar'
import { SettingsScopeSwitch, type SettingsScope } from './settings-scope'
import { SubHeaderBar } from './sub-header-bar'

const contentWidth = 'mx-auto w-full min-w-0 max-lg:px-5 max-lg:sm:px-(--ui-space-24) md:max-lg:w-4/5 md:max-lg:px-0 lg:reading-width'

type AdminTabItem = {
  value: string
  label: ReactNode
  accessibleLabel?: string
  suffix?: ReactNode
}

export function AdminLayout({
  scope,
  projectId,
  title,
  subtitle,
  mobileSubtitle,
  testId,
  tabsLabel,
  tabs,
  activeTab,
  wrapTabs,
  className,
  children,
}: {
  scope: SettingsScope
  projectId?: string
  title: string
  subtitle?: ReactNode
  mobileSubtitle?: string
  testId?: string
  tabsLabel: string
  tabs: readonly AdminTabItem[]
  activeTab: string
  wrapTabs?: (tabsEl: ReactNode) => ReactNode
  className?: string
  children: ReactNode
}) {
  const desktop = useIsFrameDesktop()
  const tabsEl = (
    <SubHeaderBar pinned={false} className={contentWidth}>
      <TabsList label={tabsLabel} items={tabs} value={activeTab} fill={!desktop} className={cn('iris-admin-tabs', scope === 'global' && 'iris-global-settings-tabs')} />
    </SubHeaderBar>
  )

  return (
    <div data-admin-layout className={cn('min-h-full min-w-0 bg-(--ui-surface-1)', className)}>
      <div className="sticky top-0 z-20 min-w-0 bg-background">
        <PageTopBar
          desktop={desktop}
          testId={testId}
          title={title}
          subtitle={subtitle}
          mobileSubtitle={mobileSubtitle}
          mobileCompact={scope !== 'global'}
          back="previous"
          action={<SettingsScopeSwitch scope={scope} projectId={projectId} />}
        />
        {wrapTabs ? wrapTabs(tabsEl) : tabsEl}
      </div>
      <div data-admin-narrow className={cn(contentWidth, 'pt-7 pb-(--ui-space-20) sm:pb-(--ui-space-24)')}>
        <div data-admin-panel className="xl:rounded-(--ui-radius-card-lg) xl:border xl:border-(--iris-admin-border) xl:bg-card xl:px-(--ui-space-32) xl:py-(--ui-space-32)">
          {children}
        </div>
      </div>
    </div>
  )
}
