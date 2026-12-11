import { useCallback, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './backend'
import { ApiError } from './http'
import { EMPTY_OUTBOX, mergeMessages, retryOptimistic, sendOptimistic, useOutbox } from '@/store/outbox'
import type { Bot, CustomEngine, NewProject, Project, ProjectSettings, ProviderInput, Role } from './types'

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

/** Any write invalidates everything: cheap with mock data, and the real server will push precise invalidations over SSE. */
function useInvalidateAll() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries()
}

function formatSendError(err: unknown): string | undefined {
  if (err instanceof ApiError) {
    if (err.status === 401) return '登录已过期，请重新登录后重试'
    if (err.status >= 500) return '服务暂时不可用，请稍后重试'
    if (err.message) return err.message
  }
  return undefined
}

export function useSend() {
  const qc = useQueryClient()
  return useCallback(
    (params: { conversationId: string; text: string; to?: string }) => {
      sendOptimistic(qc, params, {
        send: api.send,
        formatError: formatSendError,
        onError: (err) => {
          if (err instanceof ApiError && err.status === 401) qc.setQueryData(['me'], null)
        },
      })
    },
    [qc],
  )
}

export function useRetrySend() {
  const qc = useQueryClient()
  return useCallback(
    (conversationId: string, localId: string) => {
      void retryOptimistic(qc, conversationId, localId, {
        send: api.send,
        formatError: formatSendError,
        onError: (err) => {
          if (err instanceof ApiError && err.status === 401) qc.setQueryData(['me'], null)
        },
      })
    },
    [qc],
  )
}

export function useTaskAction() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { taskId: string; action: string }) => api.act(v.taskId, v.action), onSuccess: done })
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
      await qc.cancelQueries({ queryKey: ['project', projectId] })
      const prev = qc.getQueryData<Project | null>(['project', projectId])
      if (prev) {
        qc.setQueryData<Project>(['project', projectId], { ...prev, settings: { ...prev.settings, ...patch } })
      }
      return { prev }
    },
    onError: (_err, _patch, ctx) => {
      if (ctx?.prev !== undefined) qc.setQueryData(['project', projectId], ctx.prev)
    },
    onSettled: () => qc.invalidateQueries(),
  })
}

export function useUpdateBot() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { id: string; patch: Partial<Pick<Bot, 'name' | 'avatar' | 'enabled' | 'fallbackEngine' | 'engineKey'>> }) => api.updateBot(v.id, v.patch), onSuccess: done })
}
