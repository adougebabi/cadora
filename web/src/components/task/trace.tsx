import { ChevronRight, Search } from 'lucide-react'
import { Action } from '@/components/patterns'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useIsDesktop } from '@/lib/use-desktop'
import { TaskDrawer, type TaskOverlayProps } from './drawer'

export function TraceOverlay(props: TaskOverlayProps) {
  const desktop = useIsDesktop()
  if (!desktop) return <TaskDrawer {...props} />
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogTrigger render={props.trigger} />
      <DialogContent className="min-w-0">
        <DialogTitle>{props.title}</DialogTitle>
        {props.children}
      </DialogContent>
    </Dialog>
  )
}

export function TraceButton({ taskId, output, inline, board }: { taskId: string; output: string; inline?: boolean; board?: boolean }) {
  return (
    <TraceOverlay
      title={`${taskId} · Trace 日志`}
      trigger={board ? (
        <Action size="compact" variant="ghost">查看 Trace <ChevronRight aria-hidden /></Action>
      ) : (
        <Action size="compact">
          {inline && <Search />}查看 Trace{inline && ' 日志'}
        </Action>
      )}
    >
      <pre className="max-h-[60dvh] overflow-y-auto overscroll-contain rounded-lg bg-background p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{output}</pre>
    </TraceOverlay>
  )
}
