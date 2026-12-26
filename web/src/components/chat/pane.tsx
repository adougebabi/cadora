import type { ReactNode } from 'react'
import { Composer } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { cn } from '@/lib/utils'

const PM_COLUMN = 'mx-auto w-full max-lg:max-w-4xl lg:max-w-(--ui-layout-chat) lg:px-4'

export function ChatPane({
  layout,
  conversationId,
  topSlot,
  placeholder,
  onSent,
  extra,
  aboveComposer,
  className,
  children,
}: {
  layout: 'pm' | 'group'
  conversationId: string
  topSlot?: ReactNode
  placeholder: string
  onSent?: () => void
  extra?: ReactNode
  /** Group chat: a line between the log and the composer (Cadora Iris 查看成员与动态). */
  aboveComposer?: ReactNode
  className?: string
  children: ReactNode
}) {
  const isGroup = layout === 'group'

  return (
    <ChatDropZone
      conversationId={conversationId}
      className={cn('flex min-h-0 flex-1 flex-col lg:@container', !isGroup && 'h-full', className)}
    >
      {isGroup && topSlot ? <div className="group-chat-chrome shrink-0 empty:hidden">{topSlot}</div> : topSlot}
      {isGroup ? (
        <div id="group-chat-scroll" className="group-chat-scroll isolate min-h-0 flex-1 overflow-y-auto">
          {children}
        </div>
      ) : (
        <div className="contents lg:block lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:[scrollbar-width:thin] lg:[scrollbar-gutter:stable_both-edges]">
          <div className={cn(PM_COLUMN, 'chat-column-scroll flex-1 max-lg:min-h-0 max-lg:overflow-y-auto')}>
            {children}
          </div>
        </div>
      )}
      {isGroup && aboveComposer && <div className="group-chat-above-composer shrink-0 px-(--ui-space-16) pb-(--ui-space-8) lg:reading-width lg:px-0">{aboveComposer}</div>}
      <div className={isGroup ? 'shrink-0' : 'contents lg:block lg:shrink-0 lg:overflow-y-hidden lg:[scrollbar-width:thin] lg:[scrollbar-gutter:stable_both-edges]'}>
        <div className={isGroup ? undefined : cn(PM_COLUMN, 'chat-column-composer sticky bottom-0 z-10 max-lg:shrink-0 lg:[&>div]:bg-transparent')}>
          <Composer conversationId={conversationId} placeholder={placeholder} onSent={onSent} />
        </div>
      </div>
      {extra}
    </ChatDropZone>
  )
}
