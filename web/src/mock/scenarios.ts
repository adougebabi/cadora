import { coverageFixtures, type CoverageData } from './coverage-states.ts'
import { chatCoverageScenarios } from './coverage-chat.ts'
import { longDecisionInboxItem } from './inbox.ts'
import type { Bot, InboxItem, Message, Project, Run, Space, Task } from '@/lib/types'

export {
  accountLoading, apiEngineFormLongText, apiEnginesLongText, appErrorError,
  appErrorLoading, appErrorSuccess, avatarEditorDisabled, badgesLongText,
  boardCardNumericLimits, boardCardUnknown, boardFiltersLongText, boardFiltersUnknown,
  boardSubtasksNumericLimits, botsError, botsLongText, botsNumericLimits,
  commonListsError, composerLongText, composerNumericLimits, designProgressLongText,
  designProgressUnknown, formFieldsNumericLimits, groupInvestigationError, groupInvestigationNumericLimits,
  groupPlanNumericLimits, groupPrototypeDisabled, groupPrototypeNumericLimits, groupPrototypeUnknown,
  groupQuotaDisabled, groupQuotaEmpty, groupQuotaError, groupQuotaLongText,
  groupQuotaNumericLimits, groupQuotaUnknown, groupResultDisabled, inboxCardEmpty,
  knowledgeDisabled, knowledgeEditDisabled, knowledgeEditNumericLimits, knowledgeNumericLimits,
  mentionLongText, mentionUnknown, modelTiersLongText, navigationError,
  navigationNumericLimits, navigationUnknown, newProjectLongText, newProjectNumericLimits,
  overlaysError, pmDraftUnknown, pmPlanEmpty, pmPlanNumericLimits,
  pmPlanSuccess, pmPrototypeDisabled, pmPrototypeNumericLimits, pmResultDisabled,
  pmResultError, pmStreamDisabled, pmStreamError, prototypePreviewDisabled,
  prototypePreviewNumericLimits, quotaDisabled, repositoryUnknown, retryCardNumericLimits,
  selectControlsLongText, selectControlsUnknown, spacesLongText, switchControlsLongText,
  tabsChipsLongText, tabsChipsUnknown, taskActionsError, taskActionsLongText,
  taskDetailDisabled, taskDetailNumericLimits, taskDetailUnknown, taskEvidenceDisabled,
  taskEvidenceNumericLimits, taskFormsLongText, taskRunDisabled, toastCopyLongText,
} from './coverage-states.ts'

interface ScenarioData {
  bots: Bot[]
  inbox: InboxItem[]
  messages: Message[]
  projects: Project[]
  runs: Run[]
  spaces: Space[]
  tasks: Task[]
}

const projectId = 'cadora'

export const boardPinTaskId = 'T-75302'
export const boardKeyboardTaskId = 'T-75303'
export const planCardReply = '1. 每页 30 条。\n  2. 保留摘录并标注来源已删除。'
export const workflowScrollSpaceCount = 60

function addBoardTasks(tasks: Task[], now: number) {
  // Keep the first three cards together so pin and keyboard reorder start near the top of the lane.
  const leadingCards = 3
  let queueEnd = leadingCards
  for (const task of tasks) {
    if (task.projectId !== projectId || !task.queuePos) continue
    task.queuePos += leadingCards
    queueEnd = Math.max(queueEnd, task.queuePos)
  }
  tasks.push(...Array.from({ length: 12 }, (_, index): Task => ({
    id: `T-${75301 + index}`,
    title: `验收任务 ${index + 1}：复核交付批次`,
    projectId, kind: 'dev', state: 'ready', botId: 'cad-dev',
    priority: 'medium', queuePos: index < leadingCards ? index + 1 : queueEnd + index - leadingCards + 1,
    criteria: [], deps: [], reworkCount: 0, updatedAt: now - index, flags: [],
  })))
}

function addInboxRows(inbox: InboxItem[], now: number) {
  inbox.push(...Array.from({ length: 14 }, (_, index): InboxItem => ({
    id: `decision:D-753-${index + 1}`,
    kind: 'decision', projectId,
    title: `验收待办 ${index + 1}：确认交付批次`,
    detail: '请复核交付说明和验收结果，确认后归档。',
    at: now - index,
    actions: [{ id: 'skip', label: '稍后处理' }, { id: 'approve', label: '确认归档', primary: true }],
  })))
}

