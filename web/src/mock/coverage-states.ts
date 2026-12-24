import type {
  Bot, InboxItem, KnowledgeView, Message, Project, Run, Space, Task,
} from '@/lib/types'

export interface CoverageData {
  bots: Bot[]
  inbox: InboxItem[]
  knowledge: Record<string, KnowledgeView>
  messages: Message[]
  projects: Project[]
  runs: Run[]
  spaces: Space[]
  tasks: Task[]
}

type Fixture = (data: CoverageData, now: number) => void

function message<K extends Message['kind']>(data: CoverageData, id: string, kind: K) {
  const entry = data.messages.find((m): m is Extract<Message, { kind: K }> => m.id === id && m.kind === kind)
  if (!entry) throw new Error(`Missing mock message ${id}`)
  return entry
}

function task(data: CoverageData, id: string) {
  const entry = data.tasks.find(item => item.id === id)
  if (!entry) throw new Error(`Missing mock task ${id}`)
  return entry
}

function member(data: CoverageData, id: string) {
  const entry = data.bots.find(item => item.id === id)
  if (!entry) throw new Error(`Missing mock member ${id}`)
  return entry
}

const multiline = '先核对切换工作区前保存的交付批次和目标分支。\n再从归档索引打开原始任务，记录手机与桌面预览中的差异。'
export const composerLongText = multiline
export const taskFormsLongText = multiline
export const composerNumericLimits = 4
export const formFieldsNumericLimits = { minimum: 'a', maximum: 'archive-' + 'release-'.repeat(3) + 'snapshot' }
export const newProjectNumericLimits = formFieldsNumericLimits
export const newProjectLongText = 'https://git.example.com/release-engineering/cross-workspace-delivery-history-and-evidence-archive.git'
export const apiEngineFormLongText = 'https://inference.example.com/teams/release-engineering/services/delivery-summary-and-evidence-review/v1'
export const modelTiersLongText = 'release-evidence-review-with-cross-workspace-delivery-context'
export const pmPlanEmpty: Fixture = data => configurePlan(data, 0)
export const groupPlanNumericLimits: Fixture = data => configurePlan(data, 2048)
export const pmPlanNumericLimits = groupPlanNumericLimits
const planEmptySummary = '本次技术评审确认现有摘录接口可满足归档需求，无需新增开发任务。\n交付时复核已发布的查询接口和保留规则。'
const planNumericSummary = '按历史交付批次重建摘录索引，每个批次单独记录迁移与核对结果。\n导出后复查来源消息引用和验收证据，便于逐批重试。'
export const pmPlanSuccess: Fixture = data => {
  const entry = task(data, 'T-60')
  if (!entry.plan) throw new Error('Missing T-60 plan version')
  entry.state = 'done'
  entry.plan.tasks = ['T-91247']
}

function configurePlan(data: CoverageData, count: number) {
  const entry = task(data, 'T-60')
  if (!entry.plan) throw new Error('Missing T-60 plan version')
  const version = entry.plan
  // These versions are ready for approval. The seed answers refer to questions
  // from other versions and would prevent the card from rendering the count.
  version.answers = []
  version.plan = {
    ...version.plan,
    summary: count ? planNumericSummary : planEmptySummary,
    questions: [],
    answer_outcomes: [],
    resolved_questions: [],
    tasks: Array.from({ length: count }, (_, i) => ({
      title: `复核第 ${i + 1} 批交付归档`,
      brief: '重建该批摘录索引，并比对原始消息和归档预览。\n记录缺少的引用，运行恢复检查后写入交付证据。',
      size: 'small',
      criteria: ['批次索引可打开原始消息及归档预览。'],
    })),
  }
}
export const accountLoading = 2500
export const knowledgeDisabled = 2000
export const knowledgeEditDisabled = 2000
export const avatarEditorDisabled = 2000
export const pmStreamDisabled = 2000
export const pmPrototypeDisabled = 2000
export const pmResultDisabled = 2000
export const taskRunDisabled = 2000
export const selectControlsLongText = 'release/cross-workspace-delivery-history-and-mobile-verification-archive'
export const repositoryUnknown = { known: false, branches: [] }
export const botsError = '项目成员记录暂时无法读取'
export const taskActionsError = '暂时无法重新排队，任务分支仍已保留'
export const pmResultError = '验收未通过：切换工作区后仍显示上一批交付记录'
export const overlaysError = '当前发布窗口暂时禁止删除自动化'
export const toastCopyLongText = '目前仍有三项检查没有归档，请从验收报告重新打开原始预览。\n复核完 375px 和 1440px 的截图后，再将交付批次置顶。'

