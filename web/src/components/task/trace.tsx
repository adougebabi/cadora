import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export function TraceButton({ taskId, output, inline }: { taskId: string; output: string; inline?: boolean }) {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" className="min-h-8 bg-transparent text-xs dark:bg-transparent [@media(pointer:coarse)]:min-h-11" />}>
        {inline && <Search />}查看 Trace{inline && ' 日志'}
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{taskId} · Trace 日志</DialogTitle>
        <pre className="max-h-[60dvh] overflow-y-auto rounded-lg bg-background p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{output}</pre>
      </DialogContent>
    </Dialog>
  )
}
