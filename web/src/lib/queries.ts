import { useCallback, useContext, useEffect, useMemo } from 'react'
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api, isMock } from './backend'
import { toast } from 'sonner'
import { ApiError } from './http'
import { OverviewContext, OVERVIEW_KEY, overviewKey, useOverviewSegment, type OverviewSnapshot } from './overview'
import { applyMoveToTasks, projectActivity, mergeQueuePositions } from './queue'
import {
  clearSidebarCache,
  readCachedBots,
  readCachedConversations,
  readCachedRunningCounts,
  writeSidebarCache,
  writeSidebarRunningCounts,
  type SidebarCacheScope,
} from './sidebar-cache'
import { actionLines, assignmentLine, withActionEcho } from '@/store/action-echo'
import { EMPTY_OUTBOX, mergeMessages, retryOptimistic, sendOptimistic, useOutbox } from '@/store/outbox'
import type { Bot, ChatImage, CustomEngine, EngineApiInput, Me, Message, NewProject, Project, ProjectSettings, ProviderInput, QuotaWindowKey, Role, StepSkip, Task } from './types'
import { useLive } from './live'

function getSidebarScope(qc: QueryClient): SidebarCacheScope | null {
  const me = qc.getQueryData<Me>(['me'])
  if (!me?.user) return null
  return { user: me.user, appVersion: me.version ?? '', mode: isMock ? 'mock' : 'real' }
}

export const useProjects = (enabled = true) => useQuery({ queryKey: ['projects'], queryFn: api.projects, enabled })
export const useProject = (id: string) => useQuery({ queryKey: ['project', id], queryFn: () => api.project(id) })
/** A project's bots, deleted ones included (marked), for showing who did past work. */
export const useBots = (projectId: string, pollMs?: number) =>
  useQuery({ queryKey: ['bots', projectId], queryFn: () => api.bots(projectId), refetchInterval: pollMs ?? false })
const onTeam = (list: Bot[]) => list.filter((b) => !b.deleted)
/** A project's team: the bots that are not deleted. */
export const useTeam = (projectId: string) => useQuery({ queryKey: ['bots', projectId], queryFn: () => api.bots(projectId), select: onTeam })
export const useBranches = (projectId: string, enabled: boolean) =>
  useQuery({ queryKey: ['branches', projectId], queryFn: () => api.branches(projectId), enabled, staleTime: 0 })
export function useDeleteBot() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: string) => api.deleteBot(id), onSettled: done })
}
export function useRestoreBot() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: string) => api.restoreBot(id), onSuccess: done })
}
export function useSetTargetBranch(projectId: string) {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (branch: string) => api.setTargetBranch(projectId, branch), onSuccess: done })
}
export function useAllBots(enabled = true) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: ['bots'],
    queryFn: async () => {
      const data = await api.allBots()
      const scope = getSidebarScope(qc)
      if (scope) writeSidebarCache(scope, { bots: data })
      return data
    },
    initialData: () => {
      const scope = getSidebarScope(qc)
      return scope ? readCachedBots(scope) : undefined
    },
    initialDataUpdatedAt: 0,
    enabled,
  })
}

const taskQuery = (projectId: string) => ({ queryKey: ['tasks', projectId], queryFn: () => api.tasks(projectId) })

export function useTasks(projectId: string) {
  const segment = useOverviewSegment('tasks', projectId)
  const standalone = useQuery({ ...taskQuery(projectId), enabled: !segment })
  return segment ?? standalone
}
export const useTaskLabelChoices = (projectId: string, enabled: boolean) =>
  useQuery({ queryKey: ['taskLabelChoices', projectId], queryFn: () => api.taskLabelChoices(projectId), enabled })

export function useSaveTaskLabels(projectId: string, taskId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (labels: string[]) => api.saveTaskLabels(taskId, labels),
    onSuccess: (task) => {
      qc.setQueryData<Task>(['task', taskId], (current) => current ? { ...current, labels: task.labels } : task)
      const relabel = (list: Task[]) => list.map((item) => item.id === taskId ? { ...item, labels: task.labels } : item)
      qc.setQueryData<Task[]>(['tasks', projectId], (current) => current && relabel(current))
      qc.setQueryData<OverviewSnapshot>(overviewKey(projectId), (old) =>
        old?.data.tasks ? { ...old, data: { ...old.data, tasks: relabel(old.data.tasks) } } : old,
      )
      void qc.invalidateQueries({ queryKey: ['task', taskId] })
      void qc.invalidateQueries({ queryKey: ['tasks', projectId] })
      void qc.invalidateQueries({ queryKey: ['taskLabelChoices', projectId] })
    },
  })
}

