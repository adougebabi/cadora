import { useEffect, type ReactElement, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Action } from '@/components/patterns'
import { Drawer, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer'

export type TaskOverlayProps = {
  trigger: ReactElement
  title: string
  children: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function TaskDrawer({ trigger, title, children, open, onOpenChange }: TaskOverlayProps) {
  return (
    <Drawer showSwipeHandle open={open} onOpenChange={onOpenChange}>
      <DrawerTrigger render={trigger} />
      <DrawerContent
        className="max-h-[85dvh] px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
        swipeHeader={<TaskDrawerHeader title={title} />}
      >
        {children}
      </DrawerContent>
    </Drawer>
  )
}

// The portal mounts this header only while the drawer is visible.
function TaskDrawerHeader({ title }: { title: string }) {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (!meta) return
    const previous = meta.content
    const background = getComputedStyle(document.documentElement).getPropertyValue('--background')
    const dimmed = `color-mix(in srgb, ${background}, black 10%)`
    meta.content = dimmed
    return () => {
      if (meta.content === dimmed) meta.content = previous
    }
  }, [])

  return (
    <div className="my-1 flex shrink-0 items-center justify-between gap-3">
      <DrawerTitle className="min-w-0 truncate" title={title}>{title}</DrawerTitle>
      <DrawerClose render={<Action variant="ghost" iconOnly aria-label="关闭" />}>
        <X />
      </DrawerClose>
    </div>
  )
}