export const designProgressLongText: Fixture = data => {
  message(data, 'g-design-progress', 'result').headline = multiline
}
export const designProgressUnknown: Fixture = data => {
  delete message(data, 'g-design-progress', 'result').designVersion
}
export const groupPrototypeUnknown: Fixture = data => {
  const card = message(data, 'g10', 'prototype')
  delete card.branch
  delete card.commitSha
}
export const groupPrototypeNumericLimits: Fixture = data => {
  message(data, 'g10', 'prototype').version = 1024
}
export const pmPrototypeNumericLimits: Fixture = data => {
  const card = message(data, 'm5', 'prototype')
  card.version = 1024
  card.state = 'draft'
}
export const prototypePreviewNumericLimits: Fixture = (data, now) => {
  pmPrototypeNumericLimits(data, now)
  groupPrototypeNumericLimits(data, now)
  message(data, 'g10', 'prototype').note =
    '从第 1 版迭代至第 1024 版，已为手机和桌面统一摘录入口。\n这一版还补充了空列表返回入口，移除摘录时保留撤销操作。'
}

export const groupInvestigationError: Fixture = data => {
  message(data, 'cad-filter-investigation', 'investigation').routed = {
    tasks: [], decisions: [], memories: [], errors: ['调查结论已保存，但工作区关闭后无法派发复查任务。'],
  }
}

export const groupInvestigationNumericLimits: Fixture = data => {
  message(data, 'cad-filter-investigation', 'investigation').routed = {
    tasks: ['T-91247'],
    decisions: Array.from({ length: 256 }, (_, index) => `D-${76900 + index}`),
    memories: [],
  }
}

function quota(data: CoverageData) {
  const card = message(data, 'g9', 'text')
  if (!card.quota) throw new Error('Missing mock quota notice g9')
  return card.quota
}

export const groupQuotaEmpty: Fixture = data => {
  const notice = quota(data)
  notice.taskIds = []
  const reminder = data.inbox.find(item => item.id === notice.reminderId)
  if (reminder) reminder.affectedTasks = []
}
export const groupQuotaLongText: Fixture = data => { quota(data).reason = multiline }
export const groupQuotaNumericLimits: Fixture = data => {
  Object.assign(quota(data), { remaining: 0, limit: 120_000, unit: ' 次' })
}
export const groupQuotaUnknown: Fixture = data => {
  delete quota(data).remaining
  delete quota(data).limit
}
export const groupQuotaDisabled: Fixture = data => { quota(data).waiting = true }

export const retryCardNumericLimits: Fixture = data => {
  const retry = message(data, 'cad-g5', 'text').retry
  if (retry) Object.assign(retry, { attempt: 1024, total: 2048 })
}

export const pmDraftUnknown: Fixture = data => {
  const draft = message(data, 'cad-draft', 'decision')
  draft.resolved = true
  draft.taskIds = ['T-91247']
  delete draft.botNames
}
export const pmStreamError: Fixture = (data, now) => {
  data.messages.push({
    id: 't769-stream-question', conversationId: 'pm:cadora', author: 'user', at: now + 9, kind: 'text',
    text: '请核对交付批次和归档索引在备用空间的同步结果。',
  }, {
    id: 't769-stream-error', conversationId: 'pm:cadora', author: 'pm', at: now + 10, kind: 'text',
    text: '已核对交付批次。归档索引暂未同步到备用空间。',
    replyStatus: 'error', replyNotice: '备用空间断开，回复未能完成。', retryOf: 't769-stream-question',
  })
}

