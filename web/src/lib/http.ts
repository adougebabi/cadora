// Client for the control plane API (/api/v1). Same surface as the mock in src/mock/api.ts.
import type { ApiInstance, ApiInstanceInput, ApiInstanceTest, EffortChoices, Bot, BotPatch, BotQuota, Branches, ChatImage, Conversation, CustomEngine, EngineApi, EngineApiInput, EngineChoice, InboxItem, Me, MentionCandidate, Message, NewProject, PlanRewriteFeedback, Project, ProjectCheck, ProjectSettings, PrototypeInfo, CadoraIssuesResponse, CadoraIssueRetryResponse, CadoraIssueSettings, CadoraIssueTestResponse, ProviderSettings, ProjectSlotShares, QueueEntry, Role, Run, SlotOverride, SlotOverrideInput, SlotPolicy, Space, Spend, StepSkip, Task, TextMessage, Verification, KnowledgeView, Memory, Proposal, DocsCheck, ProjectQuota, QuotaWindowKey, Rejection, RejectNote } from './types'
import { apiInstanceKeyOf } from './types'
import type { GlobalTiers } from './model-tiers'
import type { AutomationInput, AutomationItem, AutomationListResponse, CreateAutomationInput } from './types'
import { clearSidebarCache } from './sidebar-cache'
import { backoffDelay, dedupe, markInFlightStale } from './request'
import { subscribeShared } from './events'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

let csrf = ''

async function send<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    signal,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' && csrf ? { 'X-CSRF-Token': csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) {
    const e = data?.error ?? {}
    throw new ApiError(res.status, e.code ?? 'HTTP', e.message ?? res.statusText)
  }
  return data as T
}

/** Reads share one request per path while it is in flight (T-90); a finished write makes in-flight reads refetch. */
function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (method === 'GET') return dedupe(`GET ${path}`, (shared) => send<T>(method, path, body, shared), signal)
  return send<T>(method, path, body, signal).finally(markInFlightStale)
}

const enc = encodeURIComponent

// API engine instances (T-266/T-269): the server names a task's instance by number (apiInstanceId / apiInstance)
// and an instance's limits by its engine account ("API 引擎#3"); the pages key both by "api:<id>".
type WireTask = Task & { apiInstanceId?: number; apiInstance?: string }
function fromWireTask<T extends WireTask | null>(t: T): T {
  if (!t) return t
  const { apiInstanceId, apiInstance, ...rest } = t
  const quotaTarget = rest.quotaTarget && { ...rest.quotaTarget, instanceId: rest.quotaTarget.instanceId ?? apiInstanceKeyOf(rest.quotaTarget.name) }
  return { ...rest, quotaTarget, runBotId: rest.runBotId || undefined, runKind: rest.runKind || undefined, instanceId: apiInstanceId ? 'api:' + apiInstanceId : undefined, instanceName: apiInstanceId ? apiInstance || undefined : undefined } as T
}
const fromWireSpace = (space: Space): Space => ({
  ...space, engines: space.engines.map(e => ({ ...e, instanceId: e.instanceId ?? apiInstanceKeyOf(e.name) })),
})
/** "api:3" → 3; undefined for anything else. */
const instanceNumber = (key?: string) => key?.startsWith('api:') ? Number(key.slice(4)) || undefined : undefined

