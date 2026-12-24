import type { Message } from '@/lib/types'

type MessageOf<K extends Message['kind']> = Extract<Message, { kind: K }>

function editMessage<K extends Message['kind']>(
  messages: Message[], id: string, kind: K, edit: (message: MessageOf<K>) => void,
) {
  const message = messages.find((entry): entry is MessageOf<K> => entry.id === id && entry.kind === kind)
  if (!message) throw new Error(`Missing mock message ${id} (${kind})`)
  edit(message)
}

export function dispatchCardNumericLimits(messages: Message[], now: number) {
  editMessage(messages, 'cad-dispatch', 'dispatch', message => {
    message.estimatedMinutes = 1
    messages.push({
      ...message, id: 't769-dispatch-migration', at: now + 10, estimatedMinutes: 12_000,
      title: '迁移历史交付记录到分区索引',
      note: '迁移包含完整重建和分批核验，预留离线节点补传时间。',
    })
  })
}

export function dispatchBatchEmpty(messages: Message[]) {
  editMessage(messages, 'cad-batch', 'dispatch_batch', message => { message.items = [] })
}

export function dispatchBatchLongText(messages: Message[]) {
  editMessage(messages, 'cad-batch', 'dispatch_batch', message => {
    const [draft, release] = message.items
    draft.title = '补齐交付草稿从编辑工作区送往验收工作区时的审批记录和失败恢复入口'
    draft.note = '先在编辑工作区打开一份待提交的交付草稿，记下本地版本和目标分支。\n切换到验收工作区后恢复草稿，核对审批记录中仍保留来源工作区与提交人。'
    release.title = '为跨团队发布补充按批次归档的人工核验证据和可回查的部署记录'
    release.note = '把桌面与移动端的验收截图按发布批次归档，并记录预览地址和构建编号。\n发布完成后从部署记录回查原始任务，确认失败的复查证据也保留在同一批次。'
  })
}

export function dispatchBatchNumericLimits(messages: Message[], now: number) {
  editMessage(messages, 'cad-batch', 'dispatch_batch', message => {
    message.items = message.items.map(item => ({ ...item, estimatedMinutes: 1 }))
    messages.push({
      ...message, id: 't769-dispatch-batch-migration', at: now + 10,
      items: message.items.map(item => ({ ...item, estimatedMinutes: 12_000 })),
    })
  })
}

export function acceptanceProgressLongText(messages: Message[]) {
  editMessage(messages, 'cad-check', 'result', message => {
    message.acceptanceResult!.summary = '正在逐一比对交付指引在手机和平板上的截图，确认切换项目后仍显示各自的批次。\n截图核对完毕后将复查缓存恢复，并把首次打开与再次加载的结果一并记录到验收报告。'
  })
}

export function acceptanceProgressNumericLimits(messages: Message[], now: number) {
  editMessage(messages, 'cad-check', 'result', message => {
    message.acceptanceResult = {
      ...message.acceptanceResult, state: 'running', startedAt: Date.now(), current: 1, total: 2,
    }
    messages.push({
      ...message, id: 't769-acceptance-progress-archive', at: now + 10,
      acceptanceResult: {
        state: 'running', startedAt: Date.now() - 12_000_000, current: 9_999, total: 12_000,
        summary: '逐批核对迁移后的交付归档索引',
      },
    })
  })
}

export function acceptanceReportNumericLimits(messages: Message[]) {
  editMessage(messages, 'cad-acc-pass', 'result', message => {
    message.acceptanceResult!.elapsedSec = 12_000
    message.acceptanceResult!.summary = '完成了全量交付归档的索引比对'
  })
  editMessage(messages, 'cad-acc-fail', 'result', message => {
    message.acceptanceResult!.elapsedSec = 1
  })
}

export function acceptanceDecisionEmpty(messages: Message[]) {
  editMessage(messages, 'cad-guide-acceptance', 'result', message => {
    delete message.evidence
  })
}

