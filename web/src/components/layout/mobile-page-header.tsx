import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function MobilePageHeader({ title, subtitle, actions, back = 'previous', testId }: {
  title: string
  subtitle?: string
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
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base leading-tight font-semibold" title={title}>{title}</h1>
          {subtitle && <p className="truncate text-xs leading-[1.25] text-muted-foreground" title={subtitle}>{subtitle}</p>}
        </div>
        {actions && <div className="inline-flex shrink-0 items-center gap-0!" data-mobile-header-actions>{actions}</div>}
      </div>
    </header>
  )
}
