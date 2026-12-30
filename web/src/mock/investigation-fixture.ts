import type { InvestigationMessage, Message } from '@/lib/types'

// ?investigation=discussion: an answer of the plan bot, and a feature's journey that was not walked through.
const discussion: InvestigationMessage = {
  id: 'pm:cadora-discussion', conversationId: 'pm:cadora', author: 'bot:cad-plan', at: Date.now() - 90_000,
  kind: 'investigation', taskId: 'T-91246', title: '讨论：为什么每个任务都通过了，功能还是不能用', discuss: true,
  report: {
    conclusion: '**因为没有任何一步去验整个功能。**\n\n每个任务只对照自己的标准验收：\n\n- 接口任务验了接口能返回；\n- 页面任务验的是 mock 数据；\n- 没有人把两边接起来，用真实账号走一遍。\n\n建议先在派工前定下一条真实用法，全部合并后按它走一遍，走通才算完成。\n\n你更在意先补这一步，还是先查现有功能里还有哪些没接上？',
    evidence_level: 'code', evidence: [{ task_id: 'T-91246', note: '这个任务验收时用的是 mock 数据' }],
  },
}
const walked: InvestigationMessage = {
  id: 'pm:cadora-journey', conversationId: 'pm:cadora', author: 'bot:cad-qa', at: Date.now() - 80_000,
  kind: 'investigation', taskId: 'T-91246', title: '走通：草稿直接送审',
  report: {
    conclusion: '还不能用。点「直接送审」后页面一直在转，审核队列里没有这份草稿。', evidence_level: 'external', evidence: [],
    journey: { status: 'fail', steps: [
      { step: '打开一份草稿', status: 'pass', note: '内容正常显示' },
      { step: '点「直接送审」', status: 'fail', note: '请求返回 404，页面没有提示' },
      { step: '在审核队列里看到它', status: 'skipped' },
    ] },
  },
}

// Exercise older reports without adding another investigation card to the demo.
export function withIncompleteInvestigation(messages: Message[]): Message[] {
  const query = new URLSearchParams(globalThis.location?.search)
  if (query.get('investigation') === 'discussion') return messages.flatMap(message => message.id === 'pm:cadora-report' ? [message, discussion, walked] : [message])
  if (query.get('investigation') !== 'incomplete') return messages
  return messages.map(message => {
    if (message.kind !== 'investigation' || message.id !== 'cad-filter-investigation') return message
    return {
      ...message,
      report: { ...message.report, reproduction: undefined },
      routed: undefined,
    }
  })
}
