import type { CheckResult, Criterion, Run, Task } from './types'

export function hasValue(value?: string | null): value is string {
  return !!value?.trim() && !/^(未知|unknown|—|-)$/i.test(value.trim())
}

// The workflow can allow a merge for skipped or baseline-failing checks.
// Report the actual evidence for each criterion separately from that decision.
export function criterionStatus(c: Criterion, checks: CheckResult[]) {
  const results = checks.filter(check => check.criteria?.includes(c.id))
  const statuses = results.length ? results.map(r => r.status) : [c.status]
  if (statuses.some(s => s === 'fail' || s === 'error' || s === 'baseline_fail')) return 'fail'
  return statuses.every(s => s === 'pass') ? 'pass' : 'pending'
}

export function taskDependencies(task: Task, projectTasks: Task[]) {
  const related = (id: string) => hasValue(id) && id !== task.id && id !== task.parentId
  const deps = [...new Set(task.deps?.filter(related))]
  const dependents = projectTasks.filter(x => related(x.id) && x.deps?.includes(task.id))
  return { deps, dependents }
}

export function runTimeline(runs: Run[]) {
  const stage = (r: Run) => r.kind === 'integrate' ? 2 : r.kind === 'verify' ? 1 : 0
  // The runs endpoint returns newest first, including ties on startedAt.
  const history = [...runs].reverse().sort((a, b) => a.startedAt - b.startedAt)
  const newest = history.at(-1)
  const timeline = [...history].sort((a, b) => stage(a) - stage(b))
  return { timeline, newest }
}