export const boardCardNumericLimits: Fixture = data => {
  const entry = task(data, 'T-91049')
  entry.runLimit = 8192
  delete entry.parkedReason
}
export const boardCardUnknown: Fixture = data => {
  // The compact non-running card exposes the missing branch in its assignee row.
  const entry = task(data, 'T-91050')
  delete entry.branch
  // On desktop waiting tasks use TaskRow, which has its own API instance fallback.
  const waiting = task(data, 'T-91092')
  waiting.engineKey = 'api'
  delete waiting.instanceName
}
export const taskDetailUnknown: Fixture = data => {
  const entry = task(data, 'T-91048')
  entry.engineKey = 'api'
  delete entry.instanceName
}
export const boardFiltersLongText: Fixture = data => {
  task(data, 'T-91108').labels = ['交付批次跨空间切换后的历史记录核对']
}
export const tabsChipsLongText = boardFiltersLongText
export const badgesLongText = boardFiltersLongText
export const taskDetailNumericLimits: Fixture = data => {
  const entry = task(data, 'T-91048')
  entry.execution = { attempt: 2048, total: 4096, percent: 50, trace: multiline }
}
export const taskActionsLongText: Fixture = data => {
  const entry = task(data, 'T-91049')
  entry.title = '交付草稿切换工作区后保留原始来源和完整的审批记录'
  entry.parkedReason = multiline
}

export const inboxCardEmpty: Fixture = (data, now) => {
  data.inbox.unshift({
    id: 't769-inbox-history-imported', kind: 'failure', title: '归档索引已接收历史任务状态',
    detail: '归档服务只送达通知，当前记录没有可执行操作。',
    at: now + 10, actions: [],
  })
}

export const knowledgeNumericLimits: Fixture = data => {
  const knowledge = data.knowledge.cadora
  if (!knowledge) throw new Error('Missing knowledge seed cadora')
  const group = knowledge.docs.find(doc => doc.group === 'rule')
  if (!group) throw new Error('Missing cadora documentation seed')
  knowledge.docs = Array.from({ length: 128 }, (_, index) => ({
    ...group, id: `t769-release-rule-${index + 1}`,
    category: 'workflow', status: 'active', path: `.cadora/rules/release-check-${index + 1}.md`,
    title: `交付核对规则 ${index + 1}`,
    body: '查验发布记录关联的工作区和目标分支。\n核对归档预览能打开对应的验收报告。',
  }))
}

export const knowledgeEditNumericLimits: Fixture = (data, now) => {
  const knowledge = data.knowledge['mist-tide']
  const proposal = knowledge?.proposals.find(item => item.id === 'KP-21')
  if (!proposal) throw new Error('Missing mock proposal KP-21')
  knowledge.proposals = Array.from({ length: 64 }, (_, index) => ({
    ...proposal, id: `KP-${76900 + index}`, created: now - index,
    title: `细化展签归档审阅规则 ${index + 1}`,
    path: `.cadora/rules/label-archive-${index + 1}.md`,
  }))
}

export const botsLongText: Fixture = data => {
  member(data, 'cad-dev').name = '交付批次归档和跨工作区切换复核 · 折纸 Bot'
}
export const mentionLongText = botsLongText
export const botsNumericLimits: Fixture = data => {
  member(data, 'cad-dev').slotLimit = 64
  member(data, 'cad-qa').slotLimit = 1
}
export const spacesLongText: Fixture = data => {
  const node = data.spaces.find(space => space.id === 'demo-node-amber')
  if (node) node.name = '交付归档空间 · 用于验证跨工作区批次索引迁移和预览截图保留'
}



