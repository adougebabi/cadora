import { blockedTasks } from '@/lib/engine-impact'
// Local data source for demo pages, including mutations and change notifications.
import * as seed from './data'
import type { Rejection, RejectCategory, RejectNote } from '@/lib/types'
import { demoCredentials, demoStorageKey, inboxHistoryStorageKey, isDemoEntry } from './config'
import type { GlobalTiers } from '@/lib/model-tiers'
import { addQuotedReplies } from './quoted-replies'
import { detailTasks } from './task-detail'
import { emptyInbox, inboxMode, investigationProposalInbox, investigationProposalMessage } from './inbox'
import { withIncompleteInvestigation } from './investigation-fixture'
import { withHistoricalPlan } from './plan-fixture'
import { withDraftOutcomes } from './draft-outcome-fixture'
import { withPmStreamFixture } from './pm-stream-fixture'
import { withT697Slots } from './t697-slots-fixture'
import { withUnknownSlots } from './t824-slot-unknown-fixture'
import { withoutSlotShares, withSlotShareLoad } from './slot-share-fixture'
import { projectSlotShares, taskSlotLimit, withProjectShares } from './slot-shares'
import * as coverage from './coverage-states'
import { injectScenario } from './scenarios'
import {
  automationsLongText, automationsNumericLimits, coverageDelays, coverageEmpty, coverageErrors, switchControlsUnknown,
  taskEvidenceError, taskEvidenceUnknown,
} from './coverage-requests'
import { withSpaceProjectRuns } from './space-project-runs-fixture'
import * as mockQuota from './quota'
import { mockAutomations } from './automations'
import { toPlainText } from '@/lib/markdown'
import { cleanLabel, distinctLabels, labelKey, MAX_LABEL_LENGTH, MAX_TASK_LABELS } from '@/lib/labels'
import { actionLines, assignmentLine } from '@/store/action-echo'
import { ApiError } from '@/lib/http'
import { applyMoveToTasks, isOpenTask, isRunningTask, laneOf, normalizePriority, normalizeSize, sortByQueue } from '@/lib/queue'
import type { ApiInstance, ApiInstanceInput, ApiInstanceTest, EffortChoices, PrototypeInfo } from '@/lib/types'
import { unavailable } from '@/lib/types'
import type { Bot, BotPatch, ChatImage, CheckKey, Conversation, CustomEngine, DocsCheck, EngineChoice, InboxItem, Memory, MentionCandidate, Message, NewProject, Overview, ProgressMessage, Project, ProjectCheck, ProjectSettings, ProviderSettings, QueueEntry, QuotaWindowKey, Role, SlotOverride, SlotOverrideInput, SlotPolicy, Space, Task, TaskUsage, TextMessage } from '@/lib/types'
import { injectSkeletonFailure, skeletonScenario } from './skeleton'
import { injectSpaceCheck, requestSpaceCheck, spaceCheckScenario } from './space-check.ts'
import { cadoraIssuesMock } from './cadora-issues'

// Project memory in the demo (design §7.7).
const mockMemories: Partial<Record<string, Memory[]>> = {
  cadora: [
    { id: 'K-2', kind: 'fact', text: '演示预览地址为 preview.cadora.example，使用虚构工作区。', tags: ['部署'], state: 'active', source: 'pm', created: Date.now() - 86_400_000 },
    { id: 'K-3', kind: 'fact', text: '批次恢复日志按工作区编号分组，可从任务时间线展开。', tags: ['调查'], state: 'suggested', source: 'investigate', created: Date.now() - 3_600_000 },
  ],
  'mist-tide': [
    { id: 'K-1', kind: 'constraint', text: '展签草稿在同一页确认。', tags: [], state: 'active', source: 'pm', created: Date.now() - 5 * 86_400_000 },
  ],
}

const emptyRepository: Project = {
  ...seed.projects[0],
  id: 'empty-repository',
  name: '溪桥资料库',
  repo: 'repo.cadora.example/demo/creek-archive',
  targetBranch: '',
  settings: { ...seed.projects[0].settings, devSpaces: [], verifySpaces: [] },
}

const demoBranches = ['main', 'master', 'develop', 'release/2.0', 'release/2.1-rc']
const repositoryBranches = new Map(seed.projects.map(project => [
  project.id, [...new Set([project.targetBranch, ...demoBranches].filter(Boolean))],
]))
repositoryBranches.set(emptyRepository.id, [])

const db = {
  projects: structuredClone([...seed.projects, emptyRepository]),
  bots: structuredClone(seed.bots),
  tasks: structuredClone(seed.tasks),
  detailTasks: structuredClone(detailTasks),
  runs: structuredClone(seed.runs),
  spaces: structuredClone(seed.spaces),
  inbox: structuredClone(inboxMode() === 'empty' ? emptyInbox : seed.inbox),
  messages: addQuotedReplies(structuredClone(seed.messages)),
  knowledge: structuredClone(seed.knowledge),
  slotPolicy: { projectFair: true, overrides: [] } as SlotPolicy,
}

if (inboxMode() === 'investigation-proposal') {
  db.inbox = investigationProposalInbox()
  db.messages.push(investigationProposalMessage())
}

// The inbox already saves the demo decision outcome. Restore it when reseeding the preview.
function restoreDispatchDecision() {
  const item = db.inbox.find(entry => entry.id === 'decision:D-745')
  const card = item?.decision
  if (!card) return
  try {
    const history: { item?: { id?: string }; optionId?: string }[] = JSON.parse(localStorage.getItem(inboxHistoryStorageKey()) ?? '[]')
    const choice = history.find(entry => entry?.item?.id === item.id)?.optionId
    const option = card.options.find(entry => entry.id === choice)
    if (!option) return
    const message = db.messages.find(entry => entry.id === card.id)
    if (message?.kind === 'decision') {
      message.chosen = option.id
      message.chosenLabel = option.label
    }
    db.inbox = db.inbox.filter(entry => entry.id !== item.id)
  } catch {
    // A fresh preview is still usable when browser storage is unavailable.
  }
}

if (isDemoEntry || import.meta.env?.VITE_DATA === 'mock') restoreDispatchDecision()

const scenario = isDemoEntry || import.meta.env?.VITE_DATA === 'mock' ? injectScenario(db, seed.demoNow) : null

// Motion fixtures come from ?key=value, or from sessionStorage for hash routes that carry their own query.
function motionFixture(key: string) {
  const fromUrl = new URLSearchParams(globalThis.location?.search).get(key)
  if (fromUrl) return fromUrl
  try {
    return globalThis.sessionStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function mockInboxSnapshot() {
  if (scenario === 'inbox-list' || scenario === 'inboxListError' || motionFixture('motion-list') === 'slow') return undefined
  return structuredClone(db.inbox)
}

const checkKeys: CheckKey[] = ['read', 'target', 'push', 'gh', 'go', 'node', 'pm', 'browser', 'host']
const cadoraCheckFailures: Partial<Record<CheckKey, string>> = {
  go: '这台机器上找不到 go 命令。',
  host: '临时目录 /tmp 不能执行程序（fork/exec permission denied）：在配方或环境里设置 GOTMPDIR=/home/demo/.cache/cadora-gotmp',
}
const checkedAt = new Map<string, number>()
const firstCheckAt = Date.now() - 6 * 60 * 60 * 1000

const previewInvestigations = new Map([
  ['pm:cadora', {
    messageId: 'cad-progress',
    reply: '我找到网格跳动的原因了，侧栏收起后仍占了一列，接下来会按可用宽度重算。',
  }],
  ['group:cadora', {
    messageId: 'cad-g-progress',
    reply: '我在 375px 预览里复现了网格跳动，侧栏收起时旧宽度还留在布局里。',
  }],
])

function investigationProgress(messageId: string) {
  return db.messages.find((m): m is ProgressMessage => m.id === messageId && m.kind === 'progress')
}

const startedInvestigations = new Set<string>()

function startPreviewInvestigation(conversationId: string) {
  const scenario = previewInvestigations.get(conversationId)
  if (!scenario || startedInvestigations.has(conversationId)) return
  const progress = investigationProgress(scenario.messageId)
  if (!progress || progress.done) return
  startedInvestigations.add(conversationId)
  setTimeout(() => {
    if (progress.done) return
    progress.done = true
    push({
      id: `${progress.id}-reply`,
      conversationId,
      author: progress.author,
      at: Date.now(),
      kind: 'text',
      text: scenario.reply,
    })
  }, 8000)
}

const session = { user: isDemoEntry ? demoCredentials.user : '纸鲸演示员', csrf: '' }
if (scenario === 'composerLongText') {
  try {
    sessionStorage.setItem(demoStorageKey('cadora:reload-drafts'), JSON.stringify({
      user: session.user, drafts: { 'group:cadora': coverage.composerLongText }, images: {},
    }))
  } catch { /* storage is optional in the preview */ }
}
const demoSessionKey = 'cadora.demo.session'
let demoSignedIn = false

function hasDemoSession() {
  if (demoSignedIn) return true
  try {
    return sessionStorage.getItem(demoSessionKey) === session.user
  } catch {
    return false
  }
}

function startVerification(conversationId: string) {
  const message = db.messages.find(m => m.conversationId === conversationId && m.id === 'cad-check')
  if (message?.kind !== 'result' || message.acceptanceResult?.state !== 'running' || message.acceptanceResult.startedAt) return
  const result = message.acceptanceResult
  result.startedAt = Date.now() - 18_000
  for (const step of [3, 4]) {
    setTimeout(() => {
      result.current = step
      notify()
    }, (step - 2) * 8000)
  }
  setTimeout(() => {
    message.phase = 'result'
    message.outcome = 'pass'
    const task = taskById(message.taskId)
    if (task) task.state = 'done'
    message.headline = `${message.taskId} 的批次切换检查已通过。`
    message.acceptanceResult = {
      runId: result.runId, state: 'passed', summary: '4 项检查全部通过', elapsedSec: 42,
      autoMerge: true, mergeSha: '11c50797b0ea0d3560cb0cdeb8a4d79ab0b92aff', targetBranch: 'dev',
      items: (task?.criteria ?? []).map(
        ({ id, text }, i) => ({ no: i + 1, id, description: text, passed: true, status: 'pass', reason: '' })),
    }
    notify()
  }, 24000)
}

function taskById(id: string) {
  return db.tasks.find(t => t.id === id) ?? db.detailTasks.find(t => t.id === id)
}

// The real store keeps queue order in the database; the mock keeps it in localStorage so a reload shows the saved order.
const QUEUE_KEY = scenario === 'board' ? 'cadora-mock-queue:board-scenario' : 'cadora-mock-queue'
function loadQueue() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '{}') as Record<string, number>
    db.tasks = db.tasks.map((t) => (typeof saved[t.id] === 'number' && isOpenTask(t) ? { ...t, queuePos: saved[t.id] } : t))
  } catch {
    /* storage unavailable or corrupt: keep the seed order */
  }
}
function saveQueue() {
  try {
    const saved: Record<string, number> = {}
    for (const t of db.tasks) if (isOpenTask(t) && t.queuePos) saved[t.id] = t.queuePos
    localStorage.setItem(QUEUE_KEY, JSON.stringify(saved))
  } catch {
    /* storage unavailable: order lasts until reload */
  }
}
loadQueue()

const LABELS_KEY = 'cadora-mock-labels'
const presets = ['bug', '优化', '新功能', '体验', '技术债']

