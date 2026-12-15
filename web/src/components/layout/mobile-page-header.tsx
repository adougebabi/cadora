import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export function MobilePageHeader({ title, subtitle, titleMenu, actions, back = 'previous', testId }: {
  title: string
  subtitle?: string
  titleMenu?: { label: string; items: ReactNode; testId?: string }
  actions?: ReactNode
  back?: 'home' | 'previous' | { label: string; onClick: () => void }
  testId?: string
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const goBack = typeof back === 'object' ? back.onClick : () => {
    if (back === 'previous' && router.history.canGoBack()) return router.history.back()
    void router.navigate({ to: '/' })
  }

  return (
    <header data-mobile-page-header data-testid={testId} className="pt-safe sticky top-0 z-20 shrink-0 bg-background">
      <div className="flex min-h-[2.875rem] min-w-0 items-center gap-1 px-2 py-px">
        <Button type="button" variant="ghost" size="icon-touch" aria-label={typeof back === 'object' ? back.label : t('nav.back')} onClick={goBack}>
          <ArrowLeft />
        </Button>
        <div className="relative min-w-0 flex-1">
          <h1 className="flex min-w-0 items-center gap-1 text-base leading-tight font-semibold" title={title}>
            <span className="truncate">{title}</span>
            {titleMenu && <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          </h1>
          {subtitle && <p className="truncate text-xs leading-[1.25] text-muted-foreground" title={subtitle}>{subtitle}</p>}
          {titleMenu && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="touch" className="absolute inset-x-0 top-1/2 min-w-11 -translate-y-1/2 hover:bg-foreground/5 aria-expanded:bg-foreground/5" />}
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
