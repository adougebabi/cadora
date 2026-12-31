import type { Message, PlanVersion, Task } from '@/lib/types'

export function interleavePlanRounds(tasks: Task[], now: number) {
  const clips = tasks.find(task => task.id === 'T-60')
  const archive = tasks.find(task => task.id === 'T-61')
  if (!clips?.plan?.history?.[0] || !archive?.plan) throw new Error('Missing mock plans T-60 or T-61')

  const second = clips.plan
  function write(task: Task, source: PlanVersion, created: number, approach: string) {
    const previous = source.version > 1 ? task.plan : undefined
    task.updatedAt = created
    task.plan = {
      ...source,
      created,
      plan: { ...source.plan, approach },
      history: previous ? [...(previous.history ?? []), previous] : [],
    }
  }

  write(clips, clips.plan.history[0], now - 120_000, '摘录初稿按消息编号记录来源，存储位置待确认。')
  write(archive, archive.plan, now - 60_000, '归档查询按归档时间和记录编号生成分页游标。')
  write(clips, second, now, '摘录修订稿使用独立的 cue_clips 表，按用户和消息编号去重。')
}

export function addThirdPlanRound(tasks: Task[], now: number) {
  const task = tasks.find(task => task.id === 'T-60')
  if (!task?.plan) throw new Error('Missing mock plan T-60')
  const { history = [], answers, ...second } = task.plan
  task.updatedAt = now
  task.plan = {
    ...second,
    version: 3,
    runId: 'R-60-3',
    created: now,
    answers,
    history: [...history, second],
    plan: {
      ...second.plan,
      summary: '摘录册采用游标分页，每页 50 条。',
      approach: '游标由摘录时间和记录 ID 组成，按这两个字段倒序翻页。',
      questions: second.plan.questions?.slice(1),
      answer_outcomes: [
        ...(second.plan.answer_outcomes ?? []),
        { answer_id: 2, adopted: true, applied: '摘录册接口按游标分页，每页 50 条。' },
      ],
    },
  }
}

// Show an older message against the current task detail without adding a second demo card.
export function withHistoricalPlan(messages: Message[]): Message[] {
  if (new URLSearchParams(globalThis.location?.search).get('plan') !== 'historical') return messages
  return messages.map(message => {
    if (message.kind !== 'result' || message.id !== 'cad-plan-ready') return message
    return {
      ...message,
      planVersion: undefined,
      headline: '方案 v1 已完成，待确认',
      detail: '新增消息摘录表和接口。',
    }
  })
}
