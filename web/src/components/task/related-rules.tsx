import { BookOpen } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { DirectoryRow } from '@/components/patterns'
import { isRule } from '@/components/knowledge/rules'
import { useKnowledge } from '@/lib/queries'
import type { Task } from '@/lib/types'

/**
 * Cadora Iris 关联规则 (D 01 / E 14): project rules this task touches: written from it, proposed by it, or tagged
 * with one of its labels. Each opens in project knowledge.
 */
export function RelatedRules({ task, pid }: { task: Task; pid: string }) {
  const knowledge = useKnowledge(pid)
  const navigate = useNavigate()
  const k = knowledge.data
  if (!k) return null
  const proposed = new Set(k.proposals.filter(p => p.originTaskId === task.id || p.taskId === task.id).map(p => p.path))
  const labels = new Set(task.labels ?? [])
  const rules = k.docs.filter(isRule).filter(doc =>
    doc.taskId === task.id || proposed.has(doc.path) || (doc.tags ?? []).some(tag => labels.has(tag)))
  if (!rules.length) return null
  const why = (doc: (typeof rules)[number]) => doc.taskId === task.id ? '由此任务写入' : proposed.has(doc.path) ? '此任务提出的修改' : '标签相同'
  return (
    <section aria-label="关联规则" className="grid gap-(--ui-space-12)">
      <h2 className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">关联规则</h2>
      <ul>
        {rules.map(doc => (
          <li key={doc.id}>
            <DirectoryRow icon={<BookOpen />} title={doc.title} detail={`${why(doc)} · ${doc.path.split('/').pop()}`} end="查看"
              onClick={() => void navigate({ to: '/p/$pid/knowledge', params: { pid }, search: { tab: 'library', doc: doc.id } })} />
          </li>
        ))}
      </ul>
    </section>
  )
}