export function mergeConfirmationNumericLimits(messages: Message[], now: number) {
  editMessage(messages, 'cad-merge-confirmation', 'result', message => {
    const merge = message.unverifiedMerge!
    message.unverifiedMerge = { ...merge, passedChecks: 0, totalChecks: 1 }
    messages.push({
      ...message, id: 't769-merge-confirmation-archive', at: now + 10,
      taskTitle: '复核归档迁移后再放行发布',
      unverifiedMerge: { ...merge, passedChecks: 9_999, totalChecks: 12_000 },
    })
  })
}

export function mergeConfirmationUnknown(messages: Message[]) {
  editMessage(messages, 'cad-merge-confirmation', 'result', message => {
    delete message.unverifiedMerge
    delete message.acceptanceResult
    message.taskId = 'T-76901'
    message.taskTitle = '确认旧交付任务的合并记录'
  })
}

export function developmentRunNumericLimits(messages: Message[], now: number) {
  editMessage(messages, 'cad-running', 'result', message => {
    const run = message.development!
    if (run.state !== 'running') throw new Error('Expected a running development message')
    message.development = { ...run, attempt: 1, startedAt: Date.now() }
    messages.push({
      ...message, id: 't769-development-run-archive', at: now + 10,
      headline: '正在按批重建旧交付记录索引。',
      development: { ...run, attempt: 1_000, startedAt: Date.now() - 12_000_000 },
    })
  })
}

export function developmentCommitEmpty(messages: Message[]) {
  editMessage(messages, 'cad-submitted', 'result', message => {
    message.commit = { ...message.commit!, count: 0, files: [] }
  })
}

export function developmentCommitUnknown(messages: Message[]) {
  editMessage(messages, 'cad-submitted', 'result', message => {
    delete message.commit!.verifierLabel
    message.commit!.verifierId = 'cad-retired-verifier'
  })
}

export function chatMessageError(messages: Message[], now: number) {
  messages.push({
    id: 't769-chat-send-failed', conversationId: 'group:cadora', author: 'user', at: now + 10,
    kind: 'text', text: '请保留昨天的交付预览，等移动端复核完成再归档。',
    localStatus: 'failed', localError: '群聊存储暂时不可用，请稍后重试',
  })
}

export function pmTimelineLongText(messages: Message[], now: number) {
  messages.push({
    id: 't769-pm-timeline-note', conversationId: 'pm:cadora', author: 'pm', at: now + 10,
    kind: 'text',
    text: '我核对了上周三个发布批次的预览记录。移动端验收仍需补一张切换工作区后的截图，桌面端的对比图已经归档。\n\n下一次交付从批次索引进入验收，先确认目标分支，再核对旧链接能否回查原始任务。完成后我会把迁移前后的记录链接发到项目组。',
  })
}

export function groupPlanUnknown(messages: Message[]) {
  editMessage(messages, 'cad-plan-ready', 'result', message => {
    delete message.planVersion
    message.actions = [{ id: 'approve', label: '确认方案', primary: true }]
  })
}

export function pmPlanUnknown(messages: Message[]) {
  editMessage(messages, 'cad-pm-plan-current', 'result', message => {
    delete message.planVersion
    message.headline = '技术方案已修订，等待确认'
    message.actions = [{ id: 'approve', label: '确认方案', primary: true }]
  })
}

export const chatCoverageScenarios = {
  dispatchCardNumericLimits, dispatchBatchEmpty, dispatchBatchLongText, dispatchBatchNumericLimits,
  acceptanceProgressLongText, acceptanceProgressNumericLimits, acceptanceReportNumericLimits,
  acceptanceDecisionEmpty, mergeConfirmationNumericLimits, mergeConfirmationUnknown,
  developmentRunNumericLimits, developmentCommitEmpty, developmentCommitUnknown,
  chatMessageError, pmTimelineLongText, groupPlanUnknown, pmPlanUnknown,
}
