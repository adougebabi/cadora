import type { TechPlan } from './types'

export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string }

/** Line-by-line difference of two texts (longest common subsequence). */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0))
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i][j] = before[i] === after[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      out.push({ kind: 'same', text: before[i] })
      i++
      j++
    } else if (i < before.length && (j >= after.length || common[i + 1][j] >= common[i][j + 1])) {
      out.push({ kind: 'removed', text: before[i++] })
    } else {
      out.push({ kind: 'added', text: after[j++] })
    }
  }
  return out
}

const lines = (text?: string) => (text ?? '').split('\n').map(line => line.trim()).filter(Boolean)

/** The plan's text, section by section, as the lines a rewrite is compared on. */
function sections(p: TechPlan): [string, string[]][] {
  return [
    ['概要', lines(p.summary)],
    ['目标与不做的', [...lines(p.goal), ...(p.non_goals ?? []).map(x => `不做：${x}`)]],
    ['整个功能怎么算做完', [...lines(p.journey?.text), ...(p.journey?.needs ?? []).map(x => `需要提供：${x}`)]],
    ['方案', lines(p.approach)],
    ['考虑过的备选', (p.alternatives ?? []).map(a => `${a.title}：${a.why_not}`)],
    ['接口变更', (p.api ?? []).map(a => [a.change, a.method, a.path, a.detail && `— ${a.detail}`].filter(Boolean).join(' '))],
    ['数据变更', (p.data ?? []).map(d => [`${d.entity}：${d.change}`, d.migration && `迁移：${d.migration}`, d.rollback && `回滚：${d.rollback}`].filter(Boolean).join('；'))],
    ['风险', (p.risks ?? []).map(r => [r.level, r.risk, r.mitigation && `— ${r.mitigation}`].filter(Boolean).join(' '))],
    ['开发任务', p.tasks.flatMap(task => [
      [task.title, task.size && `（${task.size}）`, task.deps?.length && `，先做：${task.deps.join('、')}`].filter(Boolean).join(''),
      ...lines(task.brief).map(line => `${task.title} · ${line}`),
      ...task.criteria.map(c => `${task.title} · ${c}`),
    ])],
  ]
}

/** What a rewrite changed, by section; sections that read the same are left out. */
export function planChanges(before: TechPlan, after: TechPlan): { title: string; lines: DiffLine[] }[] {
  const old = new Map(sections(before))
  return sections(after)
    .map(([title, now]) => ({ title, lines: diffLines(old.get(title) ?? [], now).filter(line => line.kind !== 'same') }))
    .filter(section => section.lines.length > 0)
}
