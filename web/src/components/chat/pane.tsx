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
      className={cn('flex min-h-0 min-w-0 flex-1 flex-col lg:@container', className)}
    >
      {isGroup && topSlot ? <div className="group-chat-chrome shrink-0 empty:hidden">{topSlot}</div> : topSlot}
      {isGroup ? (
        <div id="group-chat-scroll" className="group-chat-scroll isolate min-h-0 flex-1 overflow-y-auto">
          {children}
        </div>
      ) : (
        <div className={cn(PM_COLUMN, 'chat-column-scroll min-w-0 flex-1')}>
          {children}
        </div>
      )}
      {isGroup && aboveComposer && <div className="group-chat-above-composer group-chat-column shrink-0 pb-(--ui-space-8)">{aboveComposer}</div>}
      <div className={cn('shrink-0', !isGroup && 'sticky bottom-0 z-10 bg-background')}>
        <div className={isGroup ? undefined : PM_COLUMN}>
          <Composer conversationId={conversationId} placeholder={placeholder} onSent={onSent} />
        </div>
      </div>
      {extra}
    </ChatDropZone>
  )
}
