import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Action, ConfirmDialog, Control, Field } from '@/components/patterns'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { useCreateSlotOverride, useDeleteSlotOverride } from '@/lib/queries'
import type { SlotOverride, TaskSlotLimit } from '@/lib/types'
import { formatBeijingFullDateTime } from '@/lib/wait-reason'

export function SlotLimit({ limit, projectId, onReassign }: { limit: TaskSlotLimit; projectId: string; onReassign: () => void }) {
  const [open, setOpen] = useState(false)
  const [hours, setHours] = useState(4)
  const [createdOverride, setCreatedOverride] = useState<SlotOverride | null>(null)
  const create = useCreateSlotOverride()
  const remove = useDeleteSlotOverride()
  const overrideId = limit.overrideId ?? createdOverride?.id
  const until = limit.until ?? createdOverride?.until
  const basis = `空间已用 ${limit.used}/${limit.limit} 个槽位，本项目正在使用 ${limit.projectRunning} 个。`

  if (overrideId && until) return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2">
      <span className="min-w-0 flex-1">本项目优先到期时间：{formatBeijingFullDateTime(until)}</span>
      <Action variant="secondary" size="responsive" busy={remove.isPending} onClick={() => remove.mutate(overrideId, {
        onSuccess: () => { setCreatedOverride(null); toast.success('已撤销本项目优先') }, onError: error => toast.error(error.message),
      })}>撤销</Action>
    </div>
  )

  return (
    <div className="mt-2 space-y-2 border-t pt-2">
      <p>{basis}</p>
      {limit.kind === 'project_turn' && limit.overridable && <>
        <Action variant="secondary" size="responsive" onClick={() => { setHours(4); setOpen(true) }}>让本项目优先</Action>
        <ConfirmDialog open={open} onOpenChange={setOpen} title="让本项目优先" confirmLabel="让本项目优先" variant="primary" busy={create.isPending}
          description="下一个空槽先给本项目，不打断正在跑的任务。到期后自动恢复原有分配。"
          onConfirm={() => create.mutate({ projectId, hours }, {
            onSuccess: result => { setCreatedOverride(result); setOpen(false); toast.success(`本项目优先到期时间：${formatBeijingFullDateTime(result.until)}`) },
            onError: error => toast.error(error.message),
          })}>
          <Select value={String(hours)} onValueChange={value => { if (value) setHours(Number(value)) }}>
            <Field id="slot-priority-hours" label="优先时长（小时）">
              <Control kind="select"><SelectValue>{hours} 小时</SelectValue></Control>
            </Field>
            <SelectContent align="start">
              {Array.from({ length: 24 }, (_, i) => i + 1).map(value => <SelectItem key={value} value={String(value)}>{value} 小时</SelectItem>)}
            </SelectContent>
          </Select>
        </ConfirmDialog>
      </>}
      {limit.kind === 'space_full' && <Action variant="secondary" size="responsive" nativeButton={false} render={<Link to="/spaces" />}>调整槽位</Action>}
      {limit.kind === 'bot_share' && <Action variant="secondary" size="responsive" onClick={onReassign}>改派</Action>}
    </div>
  )
}