export function useProjectActivity(projectIds: string[]) {
  const qc = useQueryClient()
  const me = qc.getQueryData<Me>(['me'])
  const user = me?.user ?? ''
  const appVersion = me?.version ?? ''
  const mode = isMock ? 'mock' : 'real'
  const cached = useMemo(
    () => (user ? readCachedRunningCounts({ user, appVersion, mode }) : undefined),
    [user, appVersion, mode],
  )
  // Read the open board's exact snapshot, including its last good data on partial failure.
  const overview = useContext(OverviewContext)
  const current = overview?.projectId
  const tasks = overview?.query.data?.data.tasks
  const activity = useMemo(() => tasks && projectActivity(tasks), [tasks])
  const others = projectIds.filter(id => id !== current)
  const results = useQueries({
    queries: others.map(id => ({ ...taskQuery(id), select: projectActivity })),
  })
  const liveEntries: [string, number][] = []
  const projects = new Map<string, { running: number; queued?: number } | undefined>()
  for (let i = 0; i < others.length; i++) {
    const id = others[i]
    const live = results[i].data
    if (live !== undefined) {
      liveEntries.push([id, live.running])
      projects.set(id, live)
    } else {
      const count = cached?.[id]
      projects.set(id, count !== undefined ? { running: count } : undefined)
    }
  }
  if (current) {
    if (activity !== undefined) {
      liveEntries.push([current, activity.running])
      projects.set(current, activity)
    } else {
      const count = cached?.[current]
      projects.set(current, count !== undefined ? { running: count } : undefined)
    }
  }
  const liveKey = JSON.stringify(liveEntries)
  useEffect(() => {
    const currentScope = getSidebarScope(qc)
    if (!currentScope || liveKey === '[]') return
    writeSidebarRunningCounts(currentScope, Object.fromEntries(JSON.parse(liveKey) as [string, number][]))
  }, [qc, user, appVersion, mode, liveKey])
  return projects
}

export const useTask = (id: string) => useQuery({ queryKey: ['task', id], queryFn: () => api.task(id) })
export const useRuns = (taskId: string) => useQuery({ queryKey: ['runs', taskId], queryFn: () => api.runs(taskId) })
export const useTaskUsage = (taskId: string) => useQuery({ queryKey: ['taskUsage', taskId], queryFn: () => api.taskUsage(taskId) })
export const useVerification = (taskId: string) => useQuery({ queryKey: ['verification', taskId], queryFn: () => api.verification(taskId) })
export function useSpaces() {
  const segment = useOverviewSegment('spaces')
  const standalone = useQuery({ queryKey: ['spaces'], queryFn: api.spaces, enabled: !segment })
  return segment ?? standalone
}
export function useSpend(projectId: string) {
  const segment = useOverviewSegment('spend', projectId)
  const standalone = useQuery({ queryKey: ['spend', projectId], queryFn: () => api.spend(projectId), enabled: !segment })
  return segment ?? standalone
}
/** Quota usage reads time out on the server (504) and never block anything else; keep the last answer while switching windows. */
export const useBotQuota = (botId: string, window: QuotaWindowKey) =>
  useQuery({ queryKey: ['quota', 'bot', botId, window], queryFn: ({ signal }) => api.botQuota(botId, window, signal), placeholderData: keepPreviousData, retry: 1 })
export const useProjectQuota = (projectId: string, window: QuotaWindowKey) =>
  useQuery({ queryKey: ['quota', 'project', projectId, window], queryFn: ({ signal }) => api.projectQuota(projectId, window, signal), placeholderData: keepPreviousData, retry: 1 })