export const httpApi = {
  async me(): Promise<Me> {
    const me = await call<Me>('GET', '/me')
    csrf = me.csrf
    return me
  },
  async login(user: string, password: string): Promise<Me> {
    const me = await call<Me>('POST', '/login', { user, password })
    csrf = me.csrf
    return me
  },
  async logout() {
    clearSidebarCache()
    return call('POST', '/logout')
  },

  projects: () => call<Project[]>('GET', '/projects'),
  project: (id: string) => call<Project | null>('GET', `/projects/${enc(id)}`),
  automations: (projectId: string, signal?: AbortSignal) =>
    call<AutomationListResponse>('GET', `/projects/${enc(projectId)}/automations`, undefined, signal),
  createAutomation: (projectId: string, input: CreateAutomationInput) =>
    call<AutomationItem>('POST', `/projects/${enc(projectId)}/automations`, input),
  updateAutomation: (projectId: string, id: string, input: Partial<AutomationInput>) =>
    call<AutomationItem>('PATCH', `/projects/${enc(projectId)}/automations/${enc(id)}`, input),
  deleteAutomation: async (projectId: string, id: string) => {
    await call<null>('DELETE', `/projects/${enc(projectId)}/automations/${enc(id)}`)
  },
  overview: (id: string, signal: AbortSignal) =>
    call<import('./types').Overview>('GET', `/projects/${enc(id)}/overview`, undefined, signal),
  bots: (projectId: string) => call<Bot[]>('GET', `/projects/${enc(projectId)}/bots`),
  mentionCandidates: (projectId: string) => call<MentionCandidate[]>('GET', `/projects/${enc(projectId)}/mention-candidates`),
  allBots: () => call<Bot[]>('GET', '/bots'),
  botDetail: (id: string, signal: AbortSignal) => call<Bot & { activeTaskIds: string[] }>('GET', `/bots/${enc(id)}`, undefined, signal),
  tasks: (projectId: string) => call<WireTask[]>('GET', `/projects/${enc(projectId)}/tasks`).then(list => list.map(fromWireTask)),
  queue: (projectId: string) => call<QueueEntry[]>('GET', `/projects/${enc(projectId)}/queue`),
  moveTask: (taskId: string, input: { position?: number; top?: boolean }) =>
    call<QueueEntry[]>('POST', `/tasks/${enc(taskId)}/move`, input),
  taskLabelChoices: (projectId: string) => call<{ presets: string[]; custom: string[] }>('GET', `/projects/${enc(projectId)}/labels`),
  saveTaskLabels: (id: string, labels: string[]) => call<Task>('PATCH', `/tasks/${enc(id)}`, { labels }),
  task: (id: string) => call<WireTask | null>('GET', `/tasks/${enc(id)}`).then(fromWireTask),
  runs: (taskId: string) => call<Run[]>('GET', `/tasks/${enc(taskId)}/runs`),
  taskUsage: (taskId: string) => call<import('./types').TaskUsage>('GET', `/tasks/${enc(taskId)}/usage`),
  verification: (taskId: string) => call<Verification>('GET', `/tasks/${enc(taskId)}/verification`),
  artifactUrl: (id: string) => `/api/v1/artifacts/${enc(id)}`,
  spaces: () => call<Space[]>('GET', '/spaces').then(list => list.map(fromWireSpace)),
  inbox: () => call<InboxItem[]>('GET', '/inbox'),
  messages: (conversationId: string) => call<Message[]>('GET', `/conversations/${enc(conversationId)}/messages`),
  /** Prototype history uses the cursor returned in the response headers. */
  async messagePage(conversationId: string, before: string, signal: AbortSignal) {
    const query = before ? '?before=' + enc(before) : ''
    const response = await fetch(`/api/v1/conversations/${enc(conversationId)}/messages${query}`, { signal })
    if (!response.ok) throw new Error('无法加载历史版本')
    return { messages: await response.json() as Message[], nextBefore: response.headers.get('X-Next-Before') ?? '' }
  },
  conversations: () => call<Conversation[]>('GET', '/conversations'),
  /** Prototypes are served by the control plane into a sandboxed iframe. */
  prototype: async (id: string) => ({ url: `/api/v1/prototypes/${enc(id)}/view` }) as { url?: string; html?: string },

  retryReply: (conversationId: string, replyId: string) =>
    call<{ messageId: string }>('POST', `/conversations/${enc(conversationId)}/messages/${enc(replyId)}/retry`, {}),
  send: (conversationId: string, text: string, to?: string, images?: string[], replyToMessageId?: string, intent?: 'mention') =>
    call<TextMessage>('POST', `/conversations/${enc(conversationId)}/messages`, {
      text, ...(to ? { to } : {}), ...(images?.length ? { images } : {}), ...(replyToMessageId ? { replyToMessageId } : {}), ...(intent ? { intent } : {}),
    }),
  /** Uploads one image as its own object; the message later refers to it by id. */
  async uploadImage(conversationId: string, file: File): Promise<ChatImage> {
    const res = await fetch(`/api/v1/conversations/${enc(conversationId)}/images`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': enc(file.name), ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
      body: file,
    })
    const text = await res.text()
    let data: { error?: { code?: string; message?: string } } | null = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      /* a proxy error page: fall through to the status text */
    }
    if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'HTTP', data?.error?.message ?? res.statusText)
    return data as unknown as ChatImage
  },
  imageUrl: (id: string, download = false) => `/api/v1/images/${enc(id)}${download ? '?download=1' : ''}`,
  markRead: (conversationId: string) => call('POST', `/conversations/${enc(conversationId)}/read`),
  act: (taskId: string, action: string, reason?: string, acceptanceRun?: string, planVersion?: number) =>
    call<Task>('POST', `/tasks/${enc(taskId)}/actions/${enc(action)}${planVersion ? `?planVersion=${planVersion}` : acceptanceRun ? `?acceptanceRun=${enc(acceptanceRun)}` : ''}`, reason ? { reason } : undefined),
  decide: (decisionId: string, optionId: string) => call<{ stepSkip?: StepSkip }>('POST', `/decisions/${enc(decisionId)}/choose`, { option: optionId }),
  resolveInbox: (id: string) => call('POST', `/inbox/${enc(id)}/dismiss`),
  markInboxRead: (ids: string[]) => call('POST', '/inbox/read', { ids }),
  saveSettings: (projectId: string, patch: Partial<ProjectSettings>) => call('PATCH', `/projects/${enc(projectId)}/settings`, patch),
  cadoraIssues: (projectId: string) => call<CadoraIssuesResponse>('GET', `/projects/${enc(projectId)}/cadora-issues`),
  retryCadoraIssue: (projectId: string, id: string) => call<CadoraIssueRetryResponse>('POST', `/projects/${enc(projectId)}/cadora-issues/${enc(id)}/retry`, {}),
  syncCadoraIssues: (projectId: string) => call<CadoraIssuesResponse>('POST', `/projects/${enc(projectId)}/cadora-issues/sync`, {}),
  deleteCadoraIssue: async (projectId: string, id: string) => {
    await call<null>('DELETE', `/projects/${enc(projectId)}/cadora-issues/${enc(id)}`)
  },
  cadoraIssueSettings: (signal?: AbortSignal) => call<CadoraIssueSettings>('GET', '/settings/cadora-issues', undefined, signal),
  connectCadoraGitHub: () => call<CadoraIssueSettings>('POST', '/settings/cadora-issues/github/connect', {}),
  cancelCadoraGitHubConnect: () => call<CadoraIssueSettings>('DELETE', '/settings/cadora-issues/github/connect'),
  disconnectCadoraGitHub: () => call<CadoraIssueSettings>('DELETE', '/settings/cadora-issues/github'),
  testCadoraIssueSettings: () => call<CadoraIssueTestResponse>('POST', '/settings/cadora-issues/test', {}),
  provider: () => call<ProviderSettings>('GET', '/provider'),
  modelTiers: () => call<GlobalTiers>('GET', '/model-tiers'),
  saveModelTiers: (tiers: GlobalTiers) => call<GlobalTiers>('PUT', '/model-tiers', tiers),
  createProject: (v: NewProject) => call<Project>('POST', '/projects', v),
  projectChecks: (projectId: string) => call<ProjectCheck[]>('GET', `/projects/${enc(projectId)}/checks`, undefined, AbortSignal.timeout(10_000)),
  /** Every space of the project, or only spaceId. */
  recheck: (projectId: string, spaceId?: string) =>
    call('POST', `/projects/${enc(projectId)}/checks${spaceId ? `?space=${enc(spaceId)}` : ''}`, undefined, AbortSignal.timeout(10_000)),
  docsCheck: (projectId: string) => call<DocsCheck>('GET', `/projects/${enc(projectId)}/docs`),
  draftDoc: (projectId: string) => call<Proposal>('POST', `/projects/${enc(projectId)}/docs/draft`),
  assignSpace: (projectId: string, spaceId: string) => call('PUT', `/projects/${enc(projectId)}/spaces/${enc(spaceId)}`),
  unassignSpace: (projectId: string, spaceId: string) => call('DELETE', `/projects/${enc(projectId)}/spaces/${enc(spaceId)}`),
  addBot: (projectId: string, v: { role: Role; name: string; engine: string; engineSpaceId: string }) => call<Bot>('POST', `/projects/${enc(projectId)}/bots`, v),
  engines: () => call<EngineChoice[]>('GET', '/engines'),
  saveEngine: (v: CustomEngine) => call<CustomEngine>('PUT', `/engines/${enc(v.key)}`, v),
  deleteEngine: (key: string) => call('DELETE', `/engines/${enc(key)}`),
  saveEngineApi: (key: string, v: EngineApiInput) => call<EngineApi>('PUT', `/engines/${enc(key)}/api`, v),
  apiEngines: () => call<ApiInstance[]>('GET', '/api-engines'),
  createApiEngine: (v: ApiInstanceInput) => call<ApiInstance>('POST', '/api-engines', v),
  updateApiEngine: (id: number, v: ApiInstanceInput) => call<ApiInstance>('PATCH', `/api-engines/${id}`, v),
  setApiEngineEnabled: (id: number, enabled: boolean) => call<ApiInstance>('POST', `/api-engines/${id}/enabled`, { enabled }),
  deleteApiEngine: (id: number) => call<void>('DELETE', `/api-engines/${id}`),
  testApiEngine: (id: number) => call<ApiInstanceTest>('POST', `/api-engines/${id}/test`),
  apiEngineEfforts: (model: string) => call<EffortChoices>('GET', `/api-engines/efforts?model=${encodeURIComponent(model)}`),

  deleteSpace: (id: string) => call('DELETE', `/spaces/${enc(id)}`),
  // An instance is lifted on its engine account ("api:3" → "API 引擎#3").
  resetQuota: (id: string, engine: string) => call<void>('POST', `/spaces/${enc(id)}/quota-reset`, { engine: instanceNumber(engine) ? 'API 引擎#' + instanceNumber(engine) : engine }),
  cleanupSpace: (id: string) => call<{ freedBytes: number | null }>('POST', `/spaces/${enc(id)}/cleanup`),
  setSlots: (id: string, slots: number) => call<Space>('PATCH', `/spaces/${enc(id)}`, { slots }),
  setHeavyRuns: (id: string, heavyRuns: number) => call<Space>('PATCH', `/spaces/${enc(id)}`, { heavyRuns }),
  slotPolicy: () => call<SlotPolicy>('GET', '/slot-policy'),
  setSlotPolicy: (projectFair: boolean) => call<SlotPolicy>('PATCH', '/slot-policy', { projectFair }),
  createSlotOverride: (v: SlotOverrideInput) => call<SlotOverride>('POST', '/slot-overrides', v),
  deleteSlotOverride: (id: number) => call<void>('DELETE', `/slot-overrides/${id}`),
  slotShares: (projectId: string) => call<ProjectSlotShares>('GET', `/projects/${enc(projectId)}/slot-shares`),
  saveAssist: (engine: string) => call<ProviderSettings>('PUT', '/provider/assist', { engine }),
  deleteBot: (id: string) => call('DELETE', `/bots/${enc(id)}`),
  restoreBot: (id: string) => call<Bot>('POST', `/bots/${enc(id)}/restore`),
  branches: (projectId: string) => call<Branches>('GET', `/projects/${enc(projectId)}/branches`),
  setTargetBranch: (projectId: string, branch: string) => call<Project>('PUT', `/projects/${enc(projectId)}/target-branch`, { branch }),
  updateBot: (id: string, patch: BotPatch) => call<Bot>('PATCH', `/bots/${enc(id)}`, patch),
  spend: (projectId: string) => call<Spend>('GET', `/projects/${enc(projectId)}/spend`),
  botQuota: (botId: string, window: QuotaWindowKey, signal?: AbortSignal) =>
    call<BotQuota>('GET', `/bots/${enc(botId)}/quota?window=${enc(window)}`, undefined, signal),
  projectQuota: (projectId: string, window: QuotaWindowKey, signal?: AbortSignal) =>
    call<ProjectQuota>('GET', `/projects/${enc(projectId)}/quota?window=${enc(window)}`, undefined, signal),
  knowledge: (projectId: string) => call<KnowledgeView>('GET', `/projects/${enc(projectId)}/knowledge`),
  writeKnowledge: (projectId: string, path: string, content: string) => call<Proposal>('POST', `/projects/${enc(projectId)}/knowledge`, { path, content }),
  reviewProposal: (id: string, verdict: 'approve' | 'reject') => call<Proposal>('POST', `/proposals/${enc(id)}/${verdict}`),
  memories: (projectId: string) => call<Memory[]>('GET', `/projects/${enc(projectId)}/memories`),
  setMemory: (projectId: string, id: string, state: 'active' | 'deleted') => call<{ ok: boolean }>('PATCH', `/projects/${enc(projectId)}/memories/${enc(id)}`, { state }),

  prototypeInfo: (id: string) => call<PrototypeInfo>('GET', `/prototypes/${enc(id)}`),
  feedback: (taskId: string, text: string, images?: string[], plan?: PlanRewriteFeedback) => call<Task>('POST', `/tasks/${enc(taskId)}/feedback`, { text, images, ...plan }),
  savePlanAnswers: (taskId: string, plan: PlanRewriteFeedback) => call<Task>('PUT', `/tasks/${enc(taskId)}/plan-answers`, plan),
  rejections: (taskId: string) => call<Rejection[]>('GET', `/tasks/${enc(taskId)}/rejections`),
  reject: (taskId: string, notes: RejectNote[]) => call<Task>('POST', `/tasks/${enc(taskId)}/reject`, { notes }),
  rejectWithPMReview: (taskId: string) => call<Task>('POST', `/tasks/${enc(taskId)}/reject-with-pm-review`),
  createInvite: () => call<{ code: string; command: string; manual?: string }>('POST', '/spaces/invites'),
  /** Reassign to a bot (kept there), or 'auto' to hand it to the bot pool. */
  reassignTask: (taskId: string, botId: string, instanceId?: string) => call<WireTask>('PATCH', `/tasks/${enc(taskId)}`,
    { botId, ...(botId !== 'auto' && instanceNumber(instanceId) ? { apiInstanceId: instanceNumber(instanceId) } : {}) }).then(fromWireTask),
  createTask: (projectId: string, { instanceId, ...v }: { title: string; brief: string; bot: string; instanceId?: string }) =>
    call<WireTask>('POST', `/projects/${enc(projectId)}/tasks`, { ...v, ...(instanceNumber(instanceId) ? { apiInstanceId: instanceNumber(instanceId) } : {}) }).then(fromWireTask),
  runLog: (runId: string) => call<{ lines: string[] }>('GET', `/runs/${enc(runId)}/log`),
  cancelRun: (runId: string) => call('POST', `/runs/${enc(runId)}/cancel`),

  /**
   * Server-sent change notifications; returns a function that closes the stream.
   * The stream reconnects by itself, also after the browser gave up on it (a proxy answered 502 once,
   * the phone slept), and treats a stream with no ping for a while as dead. After every reconnect it
   * reports `[]` so everything is refetched: changes sent while it was down are not replayed.
   * `onLive` tells whether notifications are currently arriving, so pages can poll while they are not.
   * Only one tab holds the stream; the others get its notifications over a BroadcastChannel (T-90).
   */
  subscribe(onChange: (topics: string[]) => void, onLive?: (live: boolean) => void) {
    return subscribeShared((change, live, opts) => liveStream('/api/v1/events', change, live, opts), onChange, onLive)
  },

}