export const groupQuotaError = '节点尚未确认额度恢复，挂起任务继续等待'
export const quotaDisabled = 2200
export const navigationError = '项目会话目录暂时无法读取'
export const mentionUnknown = 'cad-dev'
export const apiEnginesLongText = '跨工作区交付摘要和验收证据归档专用模型服务'
export const commonListsError = '任务索引暂时无法读取'
export const appErrorError = '控制面暂时无法读取 API 实例目录'
export const appErrorLoading = 2200
export const appErrorSuccess = 4
export const selectControlsUnknown = repositoryUnknown

export const navigationNumericLimits: Fixture = (data, now) => {
  data.tasks.push(...Array.from({ length: 256 }, (_, index): Task => ({
    id: `T-${77100 + index}`, title: `补录交付归档索引 · 批次 ${index + 1}`, projectId: 'cadora',
    botId: 'cad-dev', kind: 'dev', state: 'ready', queueRank: index + 1, criteria: [],
    deps: [], flags: [], reworkCount: 0, updatedAt: now - index,
  })))
  // Use an existing project with a known queue of zero as the comparison.
  for (const entry of data.tasks) {
    if (entry.projectId === 'mist-tide' && entry.state === 'ready') delete entry.queueRank
  }
  for (const run of data.runs) {
    if (run.state === 'queued' && data.tasks.some(entry => entry.id === run.taskId && entry.projectId === 'mist-tide')) {
      run.state = 'suspended'
    }
  }
}

export const boardSubtasksNumericLimits: Fixture = (data, now) => {
  data.tasks.push(...Array.from({ length: 64 }, (_, index): Task => ({
    id: `T-${77400 + index}`, title: `归档第 ${index + 1} 组标本摘录`, projectId: 'mist-tide',
    parentId: 'T-91028', botId: 'mist-tide-dev-1', kind: 'dev', state: 'done',
    criteria: [], deps: [], flags: [], reworkCount: 0, updatedAt: now - index,
  })))
}
export const taskEvidenceNumericLimits: Fixture = data => {
  task(data, 'T-91050').criteria = []
  task(data, 'T-91193').criteria = Array.from({ length: 64 }, (_, index) => ({
    id: `C${index + 1}`, text: `复核第 ${index + 1} 个交付索引能打开原始预览和验收证据。`, status: 'pass',
  }))
}

export const boardFiltersUnknown: Space[] = []
export const tabsChipsUnknown = boardFiltersUnknown
export const navigationUnknown = boardFiltersUnknown
export const switchControlsLongText = '旧交付归档的空间同步和验收证据补传'
export const prototypePreviewDisabled = 2200
export const taskEvidenceDisabled = 2200
export const groupResultDisabled = 2200
export const groupPrototypeDisabled = 2200
export const taskDetailDisabled = 2200

export const coverageFixtures = {
  groupPlanNumericLimits, pmPlanEmpty, pmPlanNumericLimits, pmPlanSuccess,
  designProgressLongText, designProgressUnknown, groupPrototypeUnknown, groupPrototypeNumericLimits,
  pmPrototypeNumericLimits, prototypePreviewNumericLimits, groupInvestigationError, groupInvestigationNumericLimits,
  groupQuotaEmpty, groupQuotaLongText, groupQuotaNumericLimits, groupQuotaUnknown, groupQuotaDisabled,
  retryCardNumericLimits, pmDraftUnknown, pmStreamError, pmStreamDisabled: pmStreamError, boardCardNumericLimits, boardCardUnknown,
  taskDetailUnknown, boardFiltersLongText, tabsChipsLongText, badgesLongText, taskDetailNumericLimits, taskActionsLongText,
  inboxCardEmpty, knowledgeNumericLimits, knowledgeEditNumericLimits, botsLongText, mentionLongText, botsNumericLimits,
  spacesLongText, navigationNumericLimits, boardSubtasksNumericLimits, taskEvidenceNumericLimits,
  pmResultError: (data: CoverageData) => {
    const card = message(data, 'm6', 'result')
    card.outcome = 'fail'
    card.headline = pmResultError
  },
}