export const useKnowledge = (projectId: string) => useQuery({ queryKey: ['knowledge', projectId], queryFn: () => api.knowledge(projectId) })
export function useWriteKnowledge(projectId: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { path: string; content: string }) => api.writeKnowledge(projectId, v.path, v.content), onSuccess: () => qc.invalidateQueries() })
}
export const useMemories = (projectId: string) => useQuery({ queryKey: ['memories', projectId], queryFn: () => api.memories(projectId) })
export function useSetMemory(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; state: 'active' | 'deleted' }) => api.setMemory(projectId, v.id, v.state),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['memories', projectId] }),
  })
}
export function useReviewProposal() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { id: string; verdict: 'approve' | 'reject' }) => api.reviewProposal(v.id, v.verdict), onSuccess: () => qc.invalidateQueries() })
}
export function useInbox() {
  const segment = useOverviewSegment('inbox')
  const standalone = useQuery({ queryKey: ['inbox'], queryFn: api.inbox, enabled: !segment })
  return segment ?? standalone
}
export function useConversations() {
  const qc = useQueryClient()
  return useQuery({
    queryKey: ['conversations'],
    queryFn: async () => {
      const data = await api.conversations()
      const scope = getSidebarScope(qc)
      if (scope) writeSidebarCache(scope, { conversations: data })
      return data
    },
    initialData: () => {
      const scope = getSidebarScope(qc)
      return scope ? readCachedConversations(scope) : undefined
    },
    initialDataUpdatedAt: 0,
  })
}
/** How often a chat refetches while change notifications are not arriving, or while PM is still answering. */
const CHAT_POLL_MS = 3_000
/** PM gives up on a turn after 3 minutes; past this an unfinished progress line is not worth polling for. */
const PM_TURN_MS = 4 * 60_000

/** True while the newest messages say a bot reply is still coming: the person just wrote, or PM's progress line is open. */
export function awaitingReply(list: Message[] | undefined, now = Date.now()): boolean {
  if (!list?.length) return false
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]
    if (now - m.at > PM_TURN_MS) return false
    if (m.kind === 'progress') return !m.done
    if (m.kind === 'text') return m.author === 'user'
  }
  return false
}

export function useMessages(conversationId: string, enabled = true) {
  const live = useLive((s) => s.live)
  const query = useQuery({
    queryKey: ['messages', conversationId],
    queryFn: () => api.messages(conversationId),
    enabled,
    // Normally server-sent events refresh the chat. Poll as well when they are not arriving, and while a
    // reply is on its way, so PM's thinking and answer show up without reloading the page.
    refetchInterval: (q) => (!live || awaitingReply(q.state.data) ? CHAT_POLL_MS : false),
    refetchIntervalInBackground: false,
  })
  const outbox = useOutbox((s) => s.byConv[conversationId] ?? EMPTY_OUTBOX)
  const merged = useMemo(
    () => (query.data && outbox.length > 0 ? mergeMessages(query.data, outbox) : query.data),
    [query.data, outbox],
  )
  useEffect(() => {
    if (!query.data || !merged) return
    for (const entry of outbox) {
      if (entry.status === 'accepted' && !merged.some(m => m.id === entry.id)) {
        useOutbox.getState().remove(conversationId, entry.id)
      }
    }
  }, [conversationId, query.data, merged, outbox])
  return merged === query.data ? query : ({ ...query, data: merged } as typeof query)
}
export const usePrototype = (id: string) => useQuery({ queryKey: ['prototype', id], queryFn: () => api.prototype(id) })
export const usePrototypeInfo = (id?: string) => useQuery({ queryKey: ['prototypeInfo', id], queryFn: () => api.prototypeInfo(id!), enabled: !!id })

export function useFeedback() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { taskId: string; text: string }) => api.feedback(v.taskId, v.text), onSuccess: () => qc.invalidateQueries() })
}
export const useEngines = () => useQuery({ queryKey: ['engines'], queryFn: api.engines })
export const useProjectChecks = (projectId: string) =>
  useQuery({ queryKey: ['checks', projectId], queryFn: () => api.projectChecks(projectId), refetchInterval: (q) => (q.state.data?.some((c) => c.pending) ? 3000 : false) })
export function useCreateProject() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: NewProject) => api.createProject(v), onSuccess: done })
}
export const useDocsCheck = (projectId: string) =>
  useQuery({ queryKey: ['docs', projectId], queryFn: () => api.docsCheck(projectId), refetchInterval: (q) => (q.state.data?.state === 'pending' ? 3000 : false) })