// Unread items waiting on the person, so the inbox opens with 「全部」 selected and its 「含已处理」 note shown.
function addUnreadInbox(inbox: InboxItem[], now: number) {
  inbox.push(...Array.from({ length: 3 }, (_, index): InboxItem => ({
    id: `decision:D-748-${index + 1}`,
    kind: 'decision', projectId, read: false,
    title: `未读待办 ${index + 1}：确认筛选胶囊对比度`,
    detail: '请查看选中胶囊里的说明文字是否清楚可读。',
    at: now - index,
    actions: [{ id: 'approve', label: '确认可读', primary: true }],
  })))
}

function addWorkflowSpaces(data: ScenarioData, now: number) {
  const project = data.projects.find(project => project.id === projectId)
  if (!project) return
  const spaces = Array.from({ length: workflowScrollSpaceCount }, (_, index): Space => ({
    id: `t753-workflow-node-${index + 1}`,
    name: `流程与策略验收 · 交付批次专用工作空间 ${String(index + 1).padStart(2, '0')}`,
    state: 'online', lastSeen: now, labels: ['linux'], slots: 2, slotsUsed: 0,
    cpu: '4 核', memory: '16 GB', workBytes: 0, repoBytes: 0,
    engines: [{ name: 'Codex', state: 'ok' }], projects: [projectId],
  }))
  data.spaces.push(...spaces)
  project.settings = { ...project.settings, devSpaces: spaces.map(space => space.id) }
}

function addPlanCard(messages: Message[], now: number) {
  // Keep a scrollable conversation around the plan without loading unrelated result cards.
  const nearbyMessages = new Set([
    'cad-g-long', 'cad-quote-group-long', 'cad-plan-note',
    'cad-mention-sample', 'cad-mention-ack', 'cad-g-progress',
  ])
  const conversationId = `group:${projectId}`
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.conversationId === conversationId && message.id !== 'cad-plan-ready' && !nearbyMessages.has(message.id)) {
      messages.splice(index, 1)
    }
  }
  const demoCard = messages.findIndex(message => message.id === 'cad-plan-ready')
  const card: Message = {
    id: 't753-plan-card', conversationId, author: 'bot:cad-plan',
    at: now, kind: 'result', taskId: 'T-60', phase: 'result', outcome: 'info', planVersion: 2,
    headline: '技术方案已完成，待确认',
  }
  if (demoCard === -1) messages.push(card)
  else messages.splice(demoCard, 1, card)
}

export function pmTimelineUnknown(bots: Bot[]) {
  const pm = bots.find(bot => bot.id === 'cad-pm')
  if (!pm) throw new Error('Missing mock PM cad-pm')
  // The PM exists, but older node reports can omit these fields.
  Reflect.deleteProperty(pm, 'status')
  Reflect.deleteProperty(pm, 'costToday')
}

export function taskRunNumericLimits(runs: Run[]) {
  for (const [id, input] of [['R-91193-dev', 0], ['R-91193-qa', 12_000_000]] as const) {
    const run = runs.find(candidate => candidate.id === id)
    if (!run) throw new Error(`Missing mock run ${id}`)
    run.usage = { known: true, input, output: 0, cached: 0, cacheWrite: 0, cost: 0 }
  }
}

/** One space: 并发设置 then opens 调整并发 (the steppers) directly instead of listing the spaces first.
    Its name wraps in the dialogs and the toast that quote it. */
export function spacesSingle(data: Pick<ScenarioData, 'spaces'>) {
  data.spaces = data.spaces.filter(space => space.id === 'demo-node-amber')
  for (const space of data.spaces) space.name = '琥珀演示节点 · 雾汐标本馆与砂铃巡星台共用，负责交付批次构建、预览截图归档和验收'
}

/** A word the group messages and two projects' latest messages contain, so every search on the group page has results. */
export const groupSearchTerm = '批次索引'

