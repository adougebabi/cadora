import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Composer } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { useIsDesktop } from '@/lib/use-desktop'
import { cn } from '@/lib/utils'

const PM_COLUMN = 'mx-auto w-full max-lg:max-w-4xl lg:reading-width lg:[--reading-available:100cqi]'

export function ChatPane({
  layout,
  conversationId,
  topSlot,
  placeholder,
  onSent,
  extra,
  className,
  children,
}: {
  layout: 'pm' | 'group'
  conversationId: string
  topSlot?: ReactNode
  placeholder: string
  onSent?: () => void
  extra?: ReactNode
  className?: string
  children: ReactNode
}) {
  const isGroup = layout === 'group'
  const wide = useIsDesktop('(min-width: 64rem)')
  const groupScroll = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const scroll = groupScroll.current
    if (!isGroup || !scroll || wide) return

    const composer = scroll.parentElement?.querySelector('.group-chat-composer')
    const nav = document.querySelector('[aria-label="主导航"]')
    const update = () => {
      const composerHeight = composer?.getBoundingClientRect().height ?? 0
      const navHeight = nav?.checkVisibility() ? nav.getBoundingClientRect().height : 0
      scroll.style.setProperty('--chat-bottom-obstruction', `${composerHeight + navHeight}px`)
    }
    const observer = new ResizeObserver(update)
    if (composer) observer.observe(composer)
    if (nav) observer.observe(nav)
    window.addEventListener('resize', update)
    update()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      scroll.style.removeProperty('--chat-bottom-obstruction')
    }
  }, [isGroup, wide])

  return (
    <ChatDropZone
      conversationId={conversationId}
      className={cn('flex min-h-0 flex-1 flex-col lg:@container', !isGroup && 'h-full', className)}
    >
      {isGroup && topSlot ? <div className="group-chat-chrome shrink-0 empty:hidden">{topSlot}</div> : topSlot}
      {isGroup ? (
        <div ref={groupScroll} id="group-chat-scroll" className="group-chat-scroll isolate min-h-0 flex-1 overflow-y-auto">
          {children}
        </div>
      ) : (
        <div className="contents lg:block lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:[scrollbar-width:thin]">
          <div className={cn(PM_COLUMN, 'chat-column-scroll flex-1 max-lg:min-h-0 max-lg:overflow-y-auto')}>
            {children}
          </div>
        </div>
      )}
      <div className={isGroup ? 'shrink-0 border-t border-(--ui-seam) bg-card' : 'contents lg:block lg:shrink-0 lg:border-t lg:border-(--border-default) lg:bg-(--bg-surface)'}>
        <div className={isGroup ? undefined : cn(PM_COLUMN, 'chat-column-composer sticky bottom-0 z-10 max-lg:shrink-0 lg:[&>div]:bg-transparent')}>
          <Composer conversationId={conversationId} placeholder={placeholder} onSent={onSent} />
        </div>
      </div>
      {extra}
    </ChatDropZone>
  )
}