export function useDraftDoc(projectId: string) {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: () => api.draftDoc(projectId), onSuccess: done })
}
export function useRecheck(projectId: string) {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: () => api.recheck(projectId), onSuccess: done })
}
export function useToggleSpace(projectId: string) {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { spaceId: string; on: boolean }) => (v.on ? api.assignSpace(projectId, v.spaceId) : api.unassignSpace(projectId, v.spaceId)), onSuccess: done })
}
export function useAddBot(projectId: string) {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { role: Exclude<Role, 'pm'>; name: string; engine: string }) => api.addBot(projectId, v), onSuccess: done })
}
export function useSaveEngine() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: CustomEngine) => api.saveEngine(v), onSuccess: done })
}
export function useDeleteEngine() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (key: string) => api.deleteEngine(key), onSuccess: done })
}
export function useSaveEngineApi() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { key: string; input: EngineApiInput }) => api.saveEngineApi(v.key, v.input), onSuccess: done })
}
export function useSetTaskEngineMode() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { taskId: string; mode: 'api' | 'cli' }) => api.setTaskEngineMode(v.taskId, v.mode), onSuccess: done })
}
export function useResetQuota() {
  const done = useInvalidateAll()
  return useMutation({
    mutationFn: (v: { id: string; engine: string; cancelId?: number }) => api.resetQuota(v.id, v.engine, v.cancelId),
    onSuccess: done,
  })
}
export function useCleanupSpace() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: api.cleanupSpace,
    onSuccess: async () => {
      await Promise.all([['spaces'], [OVERVIEW_KEY]].map(queryKey => qc.invalidateQueries({ queryKey })))
    },
  })
}
export function useSetSlots() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { id: string; slots: number }) => api.setSlots(v.id, v.slots), onSuccess: done })
}
export function useDeleteSpace() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: string) => api.deleteSpace(id), onSuccess: done })
}
export const useProvider = () => useQuery({ queryKey: ['provider'], queryFn: api.provider })
export function useSaveProvider() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: ProviderInput) => api.saveProvider(v),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['provider'] }), qc.invalidateQueries({ queryKey: ['me'] })]),
  })
}
export function useTestProvider() {
  return useMutation({ mutationFn: ({ target, ...v }: ProviderInput & { target?: 'assist' }) => api.testProvider(v, target) })
}
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: api.me, retry: false, staleTime: Infinity })

export function useLogin() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { user: string; password: string }) => api.login(v.user, v.password), onSuccess: () => qc.invalidateQueries() })
}

export const useRunLog = (runId: string | null) => useQuery({ queryKey: ['runLog', runId], queryFn: () => api.runLog(runId!), enabled: !!runId })

export function useCreateInvite() {
  return useMutation({ mutationFn: () => api.createInvite() })
}

export function useCreateTask(projectId: string) {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { title: string; brief: string; bot: string }) => api.createTask(projectId, v), onSuccess: done })
}

export function useCancelRun() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (runId: string) => api.cancelRun(runId), onSuccess: done })
}

export function useMarkRead() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (id: string) => api.markRead(id), onSuccess: () => qc.invalidateQueries({ queryKey: ['conversations'] }) })
}

const topicKeys: Record<string, readonly (readonly string[])[]> = {
  messages: [['messages'], ['conversations']],
  tasks: [['tasks'], ['task'], ['taskLabelChoices'], ['runs'], ['taskUsage'], ['verification'], ['prototypeInfo']],
  bots: [['bots']],
  projects: [['projects'], ['project'], ['spend'], ['knowledge'], ['checks'], ['docs']],
  inbox: [['inbox'], ['conversations']],
  spaces: [['spaces']],
  engines: [['engines'], ['bots']],
}

/** Invalidates only the query families matching the SSE topics; falls back to all queries when topics are empty or unknown. */
export function invalidateTopics(qc: QueryClient, topics: string[]): Promise<unknown> {
  if (topics.length === 0) return qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== OVERVIEW_KEY })
  const seen = new Set<string>()
  const runs: Promise<unknown>[] = []
  for (const topic of topics) {
    const keys = topicKeys[topic]
    if (!keys) return qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== OVERVIEW_KEY })
    for (const queryKey of keys) {
      const id = queryKey[0]
      if (seen.has(id)) continue
      seen.add(id)
      runs.push(qc.invalidateQueries({ queryKey }))
    }
  }
  return Promise.all(runs)
}