/** Group chat with multi-line messages to search, from the chat's own search box and from the project search (Ctrl/⌘ K). */
export function groupSearch(messages: Message[], now: number) {
  const group = `group:${projectId}`
  messages.push(
    { id: 't1004-search-plan', conversationId: group, author: 'pm', kind: 'text', at: now, text: `批次索引今天分三步交付，请按顺序接手：

1. 先补齐历史交付记录的批次编号，缺编号的记录单独列出来，不要自动猜。
2. 再切换看板和任务详情的筛选，两处要用同一份批次索引。
3. 最后在手机和桌面各截一张图，附上预览地址和任务编号。` },
    { id: 't1004-search-dev', conversationId: group, author: 'bot:cad-dev', kind: 'text', at: now + 1, text: `我已补齐 128 条历史记录的编号，其中 3 条找不到对应批次，已经列在任务说明里。
接下来我会切换看板筛选，切换项目后会重新读取批次索引，避免沿用上一个项目的选择。` },
    { id: 't1004-search-note', conversationId: group, author: 'bot:cad-ops', kind: 'text', at: now + 2, text: `预览节点的磁盘已经清理完，可以开始截图。
截图会保留七天，过期前我会再提醒一次。` },
    { id: 't1004-search-qa', conversationId: group, author: 'bot:cad-qa', kind: 'text', at: now + 3, text: `批次索引的手机端检查已经开始，我会先看筛选，再看返回后的滚动位置。
桌面端等看板筛选合入后再查，结果会一起写进验收报告。` },
    { id: 't1004-search-mist', conversationId: 'group:mist-tide', author: 'pm', kind: 'text', at: now + 3, text: `展签导出也要用到批次索引，等 cadora 那边合入后再开工。
在那之前先核对展区名称，避免导出后再改一遍。` },
  )
}

export function workflowDisabled(projects: Project[]) {
  const project = projects.find(candidate => candidate.id === projectId)
  if (project) project.settings.reworkCap = 10
}

export function injectScenario(data: ScenarioData & CoverageData, now: number) {
  // Keep the scene and tab in one query so hash history parses both values.
  const location = globalThis.location
  const route = location?.hash?.slice(1).split('#', 1)[0] ?? ''
  const routeQuery = route.split('?', 2)[1]
  const scenario = new URLSearchParams(routeQuery).get('mock-scenario')
    ?? new URLSearchParams(location?.search).get('mock-scenario')
  if (scenario && Object.hasOwn(chatCoverageScenarios, scenario)) {
    chatCoverageScenarios[scenario as keyof typeof chatCoverageScenarios](data.messages, now)
  }
  if (scenario && Object.hasOwn(coverageFixtures, scenario)) {
    coverageFixtures[scenario as keyof typeof coverageFixtures](data, now)
  }
  switch (scenario) {
    case 'quote-toolbar': {
      const conversationId = `pm:${projectId}`
      // Keep the selected decision and a plain reply in a scrollable, settled conversation.
      data.messages = data.messages.filter(message => message.conversationId !== conversationId ||
        message.id === 'cad-p-card' || message.id === 'cad-p4')
      data.messages.push(...Array.from({ length: 14 }, (_, index): Message => ({
        id: `t849-pm-note-${index + 1}`, conversationId, author: 'pm', kind: 'text', at: now + index,
        text: `我已核对第 ${index + 1} 批交付记录。`,
      })))
      data.messages.push({ id: 't849-pm-short', conversationId, author: 'user', kind: 'text', at: now + 14, text: '好' })
      break
    }
    case 'quote-toolbar-group': {
      const conversationId = `group:${projectId}`
      // Plain text neighbors keep geometry measurements independent of card loading and mock progress updates.
      data.messages = data.messages.filter(message => message.conversationId !== conversationId)
      data.messages.push(
        { id: 't849-group-before', conversationId, author: 'bot:cad-dev', kind: 'text', at: now - 2, text: '我已核对交付清单。' },
        { id: 't849-group-text', conversationId, author: 'bot:cad-dev', kind: 'text', at: now - 1, text: '我按反馈更新了交付说明。' },
        { id: 't849-group-after', conversationId, author: 'bot:cad-dev', kind: 'text', at: now, text: '我会把检查结果补到交付记录里。' },
      )
      break
    }
    case 'pmTimelineUnknown':
      pmTimelineUnknown(data.bots)
      break
    case 'taskRunNumericLimits':
      taskRunNumericLimits(data.runs)
      break
    case 'groupSearch':
      groupSearch(data.messages, now)
      break
    case 'spacesSingle':
      spacesSingle(data)
      break
    case 'workflowDisabled':
      workflowDisabled(data.projects)
      break
    case 'board':
      addBoardTasks(data.tasks, now)
      break
    case 'inbox-list':
      addInboxRows(data.inbox, now)
      break
    case 'inbox-decision-long':
      data.inbox.push(longDecisionInboxItem(now))
      break
    case 'inbox-unread':
      addUnreadInbox(data.inbox, now)
      break
    case 'workflow-scroll':
      addWorkflowSpaces(data, now)
      break
    case 'plan-card-reply':
      addPlanCard(data.messages, now)
      break
    case 'plan-card-rewrite': {
      addPlanCard(data.messages, now)
      const version = data.tasks.find(task => task.id === 'T-60')?.plan
      if (!version) throw new Error('Missing mock plan T-60')
      // This plan has a submitted note awaiting the bot, with no questions to fill in.
      version.plan.questions = []
      version.answers = [{ id: 3, version: version.version, question: 0, text: planCardReply }]
      break
    }
    case 'wip-cap-dispatch':
      addWipCapDispatchScenario(data, now)
      break
  }
  return scenario
}

