import { useState } from 'react'
import { Smile } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const EMOJI = ['👍', '👌', '🙏', '👏', '🎉', '✅', '❌', '⚠️', '🤔', '😀', '😅', '😂', '🙂', '😮', '😢', '😡', '❤️', '🔥', '🚀', '👀', '💡', '📌', '🐛', '🛠️', '⏳', '✨', '💯', '🙌', '🤝', '☕', '📎', '📝']

/** Cadora Iris composer 表情: a small grid of common emoji, inserted at the caret. */
export function EmojiButton({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" className="iris-composer-tool" aria-label="表情" />}>
        <Smile aria-hidden />
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-auto p-(--ui-space-8)" initialFocus={false} finalFocus={false}>
        <div role="group" aria-label="表情" data-testid="emoji-grid" className="grid grid-cols-8 gap-(--ui-space-4)">
          {EMOJI.map(emoji => (
            <button key={emoji} type="button" aria-label={emoji} onClick={() => { onPick(emoji); setOpen(false) }}
              className="grid size-(--ui-space-36) place-items-center rounded-(--ui-radius-control) text-(length:--ui-text-card) hover:bg-(--press-bg-subtle) focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
              {emoji}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
