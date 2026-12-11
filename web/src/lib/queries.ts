import { useCallback, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api } from './backend'
import { ApiError } from './http'
import { applyMoveToTasks, mergeQueuePositions } from './queue'
import { EMPTY_OUTBOX, mergeMessages, retryOptimistic, sendOptimistic, useOutbox } from '@/store/outbox'
import type { Bot, ChatImage, CustomEngine, NewProject, Project, ProjectSettings, ProviderInput, Role, Task } from './types'

export const useProjects = () => useQuery({ queryKey: ['projects'], queryFn: api.projects })
export const useProject = (id: string) => useQuery({ queryKey: ['project', id], queryFn: () => api.project(id) })
/** A project's bots, deleted ones included (marked), for showing who did past work. */
export const useBots = (projectId: string) => useQuery({ queryKey: ['bots', projectId], queryFn: () => api.bots(projectId) })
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
export const useAllBots = () => useQuery({ queryKey: ['bots'], queryFn: api.allBots })
export const useTasks = (projectId: string) => useQuery({ queryKey: ['tasks', projectId], queryFn: () => api.tasks(projectId) })
export const useTaskLabelChoices = (projectId: string, enabled: boolean) =>
  useQuery({ queryKey: ['taskLabelChoices', projectId], queryFn: () => api.taskLabelChoices(projectId), enabled })

export function useSaveTaskLabels(projectId: string, taskId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (labels: string[]) => api.saveTaskLabels(taskId, labels),
    onSuccess: (task) => {
      qc.setQueryData<Task>(['task', taskId], (current) => current ? { ...current, labels: task.labels } : task)
      qc.setQueryData<Task[]>(['tasks', projectId], (current) =>
        current?.map((item) => item.id === taskId ? { ...item, labels: task.labels } : item),
      )
      void qc.invalidateQueries({ queryKey: ['task', taskId] })
      void qc.invalidateQueries({ queryKey: ['tasks', projectId] })
      void qc.invalidateQueries({ queryKey: ['taskLabelChoices', projectId] })
    },
  })
}

export const useTask = (id: string) => useQuery({ queryKey: ['task', id], queryFn: () => api.task(id) })
export const useRuns = (taskId: string) => useQuery({ queryKey: ['runs', taskId], queryFn: () => api.runs(taskId) })
export const useVerification = (taskId: string) => useQuery({ queryKey: ['verification', taskId], queryFn: () => api.verification(taskId) })
export const useSpaces = () => useQuery({ queryKey: ['spaces'], queryFn: api.spaces })
export const useSpend = (projectId: string) => useQuery({ queryKey: ['spend', projectId], queryFn: () => api.spend(projectId) })
export const useKnowledge = (projectId: string) => useQuery({ queryKey: ['knowledge', projectId], queryFn: () => api.knowledge(projectId) })
export function useWriteKnowledge(projectId: string) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { path: string; content: string }) => api.writeKnowledge(projectId, v.path, v.content), onSuccess: () => qc.invalidateQueries() })
}
export function useReviewProposal() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { id: string; verdict: 'approve' | 'reject' }) => api.reviewProposal(v.id, v.verdict), onSuccess: () => qc.invalidateQueries() })
}
export const useInbox = () => useQuery({ queryKey: ['inbox'], queryFn: api.inbox })
export const useConversations = () => useQuery({ queryKey: ['conversations'], queryFn: api.conversations })
export function useMessages(conversationId: string) {
  const query = useQuery({ queryKey: ['messages', conversationId], queryFn: () => api.messages(conversationId) })
  const outbox = useOutbox((s) => s.byConv[conversationId] ?? EMPTY_OUTBOX)
  const merged = useMemo(
    () => (query.data && outbox.length > 0 ? mergeMessages(query.data, outbox) : query.data),
    [query.data, outbox],
  )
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
  return useMutation({ mutationFn: (v: ProviderInput) => api.testProvider(v) })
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
  tasks: [['tasks'], ['task'], ['taskLabelChoices'], ['runs'], ['verification'], ['prototypeInfo']],
  bots: [['bots']],
  projects: [['projects'], ['project'], ['spend'], ['knowledge'], ['checks'], ['docs']],
  inbox: [['inbox'], ['conversations']],
  spaces: [['spaces']],
  engines: [['engines'], ['bots']],
}

/** Invalidates only the query families matching the SSE topics; falls back to all queries when topics are empty or unknown. */
export function invalidateTopics(qc: QueryClient, topics: string[]) {
  if (topics.length === 0) {
    void qc.invalidateQueries()
    return
  }
  const seen = new Set<string>()
  for (const topic of topics) {
    const keys = topicKeys[topic]
    if (!keys) {
      void qc.invalidateQueries()
      return
    }
    for (const queryKey of keys) {
      const id = queryKey[0]
      if (seen.has(id)) continue
      seen.add(id)
      void qc.invalidateQueries({ queryKey })
    }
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
      if (err instanceof ApiError && err.status === 401) qc.setQueryData(['me'], null)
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

export function useTaskAction() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { taskId: string; action: string }) => api.act(v.taskId, v.action), onSuccess: done })
}

export function useReassignTask() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { taskId: string; botId: string }) => api.reassignTask(v.taskId, v.botId), onSuccess: done })
}

export function useDecide() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { decisionId: string; optionId: string }) => api.decide(v.decisionId, v.optionId), onSuccess: done })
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
  return useMutation({
    mutationFn: (v: { taskId: string; position?: number; top?: boolean }) =>
      api.moveTask(v.taskId, v.top ? { top: true } : { position: v.position }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ['tasks', projectId] })
      const prev = qc.getQueryData<Task[]>(['tasks', projectId])
      if (prev) {
        qc.setQueryData<Task[]>(['tasks', projectId], applyMoveToTasks(prev, v.taskId, v))
      }
      return { prev }
    },
    onSuccess: (queue) => {
      qc.setQueryData<Task[]>(['tasks', projectId], (old) => (old ? mergeQueuePositions(old, queue) : old))
    },
    onError: (_err, _v, ctx) => {
      if (ctx?.prev !== undefined) qc.setQueryData(['tasks', projectId], ctx.prev)
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['tasks', projectId] })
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
