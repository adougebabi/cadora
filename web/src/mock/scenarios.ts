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
    case 'plan-detail-rounds': {
      data.tasks.push({
        id: 'T-89701',
        projectId,
        kind: 'plan',
        title: '多轮方案详情演示任务',
        state: 'awaiting_approval',
        botId: 'cad-plan',
        priority: 'medium',
        size: 'large',
        designReason: '涉及数据结构与接口变更，需先确认方案',
        criteria: [{ id: 'C1', text: '方案详情页按轮次展示每一轮的内容' }],
        deps: [],
        reworkCount: 0,
        updatedAt: now,
        flags: [],
        plan: {
          version: 2,
          runId: 'R-89701-2',
          model: 'opus',
          effort: 'high',
          costUSD: 1.42,
          created: now,
          plan: {
            summary: '第二轮重写后的方案摘要：已采纳第一轮答复并补充迁移细节。',
            goal: '验证多轮方案详情按轮次完整展示',
            non_goals: ['不做跨项目同步', '不修改旧版历史表结构'],
            approach: '第二轮重写后的正文：新增 plan_clips 表，并补充幂等写入说明。\n接口统一走 /api/v1/plan-clips，沿用现有会话鉴权与错误格式。',
            alternatives: [{ title: '复用现有主表并追加 JSON 字段', why_not: '高频写入会放大主表锁竞争，也不便于单独建唯一索引。' }],
            api: [
              { method: 'POST', path: '/api/v1/plan-clips', change: 'add', detail: '写入一条摘录记录，重复写入返回已有记录' },
              { method: 'GET', path: '/api/v1/plan-clips', change: 'add', detail: '按创建时间倒序分页返回摘录列表' },
            ],
            data: [{ entity: 'plan_clips', change: '新表', migration: 'plan_clips_v1.sql 建表与唯一索引', rollback: 'DROP TABLE plan_clips' }],
            areas: ['internal/store/', 'internal/api/'],
            risks: [{ risk: '历史数据回填需幂等执行', level: 'medium' }],
            tasks: [
              { title: '新增 plan_clips 表迁移', brief: '建表与索引', size: 'small', criteria: ['迁移可重复执行'] },
              { title: '实现写入与查询接口', brief: '支持幂等写入', size: 'medium', deps: ['新增 plan_clips 表迁移'], criteria: ['接口返回 200'] },
              { title: '补充接口回归用例', brief: '覆盖重复写入与分页', size: 'small', deps: ['实现写入与查询接口'], criteria: ['回归测试通过'] },
            ],
            questions: [
              {
                question: '第二轮的疑问：归档保留期设为多少天？',
                options: [{ label: '30 天', recommended: true }, { label: '90 天' }],
              },
            ],
            answer_outcomes: [
              { answer_id: 9701, adopted: true, applied: '对上一版的补充：已采纳单独建表，落在数据变更与迁移任务。' },
            ],
            resolved_questions: [
              {
                refs: ['v1:q1'],
                question: '第一轮的疑问：记录存放在哪张表？',
                answer_ids: [9701],
                answer: '单独建表 plan_clips',
                adopted: true,
                applied: '对上一版的补充：已采纳单独建表，落在数据变更与迁移任务。',
              },
            ],
          },
          answers: [
            { id: 9701, version: 1, question: 1, questionText: '第一轮的疑问：记录存放在哪张表？', text: '单独建表 plan_clips' },
          ],
          history: [
            {
              version: 1,
              runId: 'R-89701-1',
              model: 'opus',
              effort: 'high',
              costUSD: 0.98,
              created: now - 3600,
              plan: {
                summary: '第一轮方案摘要：记录存放位置待拍板。',
                goal: '验证多轮方案详情按轮次完整展示',
                approach: '第一轮方案正文：暂定两种存储方案，待拍板后落库。',
                tasks: [
                  { title: '实现基础写入接口', brief: '先定义接口结构', size: 'medium', criteria: ['接口可用'] },
                ],
                questions: [
                  {
                    question: '第一轮的疑问：记录存放在哪张表？',
                    options: [{ label: '单独建表 plan_clips', recommended: true }, { label: '复用现有主表' }],
                  },
                ],
              },
            },
          ],
        },
      })
      break
    }
  }
  return scenario
}
