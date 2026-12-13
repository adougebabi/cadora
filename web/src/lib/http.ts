// Client for the control plane API (/api/v1). Same surface as the mock in src/mock/api.ts.
import type { Bot, BotQuota, Branches, ChatImage, Conversation, CustomEngine, EngineApi, EngineApiInput, EngineChoice, InboxItem, Me, Message, NewProject, Project, ProjectCheck, ProjectSettings, PrototypeInfo, ProviderInput, ProviderSettings, ProviderTest, QueueEntry, Role, Run, Space, Spend, StepSkip, Task, TextMessage, Verification, KnowledgeView, Memory, Proposal, DocsCheck, ProjectQuota, QuotaWindowKey } from './types'
import { clearSidebarCache } from './sidebar-cache'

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

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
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

const enc = encodeURIComponent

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
  overview: (id: string, signal: AbortSignal) =>
    call<import('./types').Overview>('GET', `/projects/${enc(id)}/overview`, undefined, signal),
  bots: (projectId: string) => call<Bot[]>('GET', `/projects/${enc(projectId)}/bots`),
  allBots: () => call<Bot[]>('GET', '/bots'),
  tasks: (projectId: string) => call<Task[]>('GET', `/projects/${enc(projectId)}/tasks`),
  queue: (projectId: string) => call<QueueEntry[]>('GET', `/projects/${enc(projectId)}/queue`),
  moveTask: (taskId: string, input: { position?: number; top?: boolean }) =>
    call<QueueEntry[]>('POST', `/tasks/${enc(taskId)}/move`, input),
  taskLabelChoices: (projectId: string) => call<{ presets: string[]; custom: string[] }>('GET', `/projects/${enc(projectId)}/labels`),
  saveTaskLabels: (id: string, labels: string[]) => call<Task>('PATCH', `/tasks/${enc(id)}`, { labels }),
  task: (id: string) => call<Task | null>('GET', `/tasks/${enc(id)}`),
  runs: (taskId: string) => call<Run[]>('GET', `/tasks/${enc(taskId)}/runs`),
  taskUsage: (taskId: string) => call<import('./types').TaskUsage>('GET', `/tasks/${enc(taskId)}/usage`),
  verification: (taskId: string) => call<Verification>('GET', `/tasks/${enc(taskId)}/verification`),
  artifactUrl: (id: string) => `/api/v1/artifacts/${enc(id)}`,
  spaces: () => call<Space[]>('GET', '/spaces'),
  inbox: () => call<InboxItem[]>('GET', '/inbox'),
  messages: (conversationId: string) => call<Message[]>('GET', `/conversations/${enc(conversationId)}/messages`),
  conversations: () => call<Conversation[]>('GET', '/conversations'),
  /** Prototypes are served by the control plane into a sandboxed iframe. */
  prototype: async (id: string) => ({ url: `/api/v1/prototypes/${enc(id)}/view` }) as { url?: string; html?: string },

  send: (conversationId: string, text: string, to?: string, images?: string[]) =>
    call<TextMessage>('POST', `/conversations/${enc(conversationId)}/messages`, { text, ...(to ? { to } : {}), ...(images?.length ? { images } : {}) }),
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
  act: (taskId: string, action: string) => call<Task>('POST', `/tasks/${enc(taskId)}/actions/${enc(action)}`),
  decide: (decisionId: string, optionId: string) => call<{ stepSkip?: StepSkip }>('POST', `/decisions/${enc(decisionId)}/choose`, { option: optionId }),
  resolveInbox: (id: string) => call('POST', `/inbox/${enc(id)}/dismiss`),
  saveSettings: (projectId: string, patch: Partial<ProjectSettings>) => call('PATCH', `/projects/${enc(projectId)}/settings`, patch),
  provider: () => call<ProviderSettings>('GET', '/provider'),
  createProject: (v: NewProject) => call<Project>('POST', '/projects', v),
  projectChecks: (projectId: string) => call<ProjectCheck[]>('GET', `/projects/${enc(projectId)}/checks`),
  recheck: (projectId: string) => call('POST', `/projects/${enc(projectId)}/checks`),
  docsCheck: (projectId: string) => call<DocsCheck>('GET', `/projects/${enc(projectId)}/docs`),
  draftDoc: (projectId: string) => call<Proposal>('POST', `/projects/${enc(projectId)}/docs/draft`),
  assignSpace: (projectId: string, spaceId: string) => call('PUT', `/projects/${enc(projectId)}/spaces/${enc(spaceId)}`),
  unassignSpace: (projectId: string, spaceId: string) => call('DELETE', `/projects/${enc(projectId)}/spaces/${enc(spaceId)}`),
  addBot: (projectId: string, v: { role: Exclude<Role, 'pm'>; name: string; engine: string }) => call<Bot>('POST', `/projects/${enc(projectId)}/bots`, v),
  engines: () => call<EngineChoice[]>('GET', '/engines'),
  saveEngine: (v: CustomEngine) => call<CustomEngine>('PUT', `/engines/${enc(v.key)}`, v),
  deleteEngine: (key: string) => call('DELETE', `/engines/${enc(key)}`),
  saveEngineApi: (key: string, v: EngineApiInput) => call<EngineApi>('PUT', `/engines/${enc(key)}/api`, v),
  setTaskEngineMode: (taskId: string, mode: 'api' | 'cli') => call<void>('POST', `/tasks/${enc(taskId)}/engine-mode`, { mode }),
  deleteSpace: (id: string) => call('DELETE', `/spaces/${enc(id)}`),
  resetQuota: (id: string, engine: string, cancelId?: number) => call<void>('POST', `/spaces/${enc(id)}/quota-reset`, { engine, cancelId }),
  cleanupSpace: (id: string) => call<{ freedBytes: number | null }>('POST', `/spaces/${enc(id)}/cleanup`),
  setSlots: (id: string, slots: number) => call<Space>('PATCH', `/spaces/${enc(id)}`, { slots }),
  saveProvider: (v: ProviderInput) => call<ProviderSettings>('PUT', '/provider', v),
  testProvider: (v: ProviderInput, target?: 'assist') => call<ProviderTest>('POST', target ? `/provider/test?target=${target}` : '/provider/test', v),
  deleteBot: (id: string) => call('DELETE', `/bots/${enc(id)}`),
  restoreBot: (id: string) => call<Bot>('POST', `/bots/${enc(id)}/restore`),
  branches: (projectId: string) => call<Branches>('GET', `/projects/${enc(projectId)}/branches`),
  setTargetBranch: (projectId: string, branch: string) => call<Project>('PUT', `/projects/${enc(projectId)}/target-branch`, { branch }),
  updateBot: (id: string, patch: Partial<Pick<Bot, 'name' | 'avatar' | 'enabled' | 'fallbackEngine' | 'engineKey' | 'levels'>>) => call('PATCH', `/bots/${enc(id)}`, patch),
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
  feedback: (taskId: string, text: string) => call<Task>('POST', `/tasks/${enc(taskId)}/feedback`, { text }),
  createInvite: () => call<{ code: string; command: string; manual?: string }>('POST', '/spaces/invites'),
  /** Reassign to a bot (kept there), or 'auto' to hand it to the bot pool. */
  reassignTask: (taskId: string, botId: string) => call<Task>('PATCH', `/tasks/${enc(taskId)}`, { botId }),
  createTask: (projectId: string, v: { title: string; brief: string; bot: string }) => call<Task>('POST', `/projects/${enc(projectId)}/tasks`, v),
  runLog: (runId: string) => call<{ lines: string[] }>('GET', `/runs/${enc(runId)}/log`),
  cancelRun: (runId: string) => call('POST', `/runs/${enc(runId)}/cancel`),

  /**
   * Server-sent change notifications; returns a function that closes the stream.
   * The stream reconnects by itself, also after the browser gave up on it (a proxy answered 502 once,
   * the phone slept), and treats a stream with no ping for a while as dead. After every reconnect it
   * reports `[]` so everything is refetched: changes sent while it was down are not replayed.
   * `onLive` tells whether notifications are currently arriving, so pages can poll while they are not.
   */
  subscribe(onChange: (topics: string[]) => void, onLive?: (live: boolean) => void) {
    return liveStream('/api/v1/events', onChange, onLive)
  },

}

/** Server pings every 25s; a stream silent for longer than this is treated as dead and reopened. */
const STREAM_STALE_MS = 60_000

function liveStream(url: string, onChange: (topics: string[]) => void, onLive?: (live: boolean) => void) {
  let es: EventSource | null = null
  let closed = false
  let opened = false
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
    retry = setTimeout(open, Math.min(30_000, 1_000 * 2 ** Math.min(failures - 1, 5)))
  }
  const watchdog = setInterval(() => {
    if (!closed && Date.now() - lastSeen > STREAM_STALE_MS) {
      setLive(false)
      open()
    }
  }, 15_000)
  const onVisible = () => {
    if (document.hidden || closed) return
    // Back from the background: the stream may have died silently while the page was frozen.
    if (!es || es.readyState !== EventSource.OPEN || Date.now() - lastSeen > STREAM_STALE_MS) open()
    else onChange([])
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
