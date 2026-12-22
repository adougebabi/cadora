import type { Message } from '@/lib/types'

// ?draft=outcome adds confirmed drafts to the Cadora PM chat (T-709): one whose four items all matched
// existing tasks, one partly new, and an older reply stored with the raw tool result as its detail (I-235).
export function withDraftOutcomes(conversationId: string, messages: Message[]): Message[] {
  if (conversationId !== 'pm:cadora' || new URLSearchParams(globalThis.location?.search).get('draft') !== 'outcome') return messages
  const at = Date.now() - 60_000
  const existing = ['T-91048', 'T-91049', 'T-91050', 'T-91092']
  const tasks = existing.map((_, i) => ({ title: `第 ${i + 1} 项改动`, side: '前端' as const, botName: '折纸 Bot', criteria: [] }))
  const legacyDetail = JSON.stringify({
    created: [],
    notCreated: existing.map(id => ({ ID: id, Title: '已有任务', State: 'developing' })),
    notCreatedWhy: '已有相似的未完成任务，没有重复建。要重做或重派就对原任务用 task_action（retry，可带 note）；他明确要再建一个时才传 duplicate_ok',
  })
  const fixtures: Message[] = [
    {
      id: 'draft-all-existing', conversationId, author: 'pm', at, kind: 'text', text: '按四项拆好了。',
      tasks, decisionId: 'D-709a', question: '按这个草案建 4 个任务吗？', options: [], draftState: 'created', resolved: true,
      chosen: 'build', chosenLabel: '没问题，开工吧', chosenAt: at, taskIds: [], botNames: [], existingTaskIds: existing,
    },
    { id: 'draft-all-existing-reply', conversationId, author: 'pm', at: at + 1000, kind: 'text', text: `这 4 项已经建过，这次没有重复建：${existing.join('、')}。` },
    {
      id: 'draft-mixed', conversationId, author: 'pm', at: at + 2000, kind: 'text', text: '补一项新的。',
      tasks: tasks.slice(0, 3), decisionId: 'D-709b', question: '按这个草案建 3 个任务吗？', options: [], draftState: 'created', resolved: true,
      chosen: 'build', chosenLabel: '没问题，开工吧', chosenAt: at, taskIds: ['T-91107'], botNames: ['折纸 Bot'], existingTaskIds: ['T-91048', 'T-91049'],
    },
    { id: 'draft-mixed-reply', conversationId, author: 'pm', at: at + 3000, kind: 'text', text: '我新建了 T-91107 并派工；另外 2 项已经建过，这次没有重复建：T-91048、T-91049。' },
    { id: 'draft-legacy-reply', conversationId, author: 'pm', at: at + 4000, kind: 'text', text: '我这次没有新建任务。', detail: legacyDetail },
    { id: 'draft-other-detail', conversationId, author: 'pm', at: at + 5000, kind: 'text', text: '我这次没有新建任务。', detail: '草案里的任务都被你删掉了。' },
  ]
  return [...messages, ...fixtures]
}