function addWipCapDispatchScenario(data: ScenarioData, now: number) {
  const project = data.projects.find(candidate => candidate.id === projectId)
  if (project) project.settings = { ...project.settings, humanWipCap: 4 }

  const space = data.spaces.find(candidate => candidate.id === 'demo-node-amber')
  if (space) space.slots = Math.max(space.slots, 4)

  // Inject 14 pending items ("等你处理的事") across inbox and board, well above humanWipCap=4.
  data.inbox.push(...Array.from({ length: 14 }, (_, index): InboxItem => ({
    id: `decision:D-954-${index + 1}`,
    kind: 'decision',
    projectId,
    title: `待处理事项 ${index + 1}：确认交付批次`,
    detail: '请复核交付说明和验收结果，确认后归档。',
    at: now - index,
    actions: [{ id: 'skip', label: '稍后处理' }, { id: 'approve', label: '确认归档', primary: true }],
  })))

  data.tasks.push(...Array.from({ length: 12 }, (_, index): Task => ({
    id: `T-${95411 + index}`,
    title: `待确认交付 ${index + 1}：复核变更记录`,
    projectId,
    kind: 'dev',
    state: 'awaiting_approval',
    botId: 'cad-dev',
    priority: 'medium',
    criteria: [],
    deps: [],
    reworkCount: 0,
    updatedAt: now - index,
    flags: [],
  })))

  // Ensure a dispatchable running task and a queued ready task that is not blocked by WIP cap.
  for (const task of data.tasks) {
    if (task.projectId === projectId && task.queuePos) task.queuePos += 1
    if (task.projectId === projectId && task.queueRank) task.queueRank += 1
  }

  data.tasks.push(
    {
      id: 'T-95401',
      title: '正在执行的派工任务：校验队列调度',
      projectId,
      kind: 'dev',
      state: 'developing',
      botId: 'cad-dev',
      priority: 'high',
      execution: { attempt: 1, total: 2, percent: 50, trace: '正在运行派工校验' },
      criteria: [{ id: 'C1', text: '排队任务可正常派出' }],
      deps: [],
      reworkCount: 0,
      branch: 'cadora/T-95401',
      updatedAt: now,
      flags: [],
    },
    {
      id: 'T-95402',
      title: '可派工排队任务：待处理上限不阻塞派工',
      projectId,
      kind: 'dev',
      state: 'ready',
      botId: 'cad-dev',
      priority: 'high',
      queuePos: 1,
      queueRank: 1,
      queueReason: '高优先级 · 可立即派工',
      criteria: [{ id: 'C1', text: '待处理事项达到十几条时仍可派工' }],
      deps: [],
      reworkCount: 0,
      updatedAt: now,
      flags: [],
    },
  )

  data.runs.push(
    {
      id: 'R-95401-dev',
      taskId: 'T-95401',
      kind: 'dev',
      botId: 'cad-dev',
      spaceId: 'demo-node-amber',
      engine: 'Codex',
      state: 'running',
      startedAt: now - 60_000,
      minutes: 1,
      summary: '正在执行派工校验。',
    },
    {
      id: 'R-95402-dev',
      taskId: 'T-95402',
      kind: 'dev',
      botId: 'cad-dev',
      spaceId: '',
      engine: 'Codex',
      state: 'queued',
      startedAt: now,
      minutes: 0,
      summary: '排队中，等待槽位立即派工。',
    },
  )
}