/**
 * Applies change notifications without letting them starve each other (T-98). A streaming reply changes many times
 * a second; invalidating on every change cancels the refetch in flight, and a slow connection would then see
 * nothing until the stream ends. Here the first change refetches at once; changes that arrive meanwhile are
 * collected and refetched once, right after the running refetch settles, so the newest state always lands.
 */
export function createTopicInvalidator(qc: QueryClient) {
  let running = false
  let startedAt = 0
  let queued: Set<string> | null = null
  let queuedAll = false
  const run = (topics: string[]) => {
    running = true
    startedAt = Date.now()
    void invalidateTopics(qc, topics)
      .catch(() => {})
      .finally(() => {
        running = false
        if (!queued) return
        const next = queuedAll ? [] : [...queued]
        queued = null
        queuedAll = false
        run(next)
      })
  }
  return (topics: string[]) => {
    // A refetch stuck for long (stalled connection) should not hold changes back: start over.
    if (!running || Date.now() - startedAt > 8_000) return run(topics)
    queued ??= new Set()
    if (topics.length === 0) queuedAll = true
    topics.forEach((t) => queued!.add(t))
  }
}

/** Any write invalidates everything: cheap with mock data, and the real server will push precise invalidations over SSE. */
function useInvalidateAll() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries()
}

function formatSendError(err: unknown): string | undefined {
  if (err instanceof ApiError) {
    if (err.status === 401) return '登录已过期，请重新登录后重试'
    if (err.status === 405 || err.status === 501) return err.message || '当前接口不支持图片，消息没有发出，文字已保留'
    if (err.status >= 500) return '服务暂时不可用，请稍后重试'
    if (err.message) return err.message
  }
  return undefined
}

function sendErrorCode(err: unknown): string | undefined {
  if (!(err instanceof ApiError)) return undefined
  if (err.status === 405 || err.status === 501) return 'ENDPOINT_IMAGES_UNSUPPORTED'
  return err.code
}

function sendTransport(qc: QueryClient) {
  return {
    send: api.send,
    formatError: formatSendError,
    errorCode: sendErrorCode,
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        clearSidebarCache()
        qc.setQueryData(['me'], null)
      }
    },
  }
}

export function useSend() {
  const qc = useQueryClient()
  return useCallback(
    (params: { conversationId: string; text: string; to?: string; images?: ChatImage[] }) => {
      sendOptimistic(qc, params, sendTransport(qc))
    },
    [qc],
  )
}

/** Retries a failed send; `textOnly` sends just the text when the model cannot read the images. */
export function useRetrySend() {
  const qc = useQueryClient()
  return useCallback(
    (conversationId: string, localId: string, opts?: { textOnly?: boolean }) => {
      void retryOptimistic(qc, conversationId, localId, sendTransport(qc), opts)
    },
    [qc],
  )
}

function showSkip(record?: StepSkip) {
  if (record) toast.success(`已跳过${record.step}，${record.next}`)
  else toast.error('没有收到跳过记录，请刷新任务详情确认进度')
}

export function skipError(error: Error) {
  if (error instanceof ApiError) {
    if (error.code === 'SKIP') return error.message
    if (error.status === 401) return '登录已过期，请重新登录后再试'
    if (error.status === 403) return '无法确认操作权限，请刷新页面或重新登录再试'
    if (error.status >= 500) return '服务暂时不可用，请稍后刷新任务详情再试'
    return '任务或决策已变化，请刷新后查看当前步骤'
  }
  return '未收到操作结果，请检查网络并刷新任务详情后再试'
}

export function useTaskAction(projectId?: string) {
  const qc = useQueryClient()
  const project = useContext(OverviewContext)?.projectId
  return useMutation({
    mutationFn: ({ taskId, action }: { taskId: string; action: string }) =>
      withActionEcho(qc, {
        projectId: projectId ?? qc.getQueryData<Task>(['task', taskId])?.projectId ?? project,
        taskId, line: actionLines[action],
      }, () => api.act(taskId, action)),
    onSuccess: (task, { action }) => {
      if (action === 'skip') showSkip(task?.stepSkips?.at(-1))
    },
    onError: (error, { action }) => {
      if (action === 'skip') toast.error(skipError(error))
    },
    onSettled: useInvalidateAll(),
  })
}