function loadLabels(): Record<string, string[]> {
  try {
    return JSON.parse(localStorage.getItem(LABELS_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

const savedLabels = loadLabels()
for (const task of [...db.tasks, ...db.detailTasks]) {
  const labels = savedLabels[task.id]
  if (Array.isArray(labels) && labels.every((label) => typeof label === 'string')) task.labels = labels
}

let seq = 92000
const nextId = (p: string) => `${p}${++seq}`
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function checkCoverageError(name: keyof typeof coverageErrors, status = 503, code = 'UNAVAILABLE') {
  if (scenario === name) throw new ApiError(status, code, coverageErrors[name])
}

const modelTiersKey = demoStorageKey('settings:model-tiers-by-engine')
const legacyTiersKey = demoStorageKey('settings:model-tiers')
function readMockTiers(): GlobalTiers {
  try {
    const saved = JSON.parse(localStorage.getItem(modelTiersKey) ?? 'null') as GlobalTiers | null
    if (saved && typeof saved === 'object') return saved
    // The first prototype kept one engine per size.
    const legacy = JSON.parse(localStorage.getItem(legacyTiersKey) ?? 'null') as Record<string, { engine?: string; model?: string; effort?: string }> | null
    const out: GlobalTiers = {}
    for (const [size, tier] of Object.entries(legacy ?? {})) {
      if (!tier?.engine || !tier.model || (size !== 'small' && size !== 'medium' && size !== 'large')) continue
      out[tier.engine] = { ...out[tier.engine], [size]: { model: tier.model, effort: tier.effort ?? '' } }
    }
    return out
  } catch {
    return {}
  }
}
const mockSpend = (projectId: string) => ({
  day: '', cost: projectId === 'mist-tide' ? 2.64 : projectId === 'cadora' ? 1.37 : 0.19, runs: projectId === 'mist-tide' ? 11 : 6, minutes: projectId === 'mist-tide' ? 70 : 58, pmTokens: 42000, pmInput: 38000, pmCached: 30400,
  budget: db.projects.find((p) => p.id === projectId)?.settings.dailyBudget ?? 0,
})

// The second argument is the empty value of each call, kept so loading / empty states stay easy to try by hand.
async function respond<T>(value: T, _empty?: T): Promise<T> {
  await wait(250)
  return structuredClone(value)
}

let customEngines: CustomEngine[] = []
let coverageEngineReads = 0
let coverageOverviewReads = 0
const labels: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode' }
const instance = (id: number, v: Omit<ApiInstance, 'id' | 'key' | 'ready' | 'hasKey' | 'keyMasked' | 'vision' | 'effort' | 'priceIn' | 'priceOut'> & Partial<Pick<ApiInstance, 'vision' | 'effort' | 'priceIn' | 'priceOut'>>): ApiInstance =>
  ({ vision: false, effort: 'off', priceIn: 0, priceOut: 0, ...v, id, key: 'api:' + id, hasKey: true, keyMasked: '••••' + (4200 + id), ready: true, updated: Date.now() })
const instances: ApiInstance[] = [
  instance(1, { name: '萤石推理', baseUrl: 'https://inference.glowstone.example/v1', model: 'gpt-5', protocol: 'openai', concurrency: 4, enabled: true, vision: true }),
  instance(2, { name: '云砾编程', baseUrl: 'https://inference.cloud-grit.example/v1', model: 'deepseek-chat', protocol: 'openai', concurrency: 2, enabled: true, priceIn: 0.27, priceOut: 1.1 }),
  instance(3, { name: '雪桥备用', baseUrl: 'https://inference.snow-bridge.example', model: 'claude-sonnet-4-5', protocol: 'anthropic', concurrency: 1, enabled: false }),
  instance(4, { name: '潮纹开发', baseUrl: 'https://inference.tide-mark.example/v4', model: 'glm-4.6', protocol: 'openai', concurrency: 2, enabled: true }),
]

if (scenario === 'apiEnginesLongText') instances[0].name = coverage.apiEnginesLongText
if (scenario === 'apiEngineFormLongText') instances[0].baseUrl = coverage.apiEngineFormLongText

function choice(instance: ApiInstance): EngineChoice {
  const spaces = db.spaces.flatMap(s => s.engines.filter(e => e.instanceId === instance.key).map(e => ({ id: s.id, name: s.name, state: e.state })))
  return { key: instance.key, label: 'API 引擎 · ' + instance.name, builtin: true, instance, spaces }
}

// Try the list states by hand: append ?instances=empty, error or loading to the settings route.
const instanceMode = typeof location === 'undefined' ? null : new URLSearchParams(location.hash.split('?')[1] ?? location.search).get('instances')
if (instanceMode === 'empty') instances.length = 0
let failList = instanceMode === 'error'

/** What a tier can pick per built-in engine (same as engine.Info on the server). */
const engineTiers: Record<string, { efforts?: string[]; models?: string[] }> = {
  claude: { efforts: ['low', 'medium', 'high', 'xhigh', 'max'], models: ['haiku', 'sonnet', 'opus'] },
  codex: { efforts: ['minimal', 'low', 'medium', 'high'] },
}

function engineFields(key: string) {
  const instance = instances.find(i => i.key === key)
  if (!instance && key.startsWith('api:')) throw new Error('实例已删除，请重新选择')
  if (instance && unavailable(choice(instance))) throw new Error(instance.name + (instance.enabled ? '额度受限' : '已停用'))
  return { engineKey: key, engine: instance?.name ?? labels[key] ?? key, model: instance?.model }
}

function mockEngineBinding(key: string, spaceId: string | undefined, botId?: string) {
  const space = db.spaces.find(s => s.id === spaceId)
  if (!space) return null
  const instance = instances.find(i => i.key === key)
  const engineName = instance?.name ?? labels[key] ?? key
  return {
    spaceId: space.id,
    spaceName: space.name,
    engineKey: key,
    engineName,
    available: space.state === 'online' && (!instance || instance.enabled && instance.ready) &&
      space.engines.some(e => (instance ? e.instanceId === key : e.name === engineName) && (e.state === 'ok' || (e.state === 'limited' && !!e.limitBot && e.limitBot !== botId))),
  }
}

function withMockBinding(bot: Bot): Bot {
  if (!bot.engineKey) return bot
  const spaceId = bot.engineBinding === undefined
    ? bot.spaceId ?? db.spaces.find(space => space.projects.includes(bot.projectId))?.id
    : bot.engineBinding?.spaceId
  return { ...bot, engineBinding: mockEngineBinding(bot.engineKey, spaceId, bot.id) }
}

let mentionFailures = 0

/** Availability reason for @mention candidates and AckMention (matches store.mentionTarget). */
function mentionUnavailableReason(b: Bot): string {
  if (!b.enabled) return 'Bot 已停用'
  if (b.role === 'pm') return ''
  const spaceId = b.spaceId ?? db.spaces.find(s => s.projects.includes(b.projectId))?.id
  const space = db.spaces.find(s => s.id === spaceId)
  if (!space) return '未绑定空间'
  if (space.state === 'disabled') return `空间「${space.name}」已停用`
  if (space.state !== 'online') return `空间「${space.name}」离线`
  if (b.role === 'verify' && !b.engineKey) return ''
  if (!b.engineKey) return '未绑定引擎'
  const inst = instances.find(i => i.key === b.engineKey)
  if (b.engineKey.startsWith('api:') && (!inst || !inst.enabled || !inst.ready)) {
    return inst ? (inst.enabled ? 'API 引擎未配置' : 'API 引擎已停用') : 'API 引擎实例不存在'
  }
  const engineName = inst?.name ?? labels[b.engineKey] ?? b.engineKey
  const eng = space.engines.find(e => inst ? e.instanceId === b.engineKey : e.name === engineName)
  if (!eng || eng.state === 'missing') return `空间「${space.name}」未安装或未配置 ${engineName}`
  if (eng.state === 'limited' && (!eng.limitBot || eng.limitBot === b.id)) return eng.limitReason || `${engineName} 额度暂停`
  return ''
}

function findQuotedPlan(conversationId: string, replyToMessageId?: string) {
  if (!replyToMessageId) return undefined
  const quoted = db.messages.find(m => m.id === replyToMessageId && m.conversationId === conversationId)
  if (quoted?.kind !== 'result' || !quoted.taskId) return undefined
  const match = quoted.headline?.match(/方案\s*v(\d+)/)
  const planVersion = quoted.planVersion ?? (match ? Number(match[1]) : undefined)
  if (!planVersion) return undefined
  return { taskId: quoted.taskId, planVersion, taskState: taskById(quoted.taskId)?.state }
}

function buildMentionAckText(b: Bot, planInfo?: { taskId: string; planVersion: number; taskState?: Task['state'] }): string {
  if (planInfo) {
    const tail = planInfo.taskState === 'ready' || planInfo.taskState === 'designing'
      ? '请等新版发出后，在方案详情看是否还需要交给我处理'
      : '我不会因此马上改方案，等你在方案详情点「按答复完善方案」时一起处理。'
    return `收到，已记为 ${planInfo.taskId} 方案 v${planInfo.planVersion} 的回复 👀 ${tail}`
  }
  if (b.status !== 'idle' && b.currentTaskId) {
    return `收到，我看到了 👀 我手上正在做 ${b.currentTaskId}，这条不会打断它，也不会让我去改东西；要我调整的话，请到任务页点「插话」，或者跟 PM 说。`
  }
  return '收到，我看到了 👀 这条只是确认已读，我不会因此开始干活；要安排事情请跟 PM 说。'
}

/** A few rows of the server's thinking table (pricing.go), for the demo. */
function mockEfforts(model: string): EffortChoices {
  const m = model.trim().toLowerCase()
  const five = ['low', 'medium', 'high', 'xhigh', 'max']
  if (/claude-(opus|sonnet)-5|claude-fable/.test(m)) return { efforts: five, off: false, known: true }
  if (/claude-haiku-5/.test(m)) return { efforts: five, off: true, known: true }
  if (/claude-(sonnet|haiku)-4-5/.test(m)) return { efforts: [], off: true, known: true }
  if (/^gpt-5(-mini)?$/.test(m)) return { efforts: ['minimal', 'low', 'medium', 'high'], off: false, known: true }
  if (/deepseek/.test(m)) return { efforts: ['low', 'high', 'max'], off: true, known: true }
  return { efforts: ['minimal', ...five], off: true, known: false }
}

/** Validate and merge v into item, as the server does (store/api_instances.go). */
function applyInstance(item: ApiInstance, v: Partial<ApiInstanceInput>) {
  const name = (v.name ?? item.name).trim()
  if (!name) throw new ApiError(400, 'INVALID', '请填写实例名称')
  if ([...name].length > 40) throw new ApiError(400, 'INVALID', '实例名称最多 40 个字')
  const baseUrl = (v.baseUrl ?? item.baseUrl).trim().replace(/\/+$/, '')
  if (baseUrl && !/^https?:\/\//.test(baseUrl)) throw new ApiError(400, 'BAD_URL', 'Base URL 要以 http:// 或 https:// 开头')
  const concurrency = v.concurrency ?? item.concurrency
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) throw new ApiError(400, 'INVALID', '并发数要在 1 到 64 之间')
  if (instances.some(i => i.id !== item.id && i.name.trim().toLowerCase() === name.toLowerCase())) throw new ApiError(409, 'NAME_TAKEN', `已有名为「${name}」的 API 引擎实例，请换一个名称`)
  const key = v.key?.trim()
  const hasKey = item.hasKey || !!key
  const model = (v.model ?? item.model).trim()
  const priceIn = v.priceIn ?? item.priceIn
  const priceOut = v.priceOut ?? item.priceOut
  if (!(priceIn >= 0) || !(priceOut >= 0)) throw new ApiError(400, 'INVALID', '单价不能小于 0')
  Object.assign(item, { name, baseUrl, model, concurrency, protocol: v.protocol ?? item.protocol, enabled: v.enabled ?? item.enabled,
    vision: v.vision ?? item.vision, effort: v.effort ?? item.effort, priceIn, priceOut,
    hasKey, keyMasked: key ? '••••' + key.slice(-4) : item.keyMasked, ready: hasKey && !!model && !!baseUrl, updated: Date.now() })
  for (const t of db.tasks) if (t.instanceId === item.key) t.instanceName = name
  for (const b of db.bots) if (b.engineKey === item.key) Object.assign(b, { engine: name, model })
  return structuredClone(item)
}

function instanceById(id: number) {
  const item = instances.find(i => i.id === id)
  if (!item) throw new ApiError(404, 'NOT_FOUND', `找不到这个 API 引擎实例（${id}），可能已被删除`)
  return item
}

function resumeTasks(id: string, engine: string, manual: boolean) {
  db.inbox = db.inbox.filter(i => i.id !== `quota:${id}:${engine}`)
  const requeued = new Set<string>()
  for (const r of db.runs.filter(r => r.spaceId === id && r.engine === engine && r.state === 'suspended')) {
    requeued.add(r.taskId)
    r.state = 'failed'
    const bot = db.bots.find(b => b.id === r.botId)
    if (bot?.status === 'stuck') Object.assign(bot, { status: 'idle', activity: '' })
    Object.assign(db.tasks.find(t => t.id === r.taskId)!, { state: 'ready', queueWait: undefined, parkedReason: '', quotaTarget: undefined })
    db.runs.unshift({ ...r, id: r.id + '-retry', state: 'queued', summary: '排队中', startedAt: 0, endedAt: undefined, minutes: 0 })
  }
  for (const message of db.messages) {
    if (message.kind !== 'text') continue
    const quota = message.quota
    if (!quota || quota.released || quota.target.spaceId !== id || quota.target.name !== engine) continue
    message.text = '额度限制已解除，已恢复派工。'
    quota.released = { manual, at: Date.now(), requeued: quota.taskIds.filter(taskId => requeued.has(taskId)) }
  }
}

if (typeof window !== 'undefined') window.setTimeout(() => {
  const codex = db.spaces.find(s => s.id === 'demo-node-amber')?.engines.find(e => e.name === 'Codex')
  if (scenario === 'groupQuotaError' || scenario === 'quotaDisabled' || !codex?.localPause || codex.state !== 'limited') return
  codex.state = 'ok'
  codex.localPause = false
  mockQuota.markReset('demo-node-amber', codex.name)
  resumeTasks('demo-node-amber', codex.name, false)
  notify()
}, Math.max(0, seed.codexPause.until - Date.now()))

function spacesWithImpact() {
  return db.spaces.map(space => ({
    ...space,
    engines: space.engines.map(engine => ({
      ...engine, affectedCount: blockedTasks(db.tasks, space.id, engine),
    })),
  }))
}

if (typeof window !== 'undefined') window.setTimeout(() => {
  const rate = db.spaces.find(s => s.id === 'demo-node-amber')?.engines.find(e => e.name === 'API 引擎')
  if (rate) rate.state = 'ok'
  notify()
}, Math.max(0, seed.apiResetAt - Date.now()))

const pmReviews = new Map<string, NonNullable<PrototypeInfo['pmReview']>>([
  ['P-9', { verdict: 'back', at: Date.now() - 15 * 60_000, summary: '建议打回：手机上摘录按钮被状态标签挤到第二行，暗色还没有截图', notes: [
    { category: 'visual', text: '375px 下「摘录」按钮被状态标签挤到第二行，按钮要和标题同一行' },
    { category: 'process', text: '补暗色主题下的截图，列表、卡片、选中态都要有' },
    { category: 'requirement', text: '浏览页缺「按展区筛选」，需求里写了要能按展区看' },
  ] }],
])
const rejectCategoryName: Record<RejectCategory, string> = { visual: '视觉', requirement: '需求理解', regression: '回归', process: '流程', other: '其他' }
const rejections = new Map<string, Rejection[]>([
  ['T-91021', [{ round: 1, by: 'me', at: Date.now() - 2 * 3600_000, notes: [
    { no: 1, category: 'visual', text: '插图在 375px 下压住了登记按钮', criterion: 'C3', images: [], anchor: { kind: 'criterion', ref: 'C3' } },
    { no: 2, category: 'requirement', text: '占位图形太灰，要和展签底色区分开', criterion: 'R1.2', images: [] },
  ] }]],
])
/** One card answer per question of the waiting version, as the server keeps them. */
function saveMockPlanAnswers(version: import('@/lib/types').PlanVersion, plan: import('@/lib/types').PlanRewriteFeedback) {
  let answers = version.answers ?? []
  for (const { question, text } of plan.answers) {
    const questionText = version.plan.questions?.[question - 1]?.question
    if (!questionText) throw new ApiError(400, 'INVALID', '回答必须对应本版方案中的不同问题')
    const saved = answers.find(a => a.version === version.version && a.question === question && !a.messageId)
    if (!text.trim()) answers = answers.filter(a => a !== saved)
    else if (saved) saved.text = text
    else answers = [...answers, { id: Math.max(0, ...answers.map(a => a.id)) + 1, version: version.version, question, questionText, text }]
  }
  version.answers = answers
}

function mockPlanApproval(version: import('@/lib/types').PlanVersion) {
  const handled = new Set(version.plan.answer_outcomes?.filter(outcome => outcome.adopted != null).map(outcome => outcome.answer_id))
  const answers = version.answers?.filter(answer => answer.text.trim()) ?? []
  const answered = new Set(answers.filter(answer => answer.version === version.version && answer.question > 0).map(answer => answer.question))
  const openQuestions = (version.plan.questions?.length ?? 0) - answered.size
  const pendingAnswers = answers.filter(answer => !handled.has(answer.id)).length
  const message = openQuestions > 0 && pendingAnswers > 0
    ? `还有 ${openQuestions} 个问题待拍板，${pendingAnswers} 条答复待处理。请继续答复，或先按已有答复完善方案。`
    : openQuestions > 0 ? `还有 ${openQuestions} 个问题待拍板。请先回答待拍板问题。`
      : pendingAnswers > 0 ? `有 ${pendingAnswers} 条答复待方案 bot 处理。请先按答复完善方案。` : undefined
  return { openQuestions, pendingAnswers, message }
}

const revisions = new Map<string, { feedback: string; feedbackImages: ChatImage[]; state: 'rejected' }>()
const images = new Map<string, { url: string; image: ChatImage }>()
// The helper model: an API engine instance key, or '' for each project's PM model.
let assistEngine = ''
const providerView = (): ProviderSettings => {
  const item = instances.find(i => i.key === assistEngine)
  return { assist: { engine: item ? assistEngine : '', active: item?.name ?? '' } }
}
/** The API engine instance behind a project's PM, from a pm: or group: conversation id. */
const pmInstance = (conversationId: string) => {
  const pid = conversationId.slice(conversationId.indexOf(':') + 1)
  const key = db.bots.find(b => b.projectId === pid && b.role === 'pm' && !b.deleted)?.engineKey
  return instances.find(i => i.key === key)
}

const pmUnread = new Map([['pm:mist-tide', 2]])

function appendMessage(m: Message) {
  db.messages.push(m)
  if (m.conversationId.startsWith('pm:') && m.author !== 'user') {
    pmUnread.set(m.conversationId, (pmUnread.get(m.conversationId) ?? 0) + 1)
  }
}

function push(m: Message) {
  appendMessage(m)
  notify()
}

const botReply = [
  '我会先用演示工作区复现，再把影响范围写到任务里。',
  '',
  '1. 用两组虚构批次对比切换前后的列表',
  '2. 核对窄屏预览的展开与折叠状态',
  '',
  '```bash',
  'node demo-ui/tests/batch-reset.mjs --case=workspace-swap',
  '```',
  '',
  '跑完后我会把回归结果放进验收记录。',
].join('\n')

/** Writes a bot reply a few characters at a time, the way a model streams tokens. */
async function streamReply(m: TextMessage, full: string) {
  const live: TextMessage = { ...m, text: '', streaming: true }
  appendMessage(live)
  for (let i = 0; i < full.length; ) {
    i = Math.min(full.length, i + 3 + Math.floor(Math.random() * 6))
    live.text = full.slice(0, i)
    notify()
    await wait(45)
  }
  live.streaming = false
  notify()
}

function bot(id: string) {
  return db.bots.find((b) => b.id === id)
}

function activeBotTasks(id: string) {
  return [...new Set([
    ...db.tasks.filter(task => task.botId === id && task.state !== 'done' && task.state !== 'canceled').map(task => task.id),
    ...db.runs.filter(run => run.botId === id && (run.state === 'queued' || run.state === 'running')).map(run => run.taskId),
  ])].sort()
}

function setBot(id: string, patch: Partial<Bot>) {
  const b = bot(id)
  if (b) Object.assign(b, patch)
}

function slotSnapshot() {
  if (scenario === 'navigationUnknown' || scenario === 'boardFiltersUnknown' || scenario === 'tabsChipsUnknown') {
    return coverage[scenario]
  }
  const spaces = spacesWithImpact()
  const queuedRuns = new Set(db.runs.filter(r => r.state === 'queued').map(r => r.taskId))
  const queuesBySpace = new Map<string, Record<string, number>>()
  for (const bot of db.bots) {
    // The control plane knows the queue even when a bot's space is offline or it has no pinned space.
    const spaceId = bot.spaceId ?? spaces.find(space => space.projects.includes(bot.projectId))?.id
    if (!spaceId) continue
    const queues = queuesBySpace.get(spaceId) ?? {}
    queues[bot.id] = db.tasks.filter(t => t.botId === bot.id && t.kind !== 'parent' && t.state === 'ready'
      && (t.queueRank || queuedRuns.has(t.id)) && !t.queueWait).length
    queuesBySpace.set(spaceId, queues)
  }
  const snapshot = spaces.map(space => {
    const queuedByBot = queuesBySpace.get(space.id)
    if (space.state !== 'online') return { ...space, queuedByBot }
    const taskRuns = db.runs.flatMap(run => {
      if (run.spaceId !== space.id || run.state !== 'running' || run.endedAt) return []
      const task = db.tasks.find(t => t.id === run.taskId)
      if (!task || task.kind === 'parent') return []
      const project = db.projects.find(project => project.id === task.projectId)
      return [{ runId: run.id, taskId: task.id, projectId: project?.id ?? '', projectName: project?.name ?? '未知',
        projectKnown: !!project, title: task.title,
        kind: run.kind, botId: run.botId, bot: db.bots.find(b => b.id === run.botId)?.name,
        startedAt: run.startedAt, lastActivity: task.updatedAt, stalled: false }]
    })
    const running = [...taskRuns, ...(space.running ?? [])]
    const workers = running.filter(run => run.kind !== 'integrate')
    const runningByProject: Record<string, number> = {}
    let runningUnknown = 0
    for (const run of workers) {
      if (run.projectId && run.projectKnown !== false) {
        runningByProject[run.projectId] = (runningByProject[run.projectId] ?? 0) + 1
      } else {
        runningUnknown++
      }
    }
    return { ...space, running, runningByProject, runningUnknown, slotsUsed: workers.length, queuedByBot }
  })
  return withUnknownSlots(withShares(withSlotShareLoad(withT697Slots(snapshot, db.bots), db.bots)))
}

/** The slot override records in effect now; expired ones are dropped, as the server leaves them out. */
function activeOverrides() {
  return db.slotPolicy.overrides.filter(item => item.until > Date.now())
}

function withShares(spaces: Space[]) {
  const shared = withoutSlotShares(withProjectShares(spaces, db.bots, activeOverrides()))
  if (scenario !== 'botsNumericLimits') return shared
  return shared.map(space => ({ ...space, bots: space.bots?.map(entry => ({ ...entry, slotLimit: bot(entry.id)?.slotLimit ?? entry.slotLimit })) }))
}

function projectTasks(projectId: string) {
  const spaces = slotSnapshot()
  return db.tasks.filter(task => task.projectId === projectId).map(task => {
    const slotLimit = taskSlotLimit(task, spaces, db.bots, activeOverrides())
    return withParentActivity(slotLimit ? { ...task, slotLimit } : task)
  })
}

function withParentActivity(task: Task): Task {
  if (task.kind !== 'parent' || !isOpenTask(task)) return task
  const children = db.tasks.filter(child => child.projectId === task.projectId && child.parentId === task.id)
  if (children.some(isRunningTask)) return { ...task, parentActivity: 'running' }
  if (children.length && children.every(child => child.state === 'triage' || child.state === 'ready')) {
    return { ...task, parentActivity: 'queued' }
  }
  return task
}

export const api = {
  async projects() {
    recordMockRequest('/projects')
    checkCoverageError('settingsProjectsError')
    return respond(scenario === 'settingsProjectsEmpty' ? [...coverageEmpty.settingsProjectsEmpty] : db.projects, [])
  },
  project: (id: string) => respond(db.projects.find((p) => p.id === id) ?? null, null),
  async automations(projectId: string) {
    checkCoverageError('automationsError')
    if (scenario === 'automationsLoading') await wait(coverageDelays.automationsLoading)
    const result = await mockAutomations.list(projectId)
    if (projectId !== 'cadora') return result
    if (scenario === 'switchControlsLongText') {
      result.items = result.items.map(item => item.id === 'daily-report' ? { ...item, name: coverage.switchControlsLongText } : item)
    }
    if (scenario === 'switchControlsUnknown') result.items.push(switchControlsUnknown)
    if (scenario === 'automationsLongText') {
      result.items = result.items.map(item => item.id === 'daily-report' ? { ...item, ...automationsLongText } : item)
    }
    if (scenario === 'automationsNumericLimits') {
      for (const { id, name, minutes } of automationsNumericLimits) {
        result.items.push({
          id, name, enabled: true, source: 'user', kind: 'pm_prompt',
          schedule: { kind: 'interval', minutes }, scheduleText: `每 ${minutes} 分钟`,
        })
      }
    }
    return result
  },
  async createAutomation(...args: Parameters<typeof mockAutomations.create>) {
    if (scenario === 'automationFormLoading') await wait(coverageDelays.automationFormLoading)
    checkCoverageError('automationFormError', 400, 'INVALID')
    return mockAutomations.create(...args)
  },
  async updateAutomation(...args: Parameters<typeof mockAutomations.patch>) {
    if (args[2].enabled != null && Object.keys(args[2]).length === 1) {
      if (scenario === 'switchControlsLoading') await wait(coverageDelays.switchControlsLoading)
      checkCoverageError('switchControlsError')
    }
    return mockAutomations.patch(...args)
  },
  async deleteAutomation(...args: Parameters<typeof mockAutomations.delete>) {
    if (scenario === 'overlaysError') throw new ApiError(400, 'INVALID', coverage.overlaysError)
    return mockAutomations.delete(...args)
  },
  async overview(id: string) {
    recordMockRequest(`/projects/${id}/overview`)
    const slowRecovery = scenario === 'appErrorLoading' && id === 'cadora'
    const firstRead = slowRecovery && coverageOverviewReads++ === 0
    if (slowRecovery && !firstRead) await wait(coverage.appErrorLoading)
    return respond<Overview>({
      segments: {
        tasks: id === 'cadora' && (scenario === 'boardFiltersError' || scenario === 'commonListsError')
          ? { data: null, error: { code: 'UNAVAILABLE' } }
          : { data: projectTasks(id) },
        spaces: { data: slotSnapshot() },
        spend: firstRead ? { data: null, error: { code: 'UNAVAILABLE' } } : { data: mockSpend(id) },
        inbox: scenario === 'inboxListError'
          ? { data: null, error: { code: 'UNAVAILABLE' } }
          : { data: db.inbox },
      },
    })
  },
  async bots(projectId: string) {
    if (projectId === 'cadora' && scenario === 'botsError') throw new ApiError(503, 'UNAVAILABLE', coverage.botsError)
    return respond(db.bots.filter(b => b.projectId === projectId).map(withMockBinding), [])
  },
  mentionCandidates(projectId: string): Promise<MentionCandidate[]> {
    if (!db.projects.some(p => p.id === projectId)) {
      throw new ApiError(404, 'NOT_FOUND', `找不到项目 ${projectId}`)
    }
    // Try the panel states by hand: append ?mentions=empty or ?mentions=error to the group route.
    // "error" fails the first load (and its automatic retries); the panel's retry button then succeeds.
    const mentionMode = typeof location === 'undefined' ? null : new URLSearchParams(location.hash.split('?')[1] ?? location.search).get('mentions')
    if (mentionMode === 'empty') return respond([], [])
    if (mentionMode === 'error' && mentionFailures++ < 4) {
      return wait(80).then(() => { throw new ApiError(500, 'INTERNAL', '候选接口暂时不可用') })
    }
    const candidates: MentionCandidate[] = db.bots
      .filter(b => b.projectId === projectId && !b.deleted && !mentionUnavailableReason(b))
      .map(b => ({
        botId: b.id,
        name: b.name,
        role: b.role,
        isPM: b.role === 'pm',
        avatar: b.avatar,
        busy: scenario === 'mentionUnknown' && b.id === coverage.mentionUnknown ? true : b.status !== 'idle',
        ...(b.currentTaskId && !(scenario === 'mentionUnknown' && b.id === coverage.mentionUnknown) ? { taskId: b.currentTaskId } : {}),
        ...(b.activity && !(scenario === 'mentionUnknown' && b.id === coverage.mentionUnknown) ? { activity: b.activity } : {}),
      }))
      .sort((a, b) => (a.isPM === b.isPM ? 0 : a.isPM ? -1 : 1))
    return respond(candidates, [])
  },
  allBots: () => respond(db.bots.map(withMockBinding), []),
  async botDetail(id: string, _signal: AbortSignal) {
    const member = bot(id)
    if (!member) throw new ApiError(404, 'NOT_FOUND', '找不到这个智能体')
    return respond({ ...withMockBinding(member), activeTaskIds: activeBotTasks(id) })
  },
  async tasks(projectId: string) {
    if (projectId === 'cadora') checkCoverageError('boardFiltersError')
    return respond(projectTasks(projectId).map(withGate), [])
  },
  taskLabelChoices: (projectId: string) => respond({
    presets,
    custom: distinctLabels(db.tasks.filter((t) => t.projectId === projectId).flatMap((t) => t.labels ?? []))
      .filter((label) => !presets.includes(label)),
  }),
  async saveTaskLabels(taskId: string, labels: string[]) {
    await wait(250)
    const task = taskById(taskId)
    if (!task) throw new ApiError(404, 'NOT_FOUND', `找不到任务 ${taskId}`)
    const normalized = distinctLabels(labels.map(cleanLabel).filter(Boolean))
      .map((label) => presets.find((preset) => labelKey(label) === labelKey(preset)) ?? label)
    if (normalized.length > MAX_TASK_LABELS || normalized.some((label) => [...label].length > MAX_LABEL_LENGTH)) {
      throw new ApiError(400, 'INVALID', '标签超出数量或长度限制')
    }
    task.labels = normalized
    try {
      localStorage.setItem(LABELS_KEY, JSON.stringify({ ...loadLabels(), [taskId]: normalized }))
    } catch {
      /* storage unavailable: edits last until reload */
    }
    notify()
    return structuredClone(task)
  },
  queue: (projectId: string) => respond(projectQueue(projectId), []),
  async moveTask(taskId: string, input: { position?: number; top?: boolean }): Promise<QueueEntry[]> {
    // ?motion-order=slow|error|conflict holds the response long enough to see the optimistic order.
    const fixture = motionFixture('motion-order')
    await wait(fixture ? 900 : 120)
    const target = db.tasks.find((t) => t.id === taskId)
    if (fixture === 'error') throw new ApiError(503, 'UNAVAILABLE', '暂时无法保存任务顺序')
    if (fixture === 'conflict' && target) {
      // Another session pinned the last queued card of the same lane before this request arrived.
      const other = db.tasks
        .filter(t => t.projectId === target.projectId && t.id !== taskId && isOpenTask(t) && !t.queueWait && t.queuePos
          && laneOf(t) === laneOf(target))
        .sort((a, b) => b.queuePos! - a.queuePos!)[0]
      if (other) {
        const updated = applyMoveToTasks(db.tasks.filter(t => t.projectId === target.projectId), other.id, { top: true })
        const byId = new Map(updated.map(t => [t.id, t]))
        db.tasks = db.tasks.map(t => byId.get(t.id) ?? t)
        saveQueue()
      }
      throw new ApiError(409, 'CONFLICT', '任务顺序已在其他页面调整')
    }
    if (!target) throw new ApiError(404, 'NOT_FOUND', `找不到任务 ${taskId}`)
    if (!isOpenTask(target)) throw new ApiError(409, 'STATE', `任务 ${taskId} 已结束，不在队列中`)
    if (!input.top && (!input.position || input.position < 1)) {
      throw new ApiError(400, 'INVALID', '队列位置必须大于或等于 1')
    }
    const projectTasks = db.tasks.filter((t) => t.projectId === target.projectId)
    const updated = applyMoveToTasks(projectTasks, taskId, input)
    const byId = new Map(updated.map((t) => [t.id, t]))
    db.tasks = db.tasks.map((t) => byId.get(t.id) ?? t)
    saveQueue()
    notify()
    return structuredClone(projectQueue(target.projectId))
  },
  async task(id: string) {
    if (id === 'T-91048') checkCoverageError('taskDetailError')
    if (id === 'T-60') {
      // Missing plan detail is an application error, not a control-plane outage.
      // The latter is retried by both the query and the global degraded tracker.
      checkCoverageError('groupPlanError', 404, 'NOT_FOUND')
      checkCoverageError('pmPlanError', 404, 'NOT_FOUND')
    }
    const t = taskById(id)
    if (t?.plan && t.state === 'awaiting_approval') t.plan.approval = mockPlanApproval(t.plan)
    return respond(t ? withGate(withParentActivity(t)) : null, null)
  },
  async runs(taskId: string) {
    if (taskId === 'T-91193' && scenario === 'taskRunLoading') await wait(coverageDelays.taskRunLoading)
    return respond(db.runs.filter((r) => r.taskId === taskId).sort((a, b) => b.startedAt - a.startedAt), [])
  },
  taskUsage: (taskId: string) => {
    const ids = new Set([taskId, ...db.tasks.filter((t) => t.parentId === taskId).map((t) => t.id)])
    const total: TaskUsage = { runs: 0, unknownRuns: 0, input: 0, output: 0, cached: 0, cacheWrite: 0, cost: 0, subtasks: ids.size - 1 }
    for (const r of db.runs) {
      if (!ids.has(r.taskId) || !r.usage) continue
      total.runs++
      if (!r.usage.known) { total.unknownRuns++; continue }
      total.input += r.usage.input
      total.output += r.usage.output
      total.cached += r.usage.cached
      total.cacheWrite += r.usage.cacheWrite
      total.cost += r.usage.cost
      if (r.usage.costSource === 'price') total.estimated = true
    }
    return respond(total, total)
  },
  spaces: () => {
    if (scenario === 'spacesEmpty') return respond([...coverageEmpty.spacesEmpty])
    const spaces = slotSnapshot()
    return respond(motionFixture('space-project-runs') === 't746' ? withShares(withSpaceProjectRuns(spaces)) : spaces, [])
  },
  async inbox() {
    checkCoverageError('inboxListError')
    if (scenario === 'inbox-list' || motionFixture('motion-list') === 'slow') await wait(750)
    return respond(db.inbox, [])
  },
  async messages(conversationId: string) {
    if (conversationId === 'group:cadora') checkCoverageError('groupTimelineError')
    if (conversationId === 'pm:cadora') checkCoverageError('pmTimelineError')
    startVerification(conversationId)
    startPreviewInvestigation(conversationId)
    const messages = db.messages.filter((m) => m.conversationId === conversationId).sort((a, b) => a.at - b.at)
    const fixtures = withDraftOutcomes(conversationId, withHistoricalPlan(withIncompleteInvestigation(messages)))
    return respond(withPmStreamFixture(conversationId, fixtures), [])
  },
  async messagePage(conversationId: string, _before: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const messages = await api.messages(conversationId)
    signal.throwIfAborted()
    return { messages, nextBefore: '' }
  },
  async conversations() {
    if (scenario === 'navigationError') throw new ApiError(503, 'UNAVAILABLE', coverage.navigationError)
    return respond(buildConversations(), [])
  },
  async prototype(id: string) {
    if (id === 'P-9') checkCoverageError('prototypePreviewError')
    return respond<{ url?: string; html?: string }>(
      db.messages.some(m => m.kind === 'prototype' && m.prototypeId === id) ? { html: seed.prototypeHtml } : {},
    )
  },
  async me() {
    if (scenario === 'accountLoading') await wait(coverage.accountLoading)
    return !isDemoEntry || hasDemoSession() ? session : null
  },
  async knowledge(projectId: string) {
    if (scenario === 'knowledgeDisabled' && projectId === 'cadora') await wait(coverage.knowledgeDisabled)
    return respond(db.knowledge[projectId] ?? null)
  },
  memories: (projectId: string) => respond(mockMemories[projectId] ?? []),
  async setMemory(projectId: string, id: string, state: 'active' | 'deleted') {
    await wait(150)
    const memories = mockMemories[projectId]
    const memory = memories?.find(m => m.id === id)
    if (!memories || !memory) throw new ApiError(404, 'NOT_FOUND', '找不到这条记忆')
    if (state === 'deleted') memories.splice(memories.indexOf(memory), 1)
    else memory.state = 'active'
    return { ok: true }
  },
  async reviewProposal(id: string, verdict: 'approve' | 'reject') {
    await wait(200)
    if (id === 'KP-21') {
      checkCoverageError('knowledgeEditError')
      if (scenario === 'knowledgeEditDisabled') await wait(coverage.knowledgeEditDisabled)
    }
    for (const k of Object.values(db.knowledge)) {
      const p = k.proposals.find((x) => x.id === id)
      if (!p) continue
      p.reviewed = Date.now()
      p.reviewer = '你'
      p.state = verdict === 'approve' ? 'approved' : 'rejected'
      if (verdict === 'approve') {
        const name = p.path.replace(/^\.cadora\//, '').replace(/\.md$/, '')
        const group = name.startsWith('rules/') ? 'rule' : name.startsWith('design/') ? 'design' : name.startsWith('decisions/') ? 'decision' : name === 'direction' ? 'direction' : 'spec'
        const title = p.content.match(/^#\s+(.+)$/m)?.[1] ?? p.title
        const body = p.content.replace(/^#\s+.+\n+/, '').trim()
        const previous = k.docs.find(d => d.path === p.path)
        k.at = p.reviewed
        k.sha = Math.random().toString(16).slice(2)
        k.docs = k.docs.filter((d) => d.path !== p.path)
        k.docs.unshift({ ...previous, updated: k.at, author: p.reviewer, commit: k.sha, taskId: p.taskId ?? previous?.taskId,
          category: p.category ?? previous?.category, section: p.section ?? previous?.section, id: previous?.id ?? name.replace(/^rules\//, 'rule/').replace(/^specs\//, 'spec/').replace(/^decisions\//, 'decision/'), group: previous?.group ?? (p.category === 'ops' ? 'spec' : group), title, path: p.path, status: 'current', paths: previous?.paths ?? [], summary: toPlainText(body).slice(0, 40), body })
        addEvent(p.projectId, `我确认将 ${p.id} 写入项目手册。`)
      }
      db.inbox = db.inbox.filter((i) => i.proposalId !== id)
      notify()
      return structuredClone(p)
    }
    throw new Error('没有这个提案')
  },
  async writeKnowledge(projectId: string, path: string, content: string) {
    await wait(200)
    const k = (db.knowledge[projectId] ??= { sha: '', at: Date.now(), docs: [], issues: [], proposals: [] })
    const full = '.cadora/' + path.replace(/^\.cadora\//, '').replace(/(\.md)?$/, '.md')
    const p = { id: nextId('KP-'), projectId, path: full, title: content.match(/^#\s+(.+)$/m)?.[1] ?? full, kind: '规则', content, reason: '你在指引页里修改', source: 'person' as const, state: 'open' as const, created: Date.now() }
    k.proposals.unshift(p)
    return api.reviewProposal(p.id, 'approve')
  },
  spend: (projectId: string) => respond(mockSpend(projectId)),
  async botQuota(botId: string, window: QuotaWindowKey) {
    const bot = db.bots.find((b) => b.id === botId)
    if (!bot) throw new ApiError(404, 'NOT_FOUND', `bot ${botId} not found`)
    return mockQuota.botQuota(bot, window, db.spaces)
  },
  projectQuota: (projectId: string, window: QuotaWindowKey) => mockQuota.projectQuota(projectId, window, db.spaces, db.bots),
  prototypeInfo: (id: string) => {
    const delivery = db.messages
      .filter(m => m.kind === 'prototype' && m.prototypeId === id)
      .sort((a, b) => b.at - a.at)[0]
    if (delivery?.kind !== 'prototype') return respond<PrototypeInfo | null>(null)
    const { taskId, version, state, note, branch, commitSha, screenshots, review } = delivery
    return respond<PrototypeInfo | null>({
      id, taskId, version, state, note, branch, commitSha, notes: review,
      screenshots: screenshots ?? [], htmlArtifact: 'A-demo-proto', ...revisions.get(id), pmReview: pmReviews.get(id),
    })
  },
  rejections: (taskId: string) => respond<Rejection[]>(rejections.get(taskId) ?? []),
  async rejectWithPMReview(taskId: string) {
    const task = taskById(taskId)
    const review = task?.prototypeId ? pmReviews.get(task.prototypeId) : undefined
    if (!task || !review?.notes?.length) throw new ApiError(409, 'STATE', 'PM 还没给这一版留意见')
    const out = await this.reject(taskId, review.notes)
    const list = rejections.get(taskId)
    if (list?.length) list[list.length - 1].by = 'pm'
    return out
  },
  async reject(taskId: string, notes: RejectNote[]) {
    await wait(200)
    const task = taskById(taskId)
    if (!task) throw new ApiError(404, 'NOT_FOUND', `找不到任务 ${taskId}`)
    if (!notes.length) throw new ApiError(400, 'INVALID', '一次打回要有 1 到 20 条意见')
    const list = rejections.get(taskId) ?? []
    const round = list.length + 1
    const criteria = [...(task.criteria ?? [])]
    const stored = notes.map((n, i) => {
      if (n.anchor?.kind === 'criterion') {
        const c = criteria.find(c => c.id === n.anchor!.ref)
        if (c) { c.status = undefined; if (n.category === 'regression') c.keep = true }
        return { ...n, no: i + 1, criterion: n.anchor.ref, images: n.images ?? [] }
      }
      const id = `R${round}.${i + 1}`
      criteria.push({ id, text: `（第 ${round} 次打回·${rejectCategoryName[n.category]}）${n.text}`, source: 'rejection', keep: n.category === 'regression' })
      return { ...n, no: i + 1, criterion: id, images: n.images ?? [] }
    })
    rejections.set(taskId, [...list, { round, by: 'me', at: Date.now(), notes: stored }])
    Object.assign(task, { criteria, state: 'ready', reworkCount: (task.reworkCount ?? 0) + 1, updatedAt: Date.now() })
    push({ id: nextId('g'), conversationId: 'group:' + task.projectId, author: 'pm', at: Date.now(), kind: 'dispatch', to: task.botId ?? 'mist-tide-dev-1', taskId, title: task.title, note: `被你打回（第 ${task.reworkCount} 次），意见逐条见任务`, criteria: criteria.length, rework: true })
    return structuredClone(task)
  },
  async savePlanAnswers(taskId: string, plan: import('@/lib/types').PlanRewriteFeedback) {
    await wait(200)
    const task = taskById(taskId)
    if (!task?.plan) throw new ApiError(404, 'NOT_FOUND', `找不到任务 ${taskId}`)
    if (task.state !== 'awaiting_approval' || plan.planVersion !== task.plan.version) {
      throw new ApiError(409, 'CONFLICT', '方案已有新版本，请刷新后填写')
    }
    saveMockPlanAnswers(task.plan, plan)
    task.updatedAt = Date.now()
    return structuredClone(task)
  },
  async feedback(taskId: string, text: string, ids: string[] = [], plan?: import('@/lib/types').PlanRewriteFeedback) {
    if (scenario === 'taskEvidenceDisabled') await wait(coverage.taskEvidenceDisabled)
    await wait(200)
    const task = taskById(taskId)
    if (!task) throw new ApiError(404, 'NOT_FOUND', `找不到任务 ${taskId}`)
    if (task.kind === 'plan') {
      if (!task.plan) throw new ApiError(409, 'CONFLICT', `${taskId} 还没有方案`)
      const current = task.plan.version
      if (plan && plan.planVersion < current) throw new ApiError(409, 'CONFLICT', `这是旧版 v${plan.planVersion}，当前是方案 v${current}，请刷新后在当前版本上填写`)
      if (task.state === 'ready' || task.state === 'designing') throw new ApiError(409, 'CONFLICT', `方案 v${current} 已交给方案 bot 完善（${task.state === 'designing' ? '方案 bot 正在写新版' : '排队等方案 bot 写新版'}），不会重复派发，新版写好后会通知你`)
      if (task.state !== 'awaiting_approval' || (plan && plan.planVersion !== current)) {
        throw new ApiError(409, 'CONFLICT', '方案已有新版本，请刷新后填写')
      }
      if (plan?.refine) {
        const draft = structuredClone(task.plan)
        saveMockPlanAnswers(draft, plan)
        if (!mockPlanApproval(draft).pendingAnswers) {
          throw new ApiError(400, 'INVALID', '还没有答复，先回答至少一个问题再交给方案 bot 完善')
        }
      }
      if (plan) saveMockPlanAnswers(task.plan, plan)
      if (text.trim()) {
        const answers = task.plan.answers ?? []
        task.plan.answers = [...answers, { id: Math.max(0, ...answers.map(a => a.id)) + 1, version: task.plan.version, question: 0, text }]
      }
      task.plan.feedback = text.trim() ? text : ''
      setTask(task, 'ready')
      const answered = new Set(task.plan.answers?.filter(a => a.version === current && a.question > 0 && !a.messageId).map(a => a.question)).size
      const note = plan?.refine
        ? `${taskId} 我回答了方案 v${current} 的 ${answered} / ${task.plan.plan.questions?.length ?? 0} 个问题，请按答复完善方案。`
        : `${taskId} 我把方案 v${current} 退回修改。`
      push({ id: nextId('g'), conversationId: 'group:' + task.projectId, author: 'user', at: Date.now(), kind: 'text', taskId, to: task.botId, text: note })
      return structuredClone(task)
    }
    if (task.prototypeId) revisions.set(task.prototypeId, { feedback: text, feedbackImages: ids.flatMap(id => images.get(id)?.image ?? []), state: 'rejected' })
    push({ id: nextId('g'), conversationId: 'group:' + task.projectId, author: 'pm', at: Date.now(), kind: 'dispatch', to: task.botId ?? 'mist-tide-design-1', taskId, title: task.title, note: '原型修订范围：' + text, criteria: 3, rework: true })
    return structuredClone(task)
  },
  verification: (taskId: string) =>
    respond<import('@/lib/types').Verification>(
      taskId === 'T-91193' && scenario === 'taskEvidenceError' ? taskEvidenceError
        : taskId === 'T-91020' && scenario === 'taskEvidenceUnknown' ? taskEvidenceUnknown
        : taskId === 'T-91020' ? { checks: [], screenshots: [], acceptanceResult: { runId: 'R-91020-1', state: 'running', current: 2, total: 4, startedAt: Date.now() - 95_000, elapsedSec: 95 } }
        : taskId === 'T-91193' ? { checks: ['go-vet', 'web-typecheck', 'ship-release', 'preview-loads'].map(id => ({ id, status: 'pass' as const })), screenshots: [] }
        : taskId === 'T-91048' ? { checks: [
          { id: 'label-filter', status: 'pass', criteria: ['C1'] },
          { id: 'project-switch', status: 'fail', criteria: ['C2'], summary: '切换工作区后仍显示旧交付批次。', output: '预期批次为「全部」，实际仍为「午后」。' },
        ], screenshots: [] }
        : taskId === 'T-91021'
        ? { checks: [{ id: 'unit', status: 'pass' }, { id: 'label-375', status: 'pass', criteria: ['C3'] }, { id: 'lint', status: 'baseline_fail', summary: 'preview-shell.tsx: 1 pre-existing warning' }],
            screenshots: [375, 1280].flatMap((w, i) => [
              { name: '展签页 · 改动前', viewport: w, artifactId: `mock-shot-21-${i}-${w}` },
              { name: '展签页 · 改动后', viewport: w, artifactId: `mock-shot-21-${i + 2}-${w}` },
            ]) }
        : { checks: [], screenshots: [] },
      { checks: [], screenshots: [] },
    ),
  artifactUrl: (id: string) => mockShotUrl(id),
  createInvite: async () => ({ code: 'inv_demo', command: 'curl -fsSL https://你的控制面地址/install.sh | sh -s -- space --invite inv_demo --name <这台机器的名字>', manual: 'cadora space join https://你的控制面地址 --invite inv_demo --name <这台机器的名字>' }),
  async createTask(projectId: string, v: { title: string; brief: string; bot: string; instanceId?: string }) {
    await wait(200)
    // No bot: the pool picks one; the first dev bot stands in until then.
    const pool = !v.bot
    if (pool) v = { ...v, bot: db.bots.find((b) => b.projectId === projectId && b.role === 'dev' && b.enabled)?.id ?? '' }
    const instanceId = v.instanceId || instances.find(i => i.key === bot(v.bot)?.engineKey)?.key
    const instanceName = instanceId ? engineFields(instanceId).engine : undefined
    const id = nextId('T-')
    const nextPos = db.tasks.filter((x) => x.projectId === projectId && isOpenTask(x)).length + 1
    const t: Task = { id, projectId, instanceId, instanceName, engineKey: instanceId ? 'api' : undefined, kind: 'dev', title: v.title, state: 'ready', priority: 'medium', size: 'medium', queuePos: nextPos, queueRank: db.tasks.filter(x => x.projectId === projectId && x.queueRank).length + 1, queueReason: '中优先级 · 按创建顺序', botId: v.bot, botPinned: !pool, criteria: [], deps: [], reworkCount: 0, updatedAt: Date.now(), flags: [] }
    db.tasks.push(t)
    db.runs.push({ id: nextId('R-'), taskId: id, kind: 'dev', botId: v.bot, spaceId: '', engine: instanceName ?? bot(v.bot)?.engine ?? '', state: 'queued', startedAt: Date.now(), summary: '排队中', minutes: 0 })
    push({ id: nextId('g'), conversationId: `group:${projectId}`, author: 'user', at: Date.now(), kind: 'text', taskId: id, to: v.bot, text: `${id} ${v.title}，请${instanceName ? '用' + instanceName : ''}帮我处理一下。` })
    return t
  },
  runLog: async (id: string) => {
    const verification = db.messages.find(m => m.kind === 'result' && m.acceptanceResult?.runId === id)
    if (verification?.kind === 'result' && verification.acceptanceResult?.items) {
      const result = verification.acceptanceResult
      return { lines: [verification.taskId + ' · Playwright', ...result.items!.map(i => 'C' + i.no + ' ' + i.status + ' · ' + (i.reason || i.description)), result.summary || verification.headline] }
    }
    const run = db.runs.find(r => r.id === id)
    if (run && (seed.apiStops.some(item => item.id === run.taskId) || taskById(run.taskId)?.instanceId)) {
      const stop = seed.apiStops.find(item => 'R-' + item.id.slice(2) === id)
      return { lines: [run.engine + ' · 直接调用模型接口', ...(stop ? [stop.raw] : []), ...(stop?.failure === 'rate' ? ['剩余 0/60 次，恢复时间 ' + new Date(seed.apiResetAt).toLocaleString('zh-CN')] : []), run.summary] }
    }
    const investigation = seed.investigationLogs.get(id)
    if (investigation) return { lines: investigation }
    return { lines: run ? [`${run.taskId} · ${run.engine}`, run.summary] : [] }
  },
  async cancelRun(id: string) {
    if (scenario !== 'taskRunDisabled') return
    await wait(coverage.taskRunDisabled)
    const run = db.runs.find(entry => entry.id === id)
    if (run) run.state = 'canceled'
    notify()
  },
  async login(user: string, password: string) {
    if (isDemoEntry) {
      if (user !== demoCredentials.user || password !== demoCredentials.password) {
        throw new ApiError(401, 'UNAUTHORIZED', '用户名或密码不对')
      }
      demoSignedIn = true
      try { sessionStorage.setItem(demoSessionKey, session.user) } catch { /* storage unavailable */ }
    }
    return session
  },
  async logout() {
    if (!isDemoEntry) return
    demoSignedIn = false
    try { sessionStorage.removeItem(demoSessionKey) } catch { /* storage unavailable */ }
  },
  markRead: async (id: string) => {
    if (id.startsWith('pm:')) pmUnread.set(id, 0)
  },
  subscribe: (fn: (topics: string[]) => void, onLive?: (live: boolean) => void) => {
    onLive?.(true)
    return subscribe(fn)
  },

  /** Images live in memory as object URLs, like the server's image store: messages keep only the id. */
  async uploadImage(_conversationId: string, file: File): Promise<ChatImage> {
    await wait(300 + Math.min(1200, file.size / 20000))
    const url = URL.createObjectURL(file)
    const dims = await new Promise<[number, number] | null>((resolve) => {
      const img = new Image()
      img.onload = () => resolve([img.naturalWidth, img.naturalHeight])
      img.onerror = () => resolve(null)
      img.src = url
    })
    if (!dims) {
      URL.revokeObjectURL(url)
      throw new ApiError(415, 'UNSUPPORTED_IMAGE', '无法读取图片，请重新导出为 PNG、JPEG、WebP 或 GIF 后再添加')
    }
    const [width, height] = dims
    const image: ChatImage = { id: nextId('I-'), name: file.name, mime: file.type, size: file.size, width, height }
    images.set(image.id, { url, image })
    return structuredClone(image)
  },
  imageUrl: (id: string, _download = false) => images.get(id)?.url ?? '',

  async send(conversationId: string, text: string, to?: string, imageIds?: string[], replyToMessageId?: string, intent?: 'mention'): Promise<TextMessage> {
    await wait(120)
    const [kind, pid] = conversationId.split(':')
    if (intent === 'mention') {
      if (kind !== 'group' || !pid) throw new ApiError(400, 'INVALID', '只能在项目群聊里 @ 成员')
      if (!to) throw new ApiError(400, 'INVALID', '请选择要 @ 的成员')
      const target = db.bots.find(b => b.id === to && b.projectId === pid && !b.deleted)
      if (!target) throw new ApiError(400, 'INVALID', '找不到要 @ 的成员，可能已不在项目中')
    }
    // Same rule as the server: a configured model without image support refuses the message before storing it.
    const pmModel = pmInstance(conversationId)
    if (imageIds?.length && pmModel && !pmModel.vision) {
      throw new ApiError(422, 'IMAGES_UNSUPPORTED', `PM 的模型「${pmModel.name}」没有开启图片，消息没有发出，文字已保留。模型支持图片的话，到「设置 → 引擎」给这个 API 引擎打开「能看图片」`)
    }
    const attached = (imageIds ?? []).map((id) => images.get(id)?.image).filter((x): x is ChatImage => !!x)
    const msg: TextMessage = { id: nextId('m'), conversationId, author: 'user', at: Date.now(), kind: 'text', text, to, ...(intent ? { intent } : {}), ...(attached.length ? { images: attached } : {}), ...(replyToMessageId ? { replyToMessageId } : {}) }
    // Finish the seeded example before the next turn starts.
    const scenario = previewInvestigations.get(conversationId)
    const example = scenario && investigationProgress(scenario.messageId)
    if (example) example.done = true
    push(msg)
    if (conversationId === 'inbox') {
      void (async () => {
        await wait(1100)
        push({ id: nextId('m'), conversationId, author: 'inbox', at: Date.now(), kind: 'text', text: '已转交雾灯 PM，展签的合并决定仍可在收件箱处理。' })
      })()
      return structuredClone(msg)
    }
    const targetBot = to ? bot(to) : undefined
    if (kind === 'group' && to && to !== 'pm' && targetBot?.role !== 'pm') {
      if (intent === 'mention' && targetBot) {
        const reason = mentionUnavailableReason(targetBot)
        const planInfo = findQuotedPlan(conversationId, replyToMessageId)
        void (async () => {
          await wait(250)
          if (reason) {
            const planNote = planInfo
              ? `这条已记为 ${planInfo.taskId} 方案 v${planInfo.planVersion} 的回复，仍会在「按答复完善方案」时带上。`
              : ''
            push({
              id: nextId('g'),
              conversationId,
              author: 'pm',
              at: Date.now(),
              kind: 'event',
              to,
              ackOf: msg.id,
              unavailable: true,
              detail: reason,
              text: `@${targetBot.name} 现在不可用（${reason}），这条没有转给它，它恢复后也不会自动补发。要安排事情可以直接跟我说。${planNote}`,
            })
            return
          }
          push({
            id: nextId('g'),
            conversationId,
            author: `bot:${to}`,
            at: Date.now(),
            kind: 'text',
            to: 'user',
            ackOf: msg.id,
            ack: true,
            replyToMessageId: msg.id,
            ...(planInfo ? { taskId: planInfo.taskId, planVersion: planInfo.planVersion } : {}),
            text: buildMentionAckText(targetBot, planInfo),
          })
        })()
        return structuredClone(msg)
      }
      // Steer from task page (no intent): bot replies directly.
      void (async () => {
        await wait(1400)
        void streamReply({ id: nextId('g'), conversationId, author: `bot:${to}`, at: Date.now(), kind: 'text', to: 'user', text: '' }, botReply)
      })()
      return structuredClone(msg)
    }
    if (!text.trim() && attached.length) {
      void (async () => {
        await wait(900)
        push({ id: nextId('m'), conversationId, author: 'pm', at: Date.now(), kind: 'text', text: `看到了 ${attached.length} 张图。想让我针对图里的哪一处做改动？说一句就行。` })
      })()
      return structuredClone(msg)
    }
    void simulateRequest(pid, conversationId, text)
    return structuredClone(msg)
  },

  async retryReply(conversationId: string, replyId: string) {
    if (scenario === 'pmStreamDisabled') await wait(coverage.pmStreamDisabled)
    const reply = db.messages.find(m => m.id === replyId && m.conversationId === conversationId)
    const original = reply?.kind === 'text' && reply.author === 'pm' && db.messages.find(
      m => m.id === reply.retryOf && m.conversationId === conversationId && m.author === 'user',
    )
    if (reply?.kind !== 'text' || !original || original.kind !== 'text') {
      throw new ApiError(409, 'RETRY_UNAVAILABLE', '这条回复已重试或无法重试')
    }
    delete reply.retryOf
    notify()
    void simulateRequest(conversationId.split(':')[1], conversationId, original.text)
    return { messageId: original.id }
  },

  async act(taskId: string, action: string, reason?: string, acceptanceRun?: string, planVersion?: number, source = '详情菜单') {
    await wait(200)
    if (action === 'approve' && taskId === 'T-91022' &&
      (scenario === 'pmPrototypeDisabled' || scenario === 'prototypePreviewDisabled' || scenario === 'groupPrototypeDisabled')) {
      await wait(coverage[scenario])
    }
    if (action === 'merge' && taskId === 'T-91021' &&
      (scenario === 'pmResultDisabled' || scenario === 'groupResultDisabled' || scenario === 'taskDetailDisabled')) {
      await wait(coverage[scenario])
    }
    if ((action === 'retry' || action === 'cancel') && taskId === 'T-91049' && scenario === 'taskActionsError') throw new ApiError(503, 'UNAVAILABLE', coverage.taskActionsError)
    if (taskId === 'T-91324' && action === 'merge') checkCoverageError('acceptanceDecisionError', 409, 'ACCEPTANCE_CHANGED')
    if (taskId === 'T-91417' && action === 'merge') checkCoverageError('mergeConfirmationError')
    if (taskId === 'T-91049' && action === 'retry' && scenario === 'developmentRunDisabled') {
      await wait(coverageDelays.developmentRunDisabled)
    }
    const t = taskById(taskId)
    if (!t) throw new ApiError(404, 'NOT_FOUND', `找不到任务 ${taskId}`)
    if (acceptanceRun && (t.acceptanceResult?.runId !== acceptanceRun || t.state !== 'awaiting_merge')) {
      throw new ApiError(409, 'ACCEPTANCE_CHANGED', '验收结果已更新，请查看当前任务')
    }
    const group = `group:${t.projectId}`
    if (action === 'approve' && t.kind === 'plan') {
      const plan = t.plan
      if (!plan || plan.version !== planVersion) throw new ApiError(409, 'PLAN_VERSION_CHANGED', '请打开当前方案，再确认按此版本开工。')
      if (t.state !== 'awaiting_approval') throw new ApiError(409, 'CONFLICT', '请查看方案当前状态。')
      const { message } = mockPlanApproval(plan)
      if (message) throw new ApiError(409, 'PLAN_NEEDS_REFINEMENT', message)
      const created = plan.plan.tasks.map(spec => ({
        ...t,
        id: nextId('T-'),
        kind: 'dev' as const,
        state: 'ready' as const,
        title: spec.title,
        brief: spec.brief,
        plan: undefined,
        criteria: spec.criteria.map((text, index) => ({ id: `C${index + 1}`, text })),
        deps: [],
      }))
      db.tasks.push(...created)
      plan.tasks = created.map(task => task.id)
      setTask(t, 'done')
      push({ id: nextId('g'), conversationId: group, author: 'user', at: Date.now(), kind: 'text', taskId, text: `${taskId} 我确认按方案 v${plan.version} 开工。` })
      return structuredClone(t)
    }
    if (action === 'merge' || action === 'back') {
      const card = db.messages.findLast(m => m.kind === 'result' && m.conversationId === group && m.taskId === taskId &&
        !!m.unverifiedMerge)
      if (card?.kind === 'result' && card.unverifiedMerge) {
        const confirmation = card.unverifiedMerge
        if (confirmation.state !== 'pending' || t.state !== 'awaiting_merge') throw new Error('待确认合并状态已变化')
        const by = session.user
        const at = Date.now()
        if (action === 'merge') {
          const targetBranch = t.targetBranch ?? db.projects.find(p => p.id === t.projectId)?.targetBranch
          if (!targetBranch) throw new Error('目标分支未知')
          Object.assign(confirmation, { state: 'confirmed', confirmedBy: by, confirmedAt: at })
          setTask(t, 'integrating')
          setTimeout(() => {
            Object.assign(confirmation, { state: 'merged', targetBranch, mergeSha: '97f9c2c1167a88d356fadf4d2d2f3f8a86dc02bd' })
            setTask(t, 'done')
            notify()
          }, 1200)
        } else {
          Object.assign(confirmation, { state: 'returned', returnedBy: by, returnedAt: at })
          t.reworkCount += 1
          setTask(t, 'developing')
        }
        card.actions = []
        db.inbox = db.inbox.filter(i => i.taskId !== taskId || i.kind !== 'merge')
        notify()
        return structuredClone(t)
      }
    }
    if (actionLines[action]) {
      push({ id: nextId('g'), conversationId: group, author: 'user', at: Date.now(), kind: 'event', taskId, text: taskId + ' ' + actionLines[action] })
    }
    if (action === 'cancel') {
      setTask(t, 'canceled', reason)
    } else if (action === 'merge') {
      setTask(t, 'integrating')
      setTimeout(() => {
        setTask(t, 'done')
        push({ id: nextId('g'), conversationId: group, author: 'pm', at: Date.now(), kind: 'text', taskId, text: `我把 ${t.id} 的改动合并了（PR #${9300 + seq % 100}）。` })
      }, 2500)
    } else if (action === 'approve') {
      setTask(t, 'done')
      const dep = db.tasks.find((x) => x.projectId === t.projectId && x.deps.includes(taskId))
      const recipient = dep?.botId ?? (dep?.projectId === 'mist-tide' ? 'mist-tide-dev-2' : db.bots.find(b => b.projectId === t.projectId && b.role === 'dev' && b.enabled)?.id)
      db.messages.forEach((m) => {
        if (m.kind !== 'prototype' || m.taskId !== taskId || m.state !== 'draft') return
        m.state = 'approved'
        m.handoffBotId = recipient
        m.review = '当前原型版本已确认通过。'
      })
      if (dep && recipient) {
        setTask(dep, 'contracting')
        dep.botId = recipient
        setTimeout(() => {
          push({ id: nextId('g'), conversationId: group, author: 'pm', at: Date.now(), kind: 'dispatch', to: recipient, taskId: dep.id, title: dep.title, note: '原型已确认。摘录接口与记录索引可进入开发，先提交开工合约。', criteria: dep.criteria.length })
        }, 1200)
        setTimeout(() => {
          push({ id: nextId('g'), conversationId: group, author: `bot:${recipient}`, at: Date.now(), kind: 'text', to: 'pm', taskId: dep.id, text: '我会在 T-91019 的展签预览检查完成后接手这项工作。' })
        }, 3200)
      }
    } else if (action === 'back') {
      t.reworkCount += 1
      setTask(t, 'developing')
      addEvent(t.projectId, `我把 ${t.id} 退回修改（第 ${t.reworkCount} 次）。`)
    } else if (action === 'pause') {
      setTask(t, 'paused')
    } else if (action === 'resume') {
      setTask(t, 'ready')
    } else if (action === 'reopen') {
      if (t.state !== 'done' || t.kind === 'parent') throw new Error(`${t.id} 还没完成，不能重新打开`)
      setTask(t, 'ready')
    } else if (action === 'retry') {
      if ((t.engineKey ?? bot(t.botId ?? '')?.engineKey) === 'api') {
        if (t.instanceId) engineFields(t.instanceId)
        const target = t.quotaTarget
        const limit = db.spaces.find(s => s.id === target?.spaceId)?.engines.find(e => target?.instanceId ? e.instanceId === target.instanceId : e.name === target?.name)
        if (limit?.state === 'limited') throw new ApiError(409, 'LIMITED', limit.limitReason ?? '请先解除额度限制')
        db.runs.unshift({ id: nextId('R-'), taskId, kind: 'dev', botId: t.botId ?? '', spaceId: target?.spaceId ?? 'demo-node-ivory',
          engine: t.instanceName ?? '未知实例', state: 'queued', startedAt: Date.now(), minutes: 0, summary: '已手动重试，等待 API 引擎执行' })
        Object.assign(t, { engineFailure: undefined, queueWait: undefined, parkedReason: undefined, quotaTarget: undefined })
      }
      if (t.runLimit && t.state === 'parked') {
        t.runLimit += 2
        t.parkedReason = undefined
        db.inbox = db.inbox.filter(item => item.taskId !== t.id || (item.kind !== 'failure' && item.id !== 'decision:' + t.id))
        for (const b of db.bots) {
          if (b.currentTaskId === t.id && b.status === 'stuck') {
            b.status = 'idle'
            b.currentTaskId = undefined
            b.activity = undefined
          }
        }
      }
      setTask(t, 'ready')
    } else if (action === 'submit_for_verification') {
      setTask(t, 'verifying')
      push({ id: nextId('g'), conversationId: group, author: 'user', at: Date.now(), kind: 'text', taskId, text: taskId + ' 跳过这次检查，直接交验吧。' })
    } else if (action === 'skip') {
      if (!withGate(t).canSkip) throw new Error('任务进度已变化，请刷新后再试')
      setTask(t, 'awaiting_merge')
      t.parkedReason = undefined
      t.stepSkips = [...(t.stepSkips ?? []), { step: '验收', next: '等待你合并', at: Date.now(), source, by: '你' }]
      db.inbox = db.inbox.filter(i => i.taskId !== taskId)
      db.messages.forEach(m => {
        if (m.kind === 'decision' && m.taskId === taskId) m.resolved = true
      })
      return withGate(t)
    } else if (action === 'skip_design') {
      const gate = withGate(t).skipDesign
      if (!gate?.allowed) throw new Error(gate?.reason ?? `${t.id} 没有可跳过的设计`)
      const design = db.tasks.find((x) => x.id === gate.designTask)!
      const dev = db.tasks.find((x) => x.id === gate.devTask)!
      const rec = { by: 'me', at: Date.now(), designTask: design.id, devTask: dev.id }
      setTask(design, 'canceled', '跳过设计')
      design.designSkip = rec
      dev.deps = dev.deps.filter((d) => d !== design.id)
      dev.designSkip = rec
      setTask(dev, 'ready')
      db.messages.forEach((m) => {
        if (m.kind === 'prototype' && m.taskId === design.id) m.state = 'skipped'
      })
      db.inbox = db.inbox.filter((i) => i.taskId !== design.id)
      addEvent(t.projectId, `我让 ${dev.id} 直接排队开发，取消原型任务 ${design.id}。`)
    }
    db.inbox = db.inbox.filter((i) => !(i.taskId === taskId && ['merge', 'prototype'].includes(i.kind)))
    return structuredClone(t)
  },

  async decide(decisionId: string, optionId: string) {
    await wait(200)
    if (decisionId === 'D-49-group') checkCoverageError('groupDecisionError')
    if (db.messages.some(m => m.kind === 'decision' && m.decisionId === decisionId && m.conversationId === 'pm:cadora')) {
      checkCoverageError('pmDecisionError')
      if (optionId === 'create') checkCoverageError('pmDraftError')
    }
    if (optionId === 'skip' && decisionId === 'D-7') {
      const task = await api.act('T-91016', 'skip', undefined, undefined, undefined, '决策卡片')
      return { stepSkip: task?.stepSkips?.at(-1) }
    }
    let chosenLabel: string | undefined
    let draftConv: string | undefined
    db.messages.forEach((m) => {
      if (m.kind !== 'decision' || m.decisionId !== decisionId) return
      m.chosen = optionId
      chosenLabel = m.options.find(o => o.id === optionId)?.label
      if (m.draft) draftConv = m.conversationId
      if (m.draft && optionId === 'create' && !m.createdTasks) {
        const projectId = m.conversationId.split(':')[1]
        const parentId = nextId('T-')
        const base = { projectId, criteria: [], deps: [], reworkCount: 0, updatedAt: Date.now(), flags: [] }
        db.tasks.push({ ...base, id: parentId, kind: 'parent', title: '交付批次与草稿送审', state: 'ready' })
        m.createdTasks = m.draft.tasks.map(({ title, assignee, criteria }) => {
          const id = nextId('T-')
          const botId = db.bots.find(bot => bot.projectId === projectId && bot.name === assignee)?.id
          db.tasks.push({ ...base, id, parentId, kind: 'dev', title, state: 'ready', botId,
            criteria: criteria.map((text, i) => ({ id: `C${i + 1}`, text })) })
          return { id, assignee }
        })
      }
    })
    if (draftConv && chosenLabel) {
      push({ id: nextId('m'), conversationId: draftConv, author: 'user', at: Date.now(), kind: 'text', text: `${decisionId} 选了「${chosenLabel}」`, decisionId })
    }
    if (decisionId === 'D-limit' || decisionId === 'D-49-group') {
      const task = taskById('T-91049')
      if (task && optionId === 'retry') {
        task.parkedReason = undefined
        setTask(task, 'ready')
        db.inbox = db.inbox.filter(item => item.taskId !== task.id)
      }
      return {}
    }
    if (decisionId !== 'D-7') {
      db.inbox = db.inbox.filter(item => item.id !== `decision:${decisionId}`)
      return {}
    }
    const t = taskById('T-91016')
    if (t && optionId === 'spike') {
      setTask(t, 'ready')
      t.parkedReason = undefined
      const taskId = nextId('T-')
      db.tasks.push({ id: taskId, projectId: 'mist-tide', kind: 'spike', title: '核对渲染器的超时释放策略', state: 'developing', botId: 'mist-tide-dev-2', criteria: [{ id: 'C1', text: '应产出一份决策笔记：选项、取舍、推荐' }], deps: [], reworkCount: 0, updatedAt: Date.now(), flags: [] })
      push({ id: nextId('g'), conversationId: 'group:mist-tide', author: 'pm', at: Date.now(), kind: 'dispatch', to: 'mist-tide-dev-2', taskId, title: '核对渲染器的超时释放策略', note: '限 30 分钟，不写代码，产出一份决策笔记：有哪些做法、各自代价、你推荐哪个。', criteria: 1 })
    } else if (t && optionId === 'cancel') {
      setTask(t, 'canceled', '按决策结果取消')
      addEvent('mist-tide', '我确认取消 T-91016 的缩略图队列改动。')
    } else if (t) {
      t.reworkCount = 1
      setTask(t, 'developing')
      addEvent('mist-tide', '我给 T-91016 增加两次重试机会，继续核对队列释放。')
    }
    db.inbox = db.inbox.filter((i) => i.taskId !== 'T-91016')
    return {}
  },

  async markInboxRead(ids: string[]) {
    const fixture = motionFixture('motion-read')
    await wait(fixture ? 900 : 250)
    if (fixture === 'error') throw new ApiError(503, 'UNAVAILABLE', '暂时无法保存已读状态')
    if (fixture === 'conflict') {
      // Another session marked just one of these items before this request arrived.
      const first = db.inbox.find(item => item.id === ids[0])
      if (first) first.read = true
      throw new ApiError(409, 'CONFLICT', '已读状态已在其他页面更新')
    }
    for (const item of db.inbox) if (!ids.length || ids.includes(item.id)) item.read = true
  },

  async resolveInbox(id: string) {
    await wait(150)
    const item = db.inbox.find(i => i.id === id)
    if (item?.kind === 'quota') {
      item.waiting = true
      for (const message of db.messages) {
        if (message.kind === 'text' && message.quota?.reminderId === id) message.quota.waiting = true
      }
      item.actions = []
    } else db.inbox = db.inbox.filter((i) => i.id !== id)
  },

  cadoraIssues: (projectId: string) => { recordMockRequest(`/projects/${projectId}/cadora-issues`); return cadoraIssuesMock.list(projectId) },
  retryCadoraIssue: (projectId: string, id: string) => cadoraIssuesMock.retry(projectId, id),
  syncCadoraIssues: (projectId: string) => cadoraIssuesMock.sync(projectId),
  deleteCadoraIssue: (projectId: string, id: string) => cadoraIssuesMock.remove(projectId, id),
  cadoraIssueSettings: () => { recordMockRequest('/settings/cadora-issues'); return cadoraIssuesMock.getSettings() },
  connectCadoraGitHub: () => { recordMockRequest('POST /settings/cadora-issues/github/connect'); return cadoraIssuesMock.connect(() => notify(['issues'])) },
  cancelCadoraGitHubConnect: () => { recordMockRequest('DELETE /settings/cadora-issues/github/connect'); return cadoraIssuesMock.cancelConnect() },
  disconnectCadoraGitHub: () => { recordMockRequest('DELETE /settings/cadora-issues/github'); return cadoraIssuesMock.disconnect() },
  testCadoraIssueSettings: () => cadoraIssuesMock.testSettings(),
  async saveSettings(projectId: string, patch: Partial<ProjectSettings>) {
    await wait(200)
    if (projectId === 'cadora') checkCoverageError('workflowError')
    const p = db.projects.find((x) => x.id === projectId)
    if (p) p.settings = { ...p.settings, ...patch }
  },

  provider: () => respond(providerView()),
  // Global model tiers persist in the browser, so a saved choice survives a reload of the mock preview.
  async modelTiers() {
    checkCoverageError('modelTiersError')
    if (scenario === 'modelTiersLongText') {
      return respond<GlobalTiers>({ codex: { large: { model: coverage.modelTiersLongText, effort: 'high' } } })
    }
    return respond<GlobalTiers>(readMockTiers())
  },
  async saveModelTiers(tiers: GlobalTiers) {
    await wait(200)
    localStorage.setItem(modelTiersKey, JSON.stringify(tiers))
    return readMockTiers()
  },
  engines: () =>
    respond<EngineChoice[]>([
      ...Object.entries(labels).map(([key, label]) => ({
        key, label, builtin: true, ...engineTiers[key],
        spaces: db.spaces.flatMap(sp => sp.engines.filter(e => e.name === label).map(e => ({ id: sp.id, name: sp.name, state: e.state }))),
      })),
      ...instances.map(choice),
      ...customEngines.map((c) => ({ key: c.key, label: c.key, builtin: false, custom: c, spaces: [] })),
    ]),
  async setTaskEngineMode() {
    throw new ApiError(410, 'GONE', '该操作已下线，请在 bot 详情里选择引擎')
  },
  async saveEngine(v: CustomEngine) {
    await wait(200)
    if (Object.hasOwn(labels, v.key)) throw new ApiError(409, 'INVALID', '这个标识已由内置引擎使用')
    customEngines = [...customEngines.filter((c) => c.key !== v.key), v]
    return v
  },
  async apiEngines() {
    await wait(instanceMode === 'loading' ? 4000 : 250)
    checkCoverageError('queryErrorLongText')
    if (scenario === 'appErrorError' || (scenario === 'appErrorSuccess' && coverageEngineReads < coverage.appErrorSuccess)) {
      coverageEngineReads++
      throw new ApiError(503, 'UNAVAILABLE', coverage.appErrorError)
    }
    if (failList) {
      failList = false
      throw new ApiError(503, 'UNAVAILABLE', '控制面暂时不可用（HTTP 503）')
    }
    return structuredClone(instances)
  },
  async apiEngineEfforts(model: string): Promise<EffortChoices> {
    await wait(80)
    return mockEfforts(model)
  },
  async createApiEngine(v: ApiInstanceInput) {
    await wait(300)
    const item: ApiInstance = { id: Math.max(0, ...instances.map(i => i.id)) + 1, key: '', name: '', protocol: 'anthropic', baseUrl: '', model: '',
      hasKey: false, concurrency: 1, enabled: true, ready: false, vision: false, effort: 'off', priceIn: 0, priceOut: 0 }
    item.key = 'api:' + item.id
    const saved = applyInstance(item, v)
    instances.push(item)
    return saved
  },
  async updateApiEngine(id: number, v: ApiInstanceInput) {
    await wait(300)
    const item = instanceById(id)
    return applyInstance(item, v)
  },
  async setApiEngineEnabled(id: number, enabled: boolean) {
    await wait(200)
    return applyInstance(instanceById(id), { enabled })
  },
  async deleteApiEngine(id: number) {
    await wait(300)
    const item = instanceById(id)
    const tasks = db.tasks.filter(t => t.instanceId === item.key && t.state !== 'done' && t.state !== 'canceled').map(t => t.id)
    const bots = db.bots.filter(b => b.engineKey === item.key || b.fallbackEngine === item.key).map(b => b.engineKey === item.key ? b.name : b.name + '（备用引擎）')
    if (tasks.length || bots.length) {
      const who = [tasks.length && '任务 ' + tasks.slice(0, 5).join('、'), bots.length && 'bot ' + bots.slice(0, 5).join('、')].filter(Boolean)
      const todo = [tasks.length && '等这些任务结束或取消', bots.length && '给这些 bot 换一个引擎'].filter(Boolean)
      throw new ApiError(409, 'IN_USE', `「${item.name}」仍被引用，不能删除：${who.join('；')}。请先${todo.join('，并')}`)
    }
    instances.splice(instances.indexOf(item), 1)
  },
  async testApiEngine(id: number): Promise<ApiInstanceTest> {
    await wait(950)
    const item = instanceById(id)
    if (!item.ready) return { ok: false, summary: 'API Key、Base URL 或模型未填写，尚未发送请求', latencyMs: 0 }
    if (item.id === 3 || item.baseUrl.endsWith('.invalid')) return { ok: false, summary: '连接超时：30 秒内没有收到接口响应，请检查 Base URL 和网络', latencyMs: 30000 }
    if (item.id === 4) return { ok: false, summary: 'HTTP 402：账户余额不足', latencyMs: 412 }
    return { ok: true, summary: '连通正常，接口接受了 API Key 和模型', latencyMs: 320 + item.id * 37 }
  },
  async deleteEngine(key: string) {
    await wait(150)
    customEngines = customEngines.filter((c) => c.key !== key)
  },
  async resetQuota(id: string, engine: string) {
    await wait(scenario === 'quotaDisabled' ? coverage.quotaDisabled : 250)
    if (scenario === 'groupQuotaError') throw new ApiError(503, 'UNAVAILABLE', coverage.groupQuotaError)
    const e = db.spaces.find(s => s.id === id)?.engines.find(e => e.instanceId === engine || e.name === engine)
    if (!e) throw new Error('找不到对应的引擎')
    if (e.state !== 'limited') return
    const at = Date.now()
    e.resets = [{ id: at, user: 'demo', at, localPause: e.localPause }, ...(e.resets ?? [])]
    if (new URLSearchParams(location.search).get('quota') === 'retry' && e.resets.length === 1) {
      e.probeAt = at + 60_000
      e.probeNote = '重试仍受限'
      return
    }
    mockQuota.markReset(id, e.name)
    Object.assign(e, { state: 'ok', probeAt: 0, probeNote: '', until: 0, limitReason: '', utilization: 0, localPause: false })
    resumeTasks(id, e.name, true)
  },
  async cleanupSpace(id: string) {
    await wait(500)
    const space = db.spaces.find(s => s.id === id)
    const usage = space?.resources
    if (!space || space.state !== 'online' || !usage) throw new Error('空间无法清理，请检查节点连接')
    if (!usage.largest) return { freedBytes: null }
    const index = usage.largest.findIndex(item => item.path === 'work/R-91086')
    if (index < 0) return { freedBytes: 0 }
    const freedBytes = usage.largest.splice(index, 1)[0].bytes!
    space.workBytes -= freedBytes
    if (usage.diskBytes != null) usage.diskBytes -= freedBytes
    if (space.diskFreeBytes != null) space.diskFreeBytes += freedBytes
    return { freedBytes }
  },
  async setSlots(id: string, slots: number) {
    await wait(200)
    if (id === 'demo-node-amber') checkCoverageError('slotsError')
    const sp = db.spaces.find((x) => x.id === id)!
    sp.slots = slots
    return structuredClone(sp)
  },
  async setHeavyRuns(id: string, heavyRuns: number) {
    await wait(200)
    const sp = db.spaces.find((x) => x.id === id)!
    if (heavyRuns < 0 || heavyRuns > Math.max(sp.slots, 1)) throw new ApiError(400, 'HEAVY_RUNS', `同时验收数可以是 1 到 ${Math.max(sp.slots, 1)}（不超过槽位数），0 表示用默认值`)
    sp.heavyRuns = heavyRuns
    return structuredClone(sp)
  },
  slotPolicy: () => respond<SlotPolicy>({ ...db.slotPolicy, overrides: activeOverrides() }),
  async setSlotPolicy(projectFair: boolean) {
    if (typeof projectFair !== 'boolean') throw new ApiError(400, 'INVALID', 'projectFair 只能是 true 或 false')
    db.slotPolicy.projectFair = projectFair
    return respond<SlotPolicy>({ ...db.slotPolicy, overrides: activeOverrides() })
  },
  async createSlotOverride({ projectId, hours = 4 }: SlotOverrideInput) {
    await wait(200)
    if (!db.projects.some(project => project.id === projectId)) throw new ApiError(404, 'NOT_FOUND', `找不到项目 ${projectId}`)
    if (!Number.isInteger(hours) || hours < 1 || hours > 24) throw new ApiError(400, 'INVALID', '优先时长只能是 1 到 24 小时的整数')
    if (activeOverrides().some(item => item.projectId === projectId)) throw new ApiError(409, 'EXISTS', '这个项目已经在临时优先中')
    const created = Date.now()
    const id = Math.max(0, ...db.slotPolicy.overrides.map(item => item.id)) + 1
    const override: SlotOverride = { id, projectId, actor: session.user, created, until: created + hours * 3_600_000 }
    db.slotPolicy.overrides.push(override)
    return structuredClone(override)
  },
  async deleteSlotOverride(id: number) {
    await wait(200)
    const override = db.slotPolicy.overrides.find(item => item.id === id)
    if (!override) throw new ApiError(404, 'NOT_FOUND', '找不到这条临时优先')
    if (override.until <= Date.now()) throw new ApiError(409, 'STATE', '这条临时优先已到期或已撤销')
    // Revoked records stay on file; ending them now keeps a second revoke a STATE error.
    override.until = Date.now()
  },
  async slotShares(projectId: string) {
    if (!db.projects.some(project => project.id === projectId)) throw new ApiError(404, 'NOT_FOUND', `找不到项目 ${projectId}`)
    return respond(projectSlotShares(slotSnapshot(), db.bots, projectId))
  },
  async deleteSpace(id: string) {
    await wait(200)
    db.spaces = db.spaces.filter((sp) => sp.id !== id)
  },
  async createProject(v: NewProject) {
    await wait(300)
    checkCoverageError('newProjectError')
    if (scenario === 'toastCopyLongText') throw new ApiError(400, 'INVALID', coverage.toastCopyLongText)
    const base = db.projects[0]
    const targetBranch = v.targetBranch.trim()
    const p = { ...structuredClone(base), id: v.id, name: v.name || v.id, repo: v.repo, targetBranch, targetPrev: undefined, targetChanged: undefined }
    repositoryBranches.set(p.id, targetBranch ? [targetBranch] : [])
    db.projects.push(p)
    return p
  },
  projectChecks: (projectId: string) =>
    respond<ProjectCheck[]>(injectSpaceCheck(projectId, injectSkeletonFailure(
      db.spaces
        .filter((sp) => sp.projects.includes(projectId))
        .map((sp) => {
          const cadora = projectId === 'cadora'
          const keys = cadora ? checkKeys : checkKeys.slice(0, 4)
          return {
            spaceId: sp.id, spaceName: sp.name, spaceState: sp.state, pending: false, waitedMs: 0, timeoutMs: 50_000,
            at: checkedAt.get(projectId) ?? firstCheckAt,
            items: keys.map(key => {
              const detail = cadora
                ? sp.id === 'demo-node-amber' ? cadoraCheckFailures[key] : undefined
                : key === 'gh' ? 'You are not logged into any GitHub hosts.' : undefined
              return { key, ok: !detail, detail }
            }),
          }
        }), skeletonScenario()), spaceCheckScenario()),
    ),
  async docsCheck(projectId: string) {
    if (projectId === 'cadora') checkCoverageError('setupDocsError')
    const k = db.knowledge[projectId]
    const direction = scenario !== 'setupDocsDisabled' && !!k?.docs.some((d) => d.group === 'direction')
    const proposal = k?.proposals.find((p) => p.path === '.cadora/direction.md' && p.source === 'pm')
    return respond<DocsCheck>({
      state: direction ? 'ok' : 'missing', target: db.projects.find((p) => p.id === projectId)?.targetBranch ?? 'main', at: Date.now(),
      claudeMd: false, direction, verifyRecipe: projectId === 'mist-tide', previewService: projectId === 'mist-tide', recipePath: '.cadora/recipes/verify.yaml',
      node: true, packageManager: 'npm', lockfile: 'package-lock.json',
      reads: ['package.json', 'package-lock.json', 'src/', 'README.md'], proposal: direction ? undefined : proposal && structuredClone(proposal),
    })
  },
  async draftDoc(projectId: string) {
    await wait(scenario === 'setupDocsDisabled' ? coverageDelays.setupDocsDisabled : 1500)
    const k = (db.knowledge[projectId] ??= { sha: '', at: Date.now(), docs: [], issues: [], proposals: [] })
    const name = db.projects.find((p) => p.id === projectId)?.name ?? projectId
    const content = `# ${name} 项目说明\n\n## 技术栈\n- Node.js，包管理：npm\n\n## 目录结构\n- \`src/\`\n\n## 常用命令\n- 安装依赖：\`npm ci\`\n- 本地运行：\`npm run dev\`\n\n## 待确认\n- 各目录具体放什么，需要你补充\n`
    const reason = '写到 .cadora/direction.md：技术栈、目录结构、常用命令。接入检查发现仓库里没有项目说明。'
    for (const old of k.proposals) if (old.path === '.cadora/direction.md' && old.state === 'open') old.state = 'rejected'
    db.inbox = db.inbox.filter((i) => !k.proposals.some((p) => p.id === i.proposalId && p.state !== 'open'))
    const p = { id: nextId('KP-'), projectId, path: '.cadora/direction.md', title: `${name} 项目说明`, kind: '方向', content, reason, source: 'pm' as const, state: 'open' as const, created: Date.now() }
    k.proposals.unshift(p)
    db.inbox.unshift({ id: `knowledge:${p.id}`, kind: 'knowledge', projectId, proposalId: p.id, title: `PM提议新方向：${p.title}`, detail: reason, at: Date.now(), actions: [{ id: 'reject', label: '不要' }, { id: 'view', label: '看内容' }, { id: 'approve', label: '写入', primary: true }] })
    notify()
    return structuredClone(p)
  },
  async recheck(projectId: string, spaceId?: string) {
    await wait(250)
    requestSpaceCheck(projectId, db.spaces.filter(sp => sp.projects.includes(projectId) && (!spaceId || sp.id === spaceId)).map(sp => sp.id))
    // This preview scenario simulates a first push discovered by the next workspace check.
    if (projectId === emptyRepository.id && new URLSearchParams(globalThis.location?.search).get('branch-picker') === 'first-push') {
      repositoryBranches.set(projectId, ['workbench/stable', 'workbench/preview', 'docs/initial'])
    }
    checkedAt.set(projectId, Date.now())
  },
  async assignSpace(projectId: string, spaceId: string) {
    await wait(150)
    const sp = db.spaces.find((x) => x.id === spaceId)
    if (sp && !sp.projects.includes(projectId)) sp.projects.push(projectId)
  },
  async unassignSpace(projectId: string, spaceId: string) {
    await wait(150)
    const sp = db.spaces.find((x) => x.id === spaceId)
    if (sp) sp.projects = sp.projects.filter((p) => p !== projectId)
  },
  async addBot(projectId: string, v: { role: Role; name: string; engine: string; engineSpaceId: string }) {
    await wait(200)
    const b: Bot = { id: nextId('bot'), projectId, role: v.role, name: v.name, ...engineFields(v.engine), engineBinding: mockEngineBinding(v.engine, v.engineSpaceId), status: 'idle', lastSeen: Date.now(), costToday: 0, enabled: true, avatar: { seed: seq, shape: 'round' } }
    db.bots.push(b)
    notify()
    return b
  },
  async saveAssist(engine: string) {
    await wait(200)
    const item = instances.find(i => i.key === engine)
    if (engine && !item) throw new ApiError(400, 'INVALID', '辅助模型只能选 API 引擎')
    if (item && !item.enabled) throw new ApiError(400, 'INVALID', `「${item.name}」已停用，请换一个 API 引擎`)
    assistEngine = engine
    return providerView()
  },

  async deleteBot(id: string) {
    await wait(600)
    const b = bot(id)
    if (!b || b.deleted) throw Object.assign(new Error(`bot ${id} not found`), { status: 404, code: 'NOT_FOUND' })
    if (b.role === 'pm') throw Object.assign(new Error('产品经理是项目自带的，不能删除'), { status: 400, code: 'INVALID' })
    const busy = activeBotTasks(id)
    if (busy.length) throw Object.assign(new Error(`${b.name}还有 ${busy.length} 个进行中的任务（${busy.join('、')}），任务结束后才能删除`), { status: 409, code: 'BOT_BUSY' })
    b.deleted = true
    notify()
  },
  async restoreBot(id: string) {
    await wait(200)
    const member = bot(id)
    if (!member) throw new ApiError(404, 'NOT_FOUND', '找不到这个智能体')
    member.deleted = false
    notify()
    return structuredClone(member)
  },
  async branches(projectId: string) {
    await wait(500)
    if (projectId === 'cadora') {
      checkCoverageError('selectControlsError', 404, 'NOT_FOUND')
      if (scenario === 'repositoryUnknown' || scenario === 'selectControlsUnknown') {
        return { target: 'dev', ...coverage.repositoryUnknown }
      }
      if (scenario === 'selectControlsLongText') {
        return { target: 'dev', branches: ['dev', coverage.selectControlsLongText], known: true }
      }
    }
    const p = db.projects.find((x) => x.id === projectId)
    const listed = repositoryBranches.get(projectId)
    return { target: p?.targetBranch ?? '', branches: listed ?? [], known: listed !== undefined }
  },
  async setTargetBranch(projectId: string, branch: string) {
    await wait(700)
    const p = db.projects.find((x) => x.id === projectId)
    if (!p) throw new ApiError(404, 'NOT_FOUND', '找不到这个项目')
    branch = branch.trim()
    if (branch && !repositoryBranches.get(projectId)?.includes(branch)) {
      throw new ApiError(400, 'BRANCH_NOT_FOUND', `仓库里没有找到「${branch}」。请检查分支名，或创建分支后重新检查仓库`)
    }
    if (branch === p.targetBranch) return structuredClone(p)
    for (const t of db.tasks) if (t.projectId === projectId && !t.targetBranch) t.targetBranch = p.targetBranch
    Object.assign(p, { targetPrev: p.targetBranch, targetChanged: Date.now(), targetBranch: branch })
    notify()
    return structuredClone(p)
  },

  async updateBot(id: string, patch: BotPatch) {
    await wait(scenario === 'avatarEditorDisabled' ? coverage.avatarEditorDisabled : 150)
    const member = bot(id)
    if (!member) throw new ApiError(404, 'NOT_FOUND', '找不到这个智能体')
    // Same rule as the server: PM talks through an API engine instance only.
    if (member.role === 'pm') {
      if (patch.engineKey !== undefined && !patch.engineKey.startsWith('api:')) throw new ApiError(400, 'INVALID', 'PM 只能用 API 引擎')
      if (patch.fallbackEngine && !patch.fallbackEngine.startsWith('api:')) throw new ApiError(400, 'INVALID', 'PM 的备用引擎只能是 API 引擎')
    }
    if (patch.fallbackEngine) engineFields(patch.fallbackEngine)
    const { engineSpaceId, ...fields } = patch
    Object.assign(member, fields.engineKey ? {
      ...fields,
      tiers: fields.tiers ?? (fields.engineKey === member.engineKey ? member.tiers : {}),
      ...engineFields(fields.engineKey),
      engineBinding: mockEngineBinding(fields.engineKey, engineSpaceId ?? member.engineBinding?.spaceId),
    } : fields)
    return structuredClone(member)
  },

  async reassignTask(taskId: string, botId: string, instanceId?: string) {
    await wait(150)
    const t = taskById(taskId)
    if (!t) throw new ApiError(404, 'NOT_FOUND', `task ${taskId} not found`)
    instanceId ||= instances.find(i => i.key === bot(botId)?.engineKey)?.key
    if (instanceId || t.instanceId) {
      const instanceName = instanceId ? engineFields(instanceId).engine : undefined
      Object.assign(t, { instanceId, instanceName, engineKey: instanceId ? 'api' : undefined })
      if (t.engineFailure) Object.assign(t, { engineFailure: undefined, parkedReason: undefined, quotaTarget: undefined, state: 'ready' })
    }
    if (botId === 'auto') t.botPinned = false
    else Object.assign(t, { botId, botPinned: true })
    const line = { id: nextId('g'), conversationId: 'group:' + t.projectId, author: 'user' as const, at: Date.now(), taskId, text: taskId + ' ' + assignmentLine(botId) + (instanceId ? '，请用' + t.instanceName + ' 执行。' : '') }
    push(botId === 'auto' ? { ...line, kind: 'text' } : { ...line, kind: 'text', to: botId })
    return structuredClone(t)
  },

  inboxItem: (id: string): InboxItem | undefined => db.inbox.find((i) => i.id === id),
}

/**
 * What happens after you tell PM about a bug or a feature: a compact progress line advances step by step,
 * then PM reports back here and hands the work out in the project group, where the bot answers.
 */
async function simulateRequest(pid: string, conversationId: string, text: string) {
  const pm = db.bots.find((b) => b.projectId === pid && b.role === 'pm')
  const dev = db.bots.find((b) => b.projectId === pid && b.role === 'dev' && b.status !== 'stuck') ?? db.bots.find((b) => b.projectId === pid && b.role === 'dev')
  const labels = ['理解你的需求', '查相关规范和历史决策', '拆解任务、写验收标准', '派工', '写回复']
  const progress: ProgressMessage = {
    id: nextId('p'),
    conversationId,
    author: 'pm',
    at: Date.now(),
    kind: 'progress',
    steps: labels.map((label, i) => ({ label, state: i === 0 ? 'active' : 'todo' })),
    done: false,
  }
  if (pm) setBot(pm.id, { status: 'working', activity: labels[0] })
  await wait(500)
  push(progress)
  // Steps up to 派工; the last one (写回复) stays active while the reply streams in below.
  for (let i = 1; i < labels.length; i++) {
    await wait(1300)
    const live = db.messages.find((m) => m.id === progress.id) as ProgressMessage
    live.steps = labels.map((label, j) => ({ label, state: j < i ? 'done' : j === i ? 'active' : 'todo' }))
    if (pm) setBot(pm.id, { activity: labels[Math.min(i, labels.length - 1)] })
    notify()
  }
  const taskId = nextId('T-')
  const title = text.length > 18 ? text.slice(0, 18) + '…' : text
  db.tasks.push({
    id: taskId,
    projectId: pid,
    kind: 'dev',
    title,
    state: 'contracting',
    botId: dev?.id,
    criteria: [
      { id: 'C1', text: `当用户按你描述的方式操作时，应不再出现「${title}」的问题`, autoGenerated: true },
      { id: 'C2', text: '当屏幕宽度为 375px 时，相关页面布局应保持正常', autoGenerated: true },
    ],
    deps: [],
    reworkCount: 0,
    updatedAt: Date.now(),
    flags: [],
  })
  notify()
  // Related open work in the project, named in the reply so the ids render as chips with state and bot.
  const related = db.tasks.filter((t) => t.projectId === pid && t.id !== taskId && t.botId && t.state !== 'done').slice(0, 2)
  const reply = [
    `好的，建了 ${taskId}，验收标准先按你的描述写了 2 条（标了「自动生成」，你可以改）。已派给 ${dev?.name}，进度在项目组里看。`,
    '',
    ...(related.length ? [`顺手看了下相关的任务：${related.map((t) => `${t.id}（${t.title}）`).join('、')}，和这次改动不冲突，可以并行。`, ''] : []),
    '接下来：',
    '',
    `1. ${dev?.name} 先在本地复现，确认问题范围`,
    '2. 交开工合约，列出要改的文件',
    '3. 改完附 375 和 768 两个宽度的截图交验收',
    '',
    `有新的情况我会在这里跟你说；想调整 ${taskId} 的验收标准，直接回复我就行。`,
  ].join('\n')
  const answer: TextMessage = { id: nextId('m'), conversationId, author: 'pm', at: Date.now(), kind: 'text', taskId, text: '' }
  await streamReply(answer, reply)
  const live = db.messages.find((m) => m.id === progress.id) as ProgressMessage
  live.steps = labels.map((label) => ({ label, state: 'done' }))
  live.done = true
  live.summary = `拆成 1 个任务 ${taskId}，写了 2 条验收标准，派给 ${dev?.name}`
  if (pm) setBot(pm.id, { status: 'idle', activity: undefined })
  notify()
  push({ id: nextId('g'), conversationId: `group:${pid}`, author: 'pm', at: Date.now(), kind: 'dispatch', to: dev?.id ?? '', taskId, title, note: `你刚在 PM 对话里说：「${text}」。先复现，再交开工合约。`, criteria: 2 })
  await wait(1800)
  if (dev) {
    setBot(dev.id, { status: 'working', activity: '正在复现问题', currentTaskId: taskId })
    push({ id: nextId('g'), conversationId: `group:${pid}`, author: `bot:${dev.id}`, at: Date.now(), kind: 'text', to: 'pm', taskId, text: '收到，先复现，10 分钟内交开工合约。' })
  }
}

// Same rule as flow.SkipDesign on the server: only while the dev task has not started and the design is open.
function skipDesignRule(dev: Task['state'], design: Task['state']): [boolean, string?] {
  if (dev === 'canceled') return [false, '任务已取消']
  if (dev === 'done') return [false, '任务已完成']
  if (dev === 'parked') return [false, '任务卡住了，先处理卡住的原因']
  if (dev !== 'triage' && dev !== 'ready') return [false, '已经开始开发，不能再跳过设计']
  if (design === 'done') return [false, '原型已经确认，设计已完成']
  if (design === 'canceled') return [false, '设计已取消']
  return [true]
}

function withGate(t: Task): Task {
  const canSkip = t.state === 'verifying' || (t.id === 'T-91016' && t.state === 'parked')
  t = { ...t, canSkip, skipReason: canSkip ? '' : '当前步骤不能跳过，请查看任务进度' }
  const dev = t.kind === 'dev' ? t : db.tasks.find((x) => x.kind === 'dev' && x.deps.includes(t.id))
  const design = t.kind === 'design' ? t : t.kind === 'dev' ? db.tasks.find((x) => x.kind === 'design' && t.deps.includes(x.id)) : undefined
  if ((t.kind !== 'dev' && t.kind !== 'design') || !dev || !design) {
    return t.designSkip ? { ...t, skipDesign: { designTask: t.designSkip.designTask, devTask: t.designSkip.devTask, allowed: false, reason: '已经跳过了设计' } } : t
  }
  const [allowed, reason] = skipDesignRule(dev.state, design.state)
  return { ...t, skipDesign: { designTask: design.id, devTask: dev.id, allowed, reason } }
}

function setTask(t: Task, state: Task['state'], reason?: string) {
  t.state = state
  t.updatedAt = Date.now()
  if (state === 'paused' || state === 'done' || state === 'canceled') {
    for (const run of db.runs) {
      if (run.taskId !== t.id || run.state !== 'running') continue
      run.state = state === 'done' ? 'succeeded' : 'canceled'
      run.endedAt = t.updatedAt
    }
  }
  if (state === 'canceled') {
    t.parkedReason = reason?.trim() || '用户主动取消'
    const parent = t.parentId && taskById(t.parentId)
    if (parent && parent.kind === 'parent' && parent.state !== 'canceled'
      && db.tasks.filter(child => child.parentId === parent.id).every(child => child.state === 'canceled')) {
      setTask(parent, 'done')
    }
  }
}

function projectQueue(projectId: string): QueueEntry[] {
  return db.tasks
    .filter((t) => t.projectId === projectId && isOpenTask(t))
    .sort(sortByQueue)
    .map((t, i) => ({
      id: t.id,
      title: t.title,
      state: t.state,
      kind: t.kind,
      priority: normalizePriority(t.priority),
      size: normalizeSize(t.size),
      queuePos: i + 1,
      queueRank: t.queueRank,
      queueWait: t.queueWait,
      queueReason: t.queueReason,
      waiting: t.waiting,
    }))
}

function addEvent(projectId: string, text: string) {
  push({ id: nextId('g'), conversationId: `group:${projectId}`, author: 'user', at: Date.now(), kind: 'event', text })
}

function lastOf(id: string): Message | undefined {
  return db.messages.filter((m) => m.conversationId === id).sort((a, b) => b.at - a.at)[0]
}

function nameOf(author: Message['author']): string {
  if (author === 'user') return '你'
  if (author === 'pm') return 'PM'
  if (author === 'inbox') return '收件箱'
  if (author.startsWith('bot:')) return bot(author.slice(4))?.name ?? ''
  return ''
}

function previewOf(m?: Message): string {
  if (!m) return ''
  const n = m.author === 'system' ? '' : nameOf(m.author)
  const who = n ? `${n}：` : ''
  switch (m.kind) {
    case 'text':
      return who + toPlainText(m.text)
    case 'event':
      return m.text
    case 'result':
      return who + m.headline
    case 'decision':
      return who + m.question
    case 'prototype':
      return `${who}原型第 ${m.version} 版`
    case 'dispatch_batch':
      return `${who}本批派工 · ${m.items.length} 个任务`
    case 'dispatch':
      return `${who}@${bot(m.reassignedTo ?? m.to)?.name ?? ''} ${m.taskId} 交给你`
    case 'investigation':
      return `${who}调查结论：${m.report.conclusion}`
    case 'progress':
      return who + (m.done ? m.summary ?? '' : (m.steps.find((s) => s.state === 'active')?.label ?? '') + '…')
  }
}

function buildConversations(): Conversation[] {
  const list: Conversation[] = []
  const inboxLast = lastOf('inbox')
  list.push({ id: 'inbox', kind: 'inbox', title: '收件箱', preview: inboxLast ? previewOf(inboxLast) : '', at: Math.max(inboxLast?.at ?? 0, ...db.inbox.map((i) => i.at)), unread: 0, pending: db.inbox.filter(i => !i.waiting).length })
  for (const p of db.projects) {
    const pmId = `pm:${p.id}`
    const pm = lastOf(pmId)
    const unread = pmUnread.get(pmId) ?? 0
    const g = lastOf(`group:${p.id}`)
    const pending = db.inbox.filter((i) => !i.waiting && i.projectId === p.id).length
    list.push({ id: pmId, kind: 'pm', projectId: p.id, title: p.name, preview: previewOf(pm), at: pm?.at ?? 0, unread, pending })
    list.push({ id: `group:${p.id}`, kind: 'group', projectId: p.id, title: p.name, preview: previewOf(g), at: g?.at ?? 0, unread: p.id === 'mist-tide' ? 5 : 0, pending: 0 })
  }
  return list
}

// A tiny push channel standing in for SSE: listeners invalidate queries when data changes in the background.
const listeners = new Set<(topics: string[]) => void>()
const mockRequestLog: string[] = []
function recordMockRequest(path: string) {
  mockRequestLog.push(path)
  ;(globalThis as typeof globalThis & { __cadoraMockRequests?: string[] }).__cadoraMockRequests = mockRequestLog
}
export function subscribe(fn: (topics: string[]) => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
function notify(topics: string[] = []) {
  listeners.forEach((fn) => fn(topics))
}
if (import.meta.env?.VITE_DATA === 'mock') {
  const hooks = globalThis as typeof globalThis & { __cadoraMockEmitTopics?: (topics: string[]) => void; __cadoraMockRequests?: string[] }
  hooks.__cadoraMockEmitTopics = notify
  hooks.__cadoraMockRequests = mockRequestLog
}

/** Placeholder screenshot for mock design cards: a phone or desktop sized SVG. */
function mockShotUrl(id: string): string {
  if (id === 'knowledge-expected' || id === 'knowledge-actual') {
    const expected = id === 'knowledge-expected'
    const labels = ['交付记录模板', '送审检查输出', '预览归档索引', ...(expected ? ['展开本组 5 条 ›'] : ['展区预览布局', '交接线索来源'])]
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="180"><rect width="420" height="180" fill="white"/><text x="16" y="24" font-weight="bold">交付指引 · 5</text>${labels.map((label, i) => `<text x="16" y="${54+i*27}" font-size="14" fill="${expected && i === 3 ? '#165bc1' : '#334155'}">${label}</text>`).join('')}</svg>`
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  }
  const m = /^mock-shot-(\d+)-(\d+)-(\d+)$/.exec(id)
  if (!m) return ''
  const wide = Number(m[3]) > 600
  const [w, h] = wide ? [1280, 800] : [375, 812]
  const hue = (Number(m[2]) * 57 + Number(m[1]) * 20) % 360
  const rows = Array.from({ length: wide ? 6 : 9 }, (_, i) => `<rect x="${wide ? 300 : 24}" y="${120 + i * (wide ? 100 : 76)}" width="${wide ? 900 : 327}" height="${wide ? 72 : 56}" rx="12" fill="hsl(${hue} 30% 92%)"/>`).join('')
  const side = wide ? `<rect x="0" y="0" width="260" height="${h}" fill="hsl(${hue} 25% 96%)"/>` : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fff"/>${side}<rect x="0" y="0" width="${w}" height="72" fill="hsl(${hue} 45% 55%)"/>${rows}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
