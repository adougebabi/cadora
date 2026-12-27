import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { CircleAlert, GripVertical } from 'lucide-react'
import { toast } from 'sonner'
import { Action, FormOverlay } from '@/components/patterns'
import { useMoveTask } from '@/lib/queries'
import { applyMoveToTasks, computeMovePayload, laneTasks } from '@/lib/queue'
import type { Task } from '@/lib/types'

type Notice = 'conflict' | 'invalid'

const notices: Record<Notice, { title: string; detail: string }> = {
  conflict: { title: '队列顺序已更新', detail: '已同步最新顺序，请重新移动。' },
  invalid: { title: '移回本列才能放下', detail: '进行中和验收中的任务由系统调度。' },
}

/** The to-do lane as the queue orders it: only tasks a person can move. */
const movable = (tasks: readonly Task[]) => laneTasks(tasks, 'todo').filter(task => !task.queueWait && task.kind !== 'parent')

/**
 * Cadora Iris 调整待办顺序 (F 19–F 21): on phones the to-do order is staged in a sheet, then saved in one go.
 * Drag by the grip, or Space to pick up, arrows to move, Esc to cancel; 置顶 moves a row to the front.
 */
export function ReorderSheet({ projectId, tasks, open, onOpenChange }: { projectId: string; tasks: readonly Task[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const latest = movable(tasks)
  const latestKey = latest.map(task => task.id).join(',')
  const [base, setBase] = useState(latestKey)
  const [order, setOrder] = useState<string[]>(() => latest.map(task => task.id))
  const [notice, setNotice] = useState<Notice>()
  const [lifted, setLifted] = useState<{ id: string; from: string[] }>()
  const [saving, setSaving] = useState(false)
  const { mutateAsync } = useMoveTask(projectId)
  const list = useRef<HTMLOListElement>(null)
  const drag = useRef<{ id: string; from: string[]; pointer: number } | null>(null)
  const byId = new Map(latest.map(task => [task.id, task]))

  // Opening starts from the queue as it is now; later, a queue that moved underneath (another person, the
  // scheduler) replaces the staged order and says so (F 20).
  const opened = useRef(false)
  useEffect(() => {
    if (!open) { opened.current = false; return }
    const reset = () => {
      setBase(latestKey)
      setOrder(latestKey ? latestKey.split(',') : [])
      setLifted(undefined)
      drag.current = null
    }
    if (!opened.current) {
      opened.current = true
      reset()
      setNotice(undefined)
      return
    }
    if (saving || latestKey === base) return
    reset()
    setNotice('conflict')
  }, [open, saving, latestKey, base])

  const move = (id: string, to: number) => setOrder(current => {
    const rest = current.filter(other => other !== id)
    rest.splice(Math.max(0, Math.min(to, rest.length)), 0, id)
    return rest
  })

  function onGripKey(event: React.KeyboardEvent, id: string) {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      setLifted(lifted?.id === id ? undefined : { id, from: order })
    } else if (event.key === 'Escape' && lifted) {
      event.preventDefault()
      event.stopPropagation()
      setOrder(lifted.from)
      setLifted(undefined)
    } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && lifted?.id === id) {
      event.preventDefault()
      move(id, order.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1))
    }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id, from: order, pointer: event.pointerId }
    setLifted({ id, from: order })
  }
  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = drag.current
    const box = list.current?.getBoundingClientRect()
    if (!current || !box || current.pointer !== event.pointerId) return
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top - 24 && event.clientY <= box.bottom + 24
    if (!inside) { setNotice('invalid'); return }
    if (notice === 'invalid') setNotice(undefined)
    const rows = [...list.current!.querySelectorAll<HTMLElement>('[data-reorder-row]')]
    const centers = rows.map(row => { const r = row.getBoundingClientRect(); return r.top + r.height / 2 })
    const others = centers.filter((_, i) => order[i] !== current.id)
    const to = others.findIndex(center => event.clientY < center)
    move(current.id, to < 0 ? others.length : to)
  }
  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.pointer !== event.pointerId) return
    drag.current = null
    setLifted(undefined)
    // Let go outside the list: nothing moves.
    if (notice === 'invalid') setOrder(current.from)
  }

  async function save() {
    if (order.join(',') === latestKey) { onOpenChange(false); return }
    setSaving(true)
    let snapshot = [...tasks]
    try {
      for (let i = 0; i < order.length; i++) {
        const lane = movable(snapshot)
        if (lane[i]?.id === order[i]) continue
        const payload = computeMovePayload(snapshot, 'todo', order[i], i, laneTasks(snapshot, 'todo'))
        await mutateAsync({ taskId: order[i], ...payload })
        snapshot = applyMoveToTasks(snapshot, order[i], payload)
      }
      setBase(movable(snapshot).map(task => task.id).join(','))
      toast.success('待办顺序已保存', { id: 'board-order' })
      onOpenChange(false)
    } catch {
      // useMoveTask already says what went wrong and re-reads the queue.
    } finally {
      setSaving(false)
    }
  }

  const shown = order.filter(id => byId.has(id))
  return (
    <FormOverlay open={open} onOpenChange={onOpenChange} mode="sheet" title="调整待办顺序"
      footer={<>
        <Action variant="secondary" onClick={() => onOpenChange(false)}>取消</Action>
        <Action variant="primary" busy={saving} onClick={() => void save()} data-testid="reorder-save">保存顺序</Action>
      </>}>
      {notice
        ? <div className="iris-callout" role="status">
            <p className="iris-callout-title"><CircleAlert aria-hidden />{notices[notice].title}</p>
            <p className="iris-callout-detail">{notices[notice].detail}</p>
          </div>
        : <div className="grid gap-(--ui-space-8) text-(--ui-ink-3)">
            <p className="text-(length:--ui-text-3)">长按可移动，或使用上下键调整。</p>
            <p className="text-(length:--ui-text-compact-meta)">空格拿起或放下 · Esc 取消</p>
          </div>}
      <ol ref={list} aria-label="待办顺序" className="iris-reorder">
        {shown.map((id, index) => {
          const task = byId.get(id)!
          return (
            <li key={id} data-reorder-row data-lifted={lifted?.id === id || undefined}>
              <button type="button" className="iris-reorder-grip" aria-label={`移动 ${task.title}，第 ${index + 1} 位`} aria-pressed={lifted?.id === id}
                onKeyDown={event => onGripKey(event, id)} onPointerDown={event => onPointerDown(event, id)} onPointerMove={onPointerMove}
                onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
                <GripVertical aria-hidden />
              </button>
              <span className="min-w-0 flex-1 truncate">{task.title}</span>
              <button type="button" className="iris-reorder-top" disabled={index === 0} onClick={() => move(id, 0)}>置顶</button>
            </li>
          )
        })}
      </ol>
      <p className="sr-only" aria-live="polite">{lifted ? `已拿起，第 ${shown.indexOf(lifted.id) + 1} 位` : ''}</p>
    </FormOverlay>
  )
}