/** Server pings every 25s; a stream silent for longer than this is treated as dead and reopened. */
const STREAM_STALE_MS = 60_000

function liveStream(url: string, onChange: (topics: string[]) => void, onLive?: (live: boolean) => void, opts?: { resyncOnFirstOpen?: boolean }) {
  let es: EventSource | null = null
  let closed = false
  // A tab taking the stream over from another one missed what was sent in between: refetch on its first open too.
  let opened = !!opts?.resyncOnFirstOpen
  let live = false
  let lastSeen = 0
  let failures = 0
  let retry: ReturnType<typeof setTimeout> | undefined

  const setLive = (v: boolean) => {
    if (v !== live) {
      live = v
      onLive?.(v)
    }
  }
  const seen = () => {
    lastSeen = Date.now()
    failures = 0
    setLive(true)
  }
  const open = () => {
    clearTimeout(retry)
    retry = undefined
    es?.close()
    if (closed) return
    lastSeen = Date.now()
    const s = new EventSource(url)
    es = s
    s.addEventListener('open', () => {
      seen()
      // Everything sent while the stream was down is lost: refetch once it is back.
      if (opened) onChange([])
      opened = true
    })
    s.addEventListener('ping', seen)
    s.addEventListener('change', (e) => {
      seen()
      try {
        onChange(JSON.parse((e as MessageEvent).data))
      } catch {
        onChange([])
      }
    })
    s.addEventListener('error', () => {
      setLive(false)
      // CONNECTING: the browser retries by itself. CLOSED: it gave up for good, so retry ourselves.
      if (s.readyState === EventSource.CLOSED && es === s) reopenLater()
    })
  }
  const reopenLater = () => {
    if (closed || retry) return
    failures++
    retry = setTimeout(open, backoffDelay(failures - 1))
  }
  const watchdog = setInterval(() => {
    if (!closed && Date.now() - lastSeen > STREAM_STALE_MS) {
      setLive(false)
      open()
    }
  }, 15_000)
  const onVisible = () => {
    if (document.hidden || closed) return
    // Back from the background: the stream may have died silently while the page was frozen. Reopening refetches
    // everything once it is back; a stream that stayed open missed nothing, so nothing is refetched.
    if (!es || es.readyState !== EventSource.OPEN || Date.now() - lastSeen > STREAM_STALE_MS) open()
  }
  const onOnline = () => !closed && open()
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)
  open()
  return () => {
    closed = true
    clearTimeout(retry)
    clearInterval(watchdog)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
    es?.close()
    setLive(false)
  }
}