export function useReassignTask(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, botId }: { taskId: string; botId: string }) =>
      withActionEcho(qc, {
        projectId, taskId, line: assignmentLine(botId), to: botId === 'auto' ? undefined : botId,
      }, () => api.reassignTask(taskId, botId)),
    onSuccess: useInvalidateAll(),
  })
}

export function useDecide(projectId?: string, taskId?: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ decisionId, optionId, label }: { decisionId: string; optionId: string; label?: string }) =>
      withActionEcho(qc, {
        projectId, decisionId, taskId: taskId ?? '', line: taskId && label && optionId !== 'skip' ? `就「${label}」吧` : undefined,
      }, () => api.decide(decisionId, optionId)),
    onSuccess: (result, { optionId }) => {
      if (optionId === 'skip') showSkip(result?.stepSkip)
    },
    onError: (error, { optionId }) => {
      if (optionId === 'skip') toast.error(skipError(error))
    },
    onSettled: useInvalidateAll(),
  })
}

export function useResolveInbox() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: string) => api.resolveInbox(id), onSuccess: done })
}

export function useSaveSettings(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: Partial<ProjectSettings>) => api.saveSettings(projectId, patch),
    onMutate: async (patch) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: ['project', projectId] }),
        qc.cancelQueries({ queryKey: ['projects'] }),
      ])
      const prev = qc.getQueryData<Project | null>(['project', projectId])
      const prevProjects = qc.getQueryData<Project[]>(['projects'])
      if (prev) {
        qc.setQueryData<Project>(['project', projectId], { ...prev, settings: { ...prev.settings, ...patch } })
      }
      qc.setQueryData<Project[]>(['projects'], (old) =>
        old?.map((p) => (p.id === projectId ? { ...p, settings: { ...p.settings, ...patch } } : p)),
      )
      return { prev, prevProjects }
    },
    onError: (_err, _patch, ctx) => {
      if (ctx?.prev !== undefined) qc.setQueryData(['project', projectId], ctx.prev)
      if (ctx?.prevProjects !== undefined) qc.setQueryData(['projects'], ctx.prevProjects)
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] })
      void qc.invalidateQueries({ queryKey: ['projects'] })
      void qc.invalidateQueries({ queryKey: ['spend', projectId] })
    },
  })
}

export function useMoveTask(projectId: string) {
  const qc = useQueryClient()
  const key = overviewKey(projectId)
  const updateTasks = (update: (tasks: Task[]) => Task[]) =>
    qc.setQueryData<OverviewSnapshot>(key, (old) =>
      old?.data.tasks ? { ...old, data: { ...old.data, tasks: update(old.data.tasks) } } : old,
    )
  return useMutation({
    mutationFn: (v: { taskId: string; position?: number; top?: boolean }) =>
      api.moveTask(v.taskId, v.top ? { top: true } : { position: v.position }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key })
      const prev = qc.getQueryData<OverviewSnapshot>(key)?.data.tasks
      updateTasks((tasks) => applyMoveToTasks(tasks, v.taskId, v))
      return { prev }
    },
    onSuccess: async (queue) => {
      await qc.cancelQueries({ queryKey: key })
      updateTasks((tasks) => mergeQueuePositions(tasks, queue))
    },
    onError: (_err, _v, ctx) => {
      const prev = ctx?.prev
      if (prev) updateTasks(() => prev)
    },
  })
}

export function useUpdateBot() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; patch: Partial<Pick<Bot, 'name' | 'avatar' | 'enabled' | 'fallbackEngine' | 'engineKey' | 'levels'>> }) => api.updateBot(v.id, v.patch),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ['bots'] })
      const prev = qc.getQueriesData<Bot[]>({ queryKey: ['bots'] })
      qc.setQueriesData<Bot[]>({ queryKey: ['bots'] }, (old) =>
        old?.map((b) => (b.id === v.id ? { ...b, ...v.patch } : b)),
      )
      return { prev }
    },
    onError: (_err, _v, ctx) => {
      if (!ctx) return
      for (const [key, data] of ctx.prev) qc.setQueryData(key, data)
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['bots'] })
      void qc.invalidateQueries({ queryKey: ['messages'] })
    },
  })
}
