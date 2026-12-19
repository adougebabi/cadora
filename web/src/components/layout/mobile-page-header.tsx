import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChevronDown } from 'lucide-react'
import { Action } from '@/components/patterns'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export function MobilePageHeader({ title, subtitle, titleMenu, actions, back = 'previous', showBackLabel, testId }: {
  title: string
  subtitle?: string
  titleMenu?: { label: string; items: ReactNode; testId?: string }
  actions?: ReactNode
  back?: 'home' | 'previous' | { label: string; onClick: () => void }
  showBackLabel?: boolean
  testId?: string
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const backLabel = typeof back === 'object' ? back.label : t('nav.back')
  const goBack = typeof back === 'object' ? back.onClick : () => {
    if (back === 'previous' && router.history.canGoBack()) return router.history.back()
    void router.navigate({ to: '/' })
  }

  return (
    <header data-mobile-page-header data-testid={testId} className="pt-safe sticky top-0 z-20 shrink-0 bg-background">
      <div className="flex h-12 min-w-0 items-center gap-1 px-2 py-px">
        <Action variant={showBackLabel ? 'secondary' : 'ghost'} size="compact"
          {...(showBackLabel ? { iconOnly: false } : { iconOnly: true, 'aria-label': backLabel })} onClick={goBack}>
          {showBackLabel ? backLabel : <ArrowLeft aria-hidden />}
        </Action>
        {/* 标题行与左右 44px 按钮同一中线：列高 44px，标题 18px 行从 13px 起，中线正好 22px；副标题在下方 13px 行里 */}
        <div className="relative flex h-11 min-w-0 flex-1 flex-col pt-[0.8125rem]" data-mobile-header-titles>
          <h1 className="flex h-[1.125rem] min-w-0 max-w-full items-center gap-1 overflow-hidden text-base leading-[1.125rem] font-semibold" title={title} data-mobile-header-title>
            <span className="min-w-0 truncate">{title}</span>
            {titleMenu && <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          </h1>
          {subtitle && <p className="min-w-0 max-w-full overflow-hidden text-xs leading-[0.8125rem] text-ellipsis whitespace-nowrap text-muted-foreground" title={subtitle}>{subtitle}</p>}
          {titleMenu && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Action variant="ghost" className="absolute inset-0" />}
                aria-label={titleMenu.label}
                data-testid={titleMenu.testId}
                title={title}
              />
              <DropdownMenuContent className="w-48 rounded-xl p-1.5">
                {titleMenu.items}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {actions && <div className="inline-flex shrink-0 items-center gap-0!" data-mobile-header-actions>{actions}</div>}
      </div>
    </header>
  )
}
