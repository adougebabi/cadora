import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Phone header shared by 群聊, PM 直连 and 公共收件箱.
 *
 * The left side — round bordered back button, optional 36px leading icon and a
 * two-line title block — is fixed here so both pages line up at every width:
 * the back button never shrinks or grows, and the title block is centred on its
 * own instead of being stretched by the row.
 */
const BACK = 'grid size-11 shrink-0 grow-0 place-items-center self-center rounded-full border bg-card/60 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring'

/** The shared round back control used by PM, group chat, and mobile page headers. */
export function MobileBackButton({ label, onClick, to, className }: { label: string; className?: string } & ({ to: '/'; onClick?: never } | { onClick: () => void; to?: never })) {
  const icon = <ChevronLeft className="size-5" />
  return to
    ? <Link to={to} aria-label={label} className={cn(BACK, className)}>{icon}</Link>
    : <button type="button" aria-label={label} onClick={onClick} className={cn(BACK, className)}>{icon}</button>
}

export function MobileChatBar({ testId, back, leading, title, actions, className }: {
  testId: string
  /** `to` renders a link, `onClick` a button; both share one look. */
  back: { label: string } & ({ to: '/'; onClick?: never } | { onClick: () => void; to?: never })
  /** Group avatar or bot icon, centred in a fixed 36px slot. */
  leading?: ReactNode
  /** Usually a <MobileChatTitle>, or a control wrapping one. */
  title: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header data-testid={testId} className={cn('shrink-0 bg-background', className)}>
      <div className="flex min-h-16 items-center gap-1 border-b px-2 py-1">
        <MobileBackButton label={back.label} {...(back.to ? { to: back.to } : { onClick: back.onClick })} />
        {leading && <span className="ms-1 grid size-9 shrink-0 grow-0 place-items-center self-center">{leading}</span>}
        <div className="flex min-w-0 flex-1 items-center self-center ps-1">{title}</div>
        {/* Own wrapper: a global rule widens the gap of rows holding two sibling links/buttons, which would shift the title. */}
        {actions && (
          <div className="flex shrink-0 items-center">
            <div className="flex shrink-0 items-center gap-1 [&_:is(button,a:where([data-slot=button]))]:size-11 [&_:is(button,a:where([data-slot=button]))]:rounded-full [&_:is(button,a:where([data-slot=button]))]:border [&_:is(button,a:where([data-slot=button]))]:border-border [&_:is(button,a:where([data-slot=button]))]:bg-card/60 [&_svg]:size-[19px]">{actions}</div>
          </div>
        )}
      </div>
    </header>
  )
}

/**
 * Title + one-line grey subtitle. The title row wraps when horizontal space is
 * tight so a project name is not crushed to one or two letters beside a suffix;
 * when space allows, everything stays on one line.
 */
export function MobileChatTitle({ title, subtitle, as: Title = 'div' }: { title: ReactNode; subtitle?: ReactNode; as?: 'div' | 'h1' }) {
  return (
    <div className="flex min-w-0 max-w-full flex-col items-start justify-center self-center text-start">
      <Title className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1 gap-y-0 text-[16px] font-semibold leading-5">{title}</Title>
      {subtitle && <div className="flex h-4 max-w-full items-center gap-1 overflow-hidden whitespace-nowrap text-xs font-normal leading-4 text-muted-foreground">{subtitle}</div>}
    </div>
  )
}
