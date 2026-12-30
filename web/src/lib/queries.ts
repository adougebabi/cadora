import type { AutomationInput, AutomationItem, AutomationListResponse, BotPatch, CreateAutomationInput, InboxItem, PlanRewriteFeedback } from './types'
import { useCallback, useContext, useEffect, useMemo } from 'react'
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api, createAutomation, deleteAutomation, demoInboxSnapshot, isMock, updateAutomation } from './backend'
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
import type { ApiInstance, ApiInstanceInput, Bot, ChatImage, Conversation, CustomEngine, Me, Message, NewProject, Project, ProjectSettings, QuotaWindowKey, Role, SlotOverrideInput, StepSkip, Task } from './types'
import { useLive } from './live'
import { noteReason } from './request'
import { withStatusUpdateDefaults } from './status-update'
import { isThinking } from './chat-progress'

const withMessageDefaults = (messages: Message[]) => messages.map(withStatusUpdateDefaults)

function getSidebarScope(qc: QueryClient): SidebarCacheScope | null {
  const me = qc.getQueryData<Me>(['me'])
  if (!me?.user) return null
  return { user: me.user, appVersion: me.version ?? '', mode: isMock ? 'mock' : 'real' }
}

export const useProjects = (enabled = true) => useQuery({ queryKey: ['projects'], queryFn: api.projects, enabled })
const cadoraIssuesQuery = (projectId: string) => ({
  queryKey: ['cadoraIssues', projectId],
  queryFn: () => api.cadoraIssues(projectId),
})
export const useCadoraIssues = (projectIds: string[]) => useQueries({ queries: projectIds.map(cadoraIssuesQuery) })
type CadoraIssuesData = import('./types').CadoraIssuesResponse
/** Refresh issue states from GitHub. A failure leaves the list as it was. */
export function useSyncCadoraIssues() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (projectIds: string[]) => {
      const results = await Promise.allSettled(projectIds.map(async projectId => {
        const data = await api.syncCadoraIssues(projectId)
        const { queryKey } = cadoraIssuesQuery(projectId)
        await qc.cancelQueries({ queryKey })
        qc.setQueryData<CadoraIssuesData>(queryKey, data)
        return data
      }))
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
      return results.flatMap(result => result.status === 'fulfilled' ? result.value.items : [])
    },
  })
}
export function useRetryCadoraIssue(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.retryCadoraIssue(projectId, id),
    onSuccess: ({ issue }) => qc.setQueryData<CadoraIssuesData>(['cadoraIssues', projectId], old =>
      old && { ...old, items: old.items.map(item => item.id === issue.id ? issue : item) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['cadoraIssues', projectId] }),
  })
}
export function useDeleteCadoraIssue(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.deleteCadoraIssue(projectId, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cadoraIssues', projectId] }),
  })
}
const cadoraIssueSettingsKey = ['cadoraIssueSettings']
export const useCadoraIssueSettings = () => useQuery({
  queryKey: cadoraIssueSettingsKey,
  queryFn: ({ signal }) => api.cadoraIssueSettings(signal),
  refetchInterval: ({ state }) => state.data?.auth?.available && state.data.auth.state === 'pending' ? 3000 : false,
  refetchIntervalInBackground: true,
})
export function useCadoraGitHubAuth() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (action: 'connect' | 'cancel' | 'disconnect') => {
      switch (action) {
        case 'connect': return api.connectCadoraGitHub()
        case 'cancel': return api.cancelCadoraGitHubConnect()
        case 'disconnect': return api.disconnectCadoraGitHub()
      }
    },
    onSuccess: async data => {
      await qc.cancelQueries({ queryKey: cadoraIssueSettingsKey, exact: true })
      qc.setQueryData(cadoraIssueSettingsKey, data)
      void qc.invalidateQueries({ queryKey: ['cadoraIssues'] })
    },
  })
}
export function useTestCadoraIssueSettings() { return useMutation({ mutationFn: () => api.testCadoraIssueSettings() }) }

export const useProject = (id: string) => useQuery({ queryKey: ['project', id], queryFn: () => api.project(id) })

const automationsKey = (projectId: string) => ['automations', projectId]

export const useAutomations = (projectId: string) => useQuery({
  queryKey: automationsKey(projectId),
  queryFn: ({ signal }) => api.automations(projectId, signal),
  select: data => data.items,
})

function useAutomationListChange(projectId: string) {
  const qc = useQueryClient()
  return async (change: (items: AutomationItem[]) => AutomationItem[]) => {
    const queryKey = automationsKey(projectId)
    // A list request started before the write may still contain the old rows.
    await qc.cancelQueries({ queryKey, exact: true })
    if (qc.getQueryData(queryKey)) {
      qc.setQueryData<AutomationListResponse>(queryKey, previous =>
        previous && { items: change(previous.items) })
    } else {
      void qc.invalidateQueries({ queryKey, exact: true })
    }
  }
}

export function useCreateAutomation(projectId: string) {
  const changeList = useAutomationListChange(projectId)
  return useMutation({
    mutationFn: (input: CreateAutomationInput) => createAutomation(projectId, input),
    onSuccess: saved => changeList(items => {
      if (items.some(item => item.id === saved.id)) return items.map(item => item.id === saved.id ? saved : item)
      const firstSystem = items.findIndex(item => item.kind === 'system' || item.id.startsWith('sys:'))
      return firstSystem < 0 ? [...items, saved] : [...items.slice(0, firstSystem), saved, ...items.slice(firstSystem)]
    }),
  })
}

export function useUpdateAutomation(projectId: string, id: string) {
  const changeList = useAutomationListChange(projectId)
  return useMutation({
    mutationFn: (input: Partial<AutomationInput>) => updateAutomation(projectId, id, input),
    onSuccess: saved => changeList(items => items.map(row => row.id === saved.id ? saved : row)),
  })
}

export function useDeleteAutomation(projectId: string, id: string) {
  const changeList = useAutomationListChange(projectId)
  return useMutation({
    mutationFn: () => deleteAutomation(projectId, id),
    onSuccess: () => changeList(items => items.filter(item => item.id !== id)),
  })
}

/**
 * A project's bots, deleted ones included (marked), for showing who did past work. `pollMs` only applies while change
 * notifications are not arriving: when they are, a bot's status change comes as a `bots` notification.
 */
export function useBots(projectId: string, pollMs?: number) {
  const live = useLive((s) => s.live)
  return useQuery({ queryKey: ['bots', projectId], queryFn: () => api.bots(projectId), refetchInterval: !live && pollMs ? pollMs : false })
}
const onTeam = (list: Bot[]) => list.filter((b) => !b.deleted)
/** A project's team: the bots that are not deleted. */
export const useTeam = (projectId: string) => useQuery({ queryKey: ['bots', projectId], queryFn: () => api.bots(projectId), select: onTeam })
/** On-duty bots available to @mention in a project's group chat. */
export const useMentionCandidates = (projectId: string) =>
  useQuery({ queryKey: ['mentionCandidates', projectId], queryFn: () => api.mentionCandidates(projectId), enabled: !!projectId })
export function useBranches(projectId: string, enabled: boolean) {
  const live = useLive(s => s.live)
  return useQuery({
    queryKey: ['branches', projectId],
    queryFn: () => api.branches(projectId),
    enabled,
    staleTime: 0,
    refetchInterval: !live && enabled ? 3000 : false,
  })
}
export function useDeleteBot() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: string) => api.deleteBot(id), onSettled: done })
}
export function useRestoreBot() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: string) => api.restoreBot(id), onSuccess: done })
}
export function useSetTargetBranch(projectId: string) {
  const qc = useQueryClient()
  const done = useInvalidateAll()
  const projectKey = ['project', projectId]
  return useMutation({
    mutationFn: (branch: string) => api.setTargetBranch(projectId, branch),
    onSuccess: async (project) => {
      await qc.cancelQueries({ queryKey: projectKey, exact: true })
      qc.setQueryData(projectKey, project)
      void done()
    },
  })
}
export function useAllBots(enabled = true, pollMs?: number) {
  const qc = useQueryClient()
  const live = useLive((s) => s.live)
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
    refetchInterval: !live && pollMs ? pollMs : false,
  })
}

export const useBotDetail = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ['botDetail', id], queryFn: ({ signal }) => api.botDetail(id, signal), enabled, retry: 1 })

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
  const projects = new Map<string, { running: number; queued?: number; next?: Pick<Task, 'id' | 'title'> } | undefined>()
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

export const useTask = (id: string, enabled = true) => useQuery({ queryKey: ['task', id], queryFn: () => api.task(id), enabled })
export const useRuns = (taskId: string) => useQuery({ queryKey: ['runs', taskId], queryFn: () => api.runs(taskId) })
export const useTaskUsage = (taskId: string) => useQuery({ queryKey: ['taskUsage', taskId], queryFn: () => api.taskUsage(taskId) })
export const useVerification = (taskId: string) => useQuery({ queryKey: ['verification', taskId], queryFn: () => api.verification(taskId) })
export const useRejections = (taskId: string) => useQuery({ queryKey: ['rejections', taskId], queryFn: () => api.rejections(taskId) })

/** Send a prototype back with PM's recorded notes, on his click (POST /tasks/{id}/reject-with-pm-review). */
export function useRejectWithPMReview() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (taskId: string) => api.rejectWithPMReview(taskId),
    onSuccess: (task) => {
      qc.invalidateQueries({ queryKey: ['task', task.id] })
      qc.invalidateQueries({ queryKey: ['rejections', task.id] })
      qc.invalidateQueries({ queryKey: ['prototypeInfo'] })
      qc.invalidateQueries({ queryKey: ['tasks'] })
    },
  })
}

/** Send a task back with every note at once (POST /tasks/{id}/reject). */
export function useReject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, notes }: { taskId: string; notes: import('./types').RejectNote[] }) => api.reject(taskId, notes),
    onSuccess: (task) => {
      qc.invalidateQueries({ queryKey: ['task', task.id] })
      qc.invalidateQueries({ queryKey: ['rejections', task.id] })
      qc.invalidateQueries({ queryKey: ['tasks'] })
    },
  })
}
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
export const useBotQuota = (botId: string, window: QuotaWindowKey, engine: string, spaceId?: string) =>
  useQuery({ queryKey: ['quota', 'bot', botId, window, engine, spaceId], queryFn: ({ signal }) => api.botQuota(botId, window, signal), placeholderData: keepPreviousData, retry: 1 })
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
export function useInbox(enabled = true) {
  const segment = useOverviewSegment('inbox')
  const overview = demoInboxSnapshot ? null : segment
  const standalone = useQuery({
    queryKey: ['inbox'],
    queryFn: api.inbox,
    enabled: enabled && !overview,
    initialData: enabled ? demoInboxSnapshot : undefined,
  })
  return overview ?? standalone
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
/** How often a chat refetches while change notifications are not arriving. */
const CHAT_POLL_MS = 3_000
/** While PM is answering and notifications do arrive, each step comes as a notification; this is only a safety net. */
const CHAT_REPLY_SAFETY_MS = 15_000
/** Time to keep the safety poll before there is a server-side progress message. */
const PM_REPLY_START_MS = 4 * 60_000
/** Allow for finalization after the server's eight-minute PM turn timeout. */
const PM_PROGRESS_MAX_AGE_MS = 9 * 60_000

/** True while the newest messages say a bot reply is still coming: the person just wrote, or PM's progress line is open. */
export function awaitingReply(list: Message[] | undefined, now = Date.now()): boolean {
  if (!list?.length) return false
  if (list.some(isThinking)) return true
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]
    if (now - m.at > PM_REPLY_START_MS || m.kind === 'progress') return false
    if (m.kind === 'text') return m.author === 'user'
  }
  return false
}

function hasRunningAcceptance(list: Message[] | undefined): boolean {
  return !!list?.some((m) => m.kind === 'result' && m.acceptanceResult?.state === 'running')
}

// Older pages loaded to reach a message the inbox points at. The chat query reads only the newest page,
// so a refresh keeps these in front of it instead of dropping the message out from under the reader.
const earlierPages = new Map<string, Message[]>()

function withEarlier(conversationId: string, fresh: Message[]): Message[] {
  const earlier = earlierPages.get(conversationId)
  const first = fresh.find(m => !m.id.startsWith('local-'))
  if (!earlier?.length || !first) return fresh
  const ids = new Set(fresh.map(m => m.id))
  const kept = earlier.filter(m => !ids.has(m.id) && m.at <= first.at)
  return kept.length ? [...kept, ...fresh] : fresh
}

/**
 * Pages back through a conversation until messageId is loaded (the chat starts with the newest page only).
 * Calls onMissing when the whole history was read and the message is not there.
 */
export function useLoadMessage(conversationId: string, messageId: string | undefined, loaded: Message[] | undefined, onMissing?: () => void) {
  const qc = useQueryClient()
  const has = !!messageId && !!loaded?.some(m => m.id === messageId)
  const oldest = loaded?.find(m => !m.id.startsWith('local-'))?.id
  useEffect(() => {
    if (!messageId || !loaded || has) return
    const controller = new AbortController()
    void (async () => {
      const pages: Message[] = []
      let before = oldest ?? ''
      let found = false
      for (let i = 0; before && i < 40 && !found; i++) {
        const page = await api.messagePage(conversationId, before, controller.signal)
        pages.unshift(...page.messages)
        found = page.messages.some(m => m.id === messageId)
        before = page.nextBefore
      }
      if (!found) return onMissing?.()
      const seen = new Set<string>()
      earlierPages.set(conversationId, [...pages, ...(earlierPages.get(conversationId) ?? [])].filter(m => !seen.has(m.id) && !!seen.add(m.id)))
      qc.setQueryData<Message[]>(['messages', conversationId], prev => prev && withEarlier(conversationId, prev))
    })().catch(() => { if (!controller.signal.aborted) onMissing?.() })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, messageId, has, !loaded, oldest])
}

export function useMessages(conversationId: string, enabled = true) {
  const live = useLive((s) => s.live)
  const query = useQuery({
    queryKey: ['messages', conversationId],
    queryFn: async () => {
      const messages = await api.messages(conversationId)
      const now = Date.now()
      return withEarlier(conversationId, messages.filter(m => !isThinking(m) || now - m.at <= PM_PROGRESS_MAX_AGE_MS))
    },
    select: withMessageDefaults,
    enabled,
    // Normally server-sent events refresh the chat. Poll when they are not arriving, and slowly while a reply
    // or verification progress row is live, so updates show up without reloading even if a notification is lost.
    refetchInterval: (q) => (!live ? CHAT_POLL_MS : awaitingReply(q.state.data) || hasRunningAcceptance(q.state.data) ? CHAT_REPLY_SAFETY_MS : false),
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
  return useMutation({ mutationFn: (v: { taskId: string; text: string; images?: string[]; plan?: PlanRewriteFeedback }) => api.feedback(v.taskId, v.text, v.images, v.plan), onSettled: () => qc.invalidateQueries() })
}
export function useSavePlanAnswers() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { taskId: string; plan: PlanRewriteFeedback }) => api.savePlanAnswers(v.taskId, v.plan), onSuccess: () => qc.invalidateQueries() })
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
  return useMutation({ mutationFn: (v: { role: Role; name: string; engine: string; engineSpaceId: string }) => api.addBot(projectId, v), onSuccess: done })
}
export function useSaveEngine() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: CustomEngine) => api.saveEngine(v), onSuccess: done })
}
export function useDeleteEngine() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (key: string) => api.deleteEngine(key), onSuccess: done })
}
// API engine instances (T-268): the list in Settings → engines and its add / edit / on-off / delete / test.
export const useApiEngines = () => useQuery({ queryKey: ['api-engines'], queryFn: api.apiEngines, retry: false })
/** The thinking efforts model takes (built-in price table); keeps the last answer while the name is typed. */
export const useApiEngineEfforts = (model: string) => useQuery({
  queryKey: ['api-engine-efforts', model], queryFn: () => api.apiEngineEfforts(model), placeholderData: keepPreviousData, staleTime: Infinity,
})
function usePutApiEngine() {
  const qc = useQueryClient()
  const done = useInvalidateAll()
  return (saved: ApiInstance) => {
    // Show the saved row at once, even if the background refresh fails.
    qc.setQueryData<ApiInstance[]>(['api-engines'], list => list && (list.some(i => i.id === saved.id)
      ? list.map(i => i.id === saved.id ? saved : i) : [...list, saved]))
    void done()
  }
}
export function useSaveApiEngine() {
  const put = usePutApiEngine()
  return useMutation({
    gcTime: 0,
    mutationFn: ({ id, input }: { id?: number; input: ApiInstanceInput }) => id ? api.updateApiEngine(id, input) : api.createApiEngine(input),
    onSuccess: put,
  })
}
export function useSetApiEngineEnabled() {
  const put = usePutApiEngine()
  return useMutation({ mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) => api.setApiEngineEnabled(id, enabled), onSuccess: put })
}
export function useDeleteApiEngine() {
  const qc = useQueryClient()
  const done = useInvalidateAll()
  return useMutation({
    mutationFn: (id: number) => api.deleteApiEngine(id),
    onSuccess: (_, id) => {
      qc.setQueryData<ApiInstance[]>(['api-engines'], list => list?.filter(i => i.id !== id))
      void done()
    },
  })
}
export function useTestApiEngine() {
  return useMutation({ gcTime: 0, mutationFn: (id: number) => api.testApiEngine(id) })
}
export function useResetQuota() {
  const done = useInvalidateAll()
  return useMutation({
    mutationFn: (v: { id: string; engine: string }) => api.resetQuota(v.id, v.engine),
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
export function useSetHeavyRuns() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { id: string; heavyRuns: number }) => api.setHeavyRuns(v.id, v.heavyRuns), onSuccess: done })
}
export const useSlotPolicy = () => useQuery({ queryKey: ['slot-policy'], queryFn: api.slotPolicy })
export function useSetSlotPolicy() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (projectFair: boolean) => api.setSlotPolicy(projectFair), onSuccess: done })
}
/** Gives a project the next free slots for a while (4 hours unless hours says otherwise). */
export function useCreateSlotOverride() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: SlotOverrideInput) => api.createSlotOverride(v), onSuccess: done })
}
export function useDeleteSlotOverride() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: number) => api.deleteSlotOverride(id), onSuccess: done })
}
export const useProjectSlotShares = (projectId: string, enabled = true) =>
  useQuery({ queryKey: ['slot-shares', projectId], queryFn: () => api.slotShares(projectId), enabled })
export function useDeleteSpace() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (id: string) => api.deleteSpace(id), onSuccess: done })
}
export const useProvider = () => useQuery({ queryKey: ['provider'], queryFn: api.provider })
/** The helper model: an API engine instance key, or '' for each project's PM model. */
export function useSaveAssist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (engine: string) => api.saveAssist(engine),
    onSuccess: v => qc.setQueryData(['provider'], v),
  })
}
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: api.me, retry: false, staleTime: Infinity })

export function useLogin() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (v: { user: string; password: string }) => api.login(v.user, v.password), onSuccess: () => qc.invalidateQueries() })
}

/**
 * One run's log, fetched only when its row is opened (C6). A finished run's log never changes, so it stays cached:
 * reopening the row, or a refresh after a change notification, does not fetch it again. A running one is reread
 * when reopened after a few seconds.
 */
export const useRunLog = (runId: string | null, running = false) =>
  useQuery({
    queryKey: ['runLog', runId],
    queryFn: () => api.runLog(runId!),
    enabled: !!runId,
    staleTime: running ? 5_000 : Infinity,
    gcTime: 30 * 60_000,
  })

export function useCreateInvite() {
  return useMutation({ mutationFn: () => api.createInvite() })
}

export function useCreateTask(projectId: string) {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (v: { title: string; brief: string; bot: string; instanceId?: string }) => api.createTask(projectId, v), onSuccess: done })
}

export function useCancelRun() {
  const done = useInvalidateAll()
  return useMutation({ mutationFn: (runId: string) => api.cancelRun(runId), onSuccess: done })
}

/**
 * Marks a conversation read. The unread count is cleared in place; the list itself is refetched only when change
 * notifications are down, since the server announces the read as a `messages` change (T-90: no extra /conversations).
 */
export function useMarkRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.markRead(id),
    onSuccess: (_r, id) => {
      qc.setQueryData<Conversation[]>(['conversations'], (old) => old?.map((c) => (c.id === id && c.unread ? { ...c, unread: 0 } : c)))
      if (!useLive.getState().live) return qc.invalidateQueries({ queryKey: ['conversations'] })
    },
  })
}

const topicKeys: Record<string, readonly (readonly string[])[]> = {
  messages: [['messages'], ['conversations'], ['mentionCandidates']],
  tasks: [['tasks'], ['task'], ['taskLabelChoices'], ['runs'], ['taskUsage'], ['verification'], ['prototypeInfo'], ['rejections'], ['botDetail'], [OVERVIEW_KEY]],
  bots: [['bots'], ['botDetail'], ['mentionCandidates']],
  projects: [['projects'], ['project'], ['spend'], ['knowledge'], ['checks'], ['branches'], ['docs'], [OVERVIEW_KEY]],
  inbox: [['inbox'], ['conversations'], [OVERVIEW_KEY]],
  spaces: [['spaces'], ['mentionCandidates'], [OVERVIEW_KEY]],
  engines: [['engines'], ['bots'], ['mentionCandidates']],
  issues: [['cadoraIssues'], ['cadoraIssueSettings']],
}

/** Query families a set of topics touches; null means everything (a reconnect, or a topic this build does not know). */
export function keysForTopics(topics: string[]): string[] | null {
  if (topics.length === 0) return null
  const ids = new Set<string>()
  for (const topic of topics) {
    const keys = topicKeys[topic]
    if (!keys) return null
    for (const k of keys) ids.add(k[0])
  }
  return [...ids]
}

/** Invalidates only the query families matching the SSE topics; falls back to all queries when topics are empty or unknown. */
export function invalidateTopics(qc: QueryClient, topics: string[]): Promise<unknown> {
  const ids = keysForTopics(topics)
  return qc.invalidateQueries(
    { predicate: (q) => !CACHED_FOR_GOOD.has(String(q.queryKey[0])) && (ids === null || ids.includes(String(q.queryKey[0]))) },
    { cancelRefetch: false },
  )
}

/** How long change notifications are gathered before one refresh (C2: 300–500ms). */
export const EVENT_DEBOUNCE_MS = 400
/** Run logs of finished runs never change; invalidating everything must not refetch them (C6). */
const CACHED_FOR_GOOD = new Set(['runLog'])

/**
 * Applies change notifications (T-90). A notification only marks the affected query families stale; changes are
 * gathered for EVENT_DEBOUNCE_MS and applied as one refresh, in which each query is fetched at most once and only
 * if something on screen uses it (inactive queries are just marked stale and load when next shown).
 *
 * A query already being fetched is not cancelled and refetched (that is how /conversations overlapped). If that
 * fetch started after the first change of the batch arrived it already carries the change; otherwise the query is
 * refreshed once more right after it lands, so the newest state still shows (T-98). While the tab is hidden nothing
 * is fetched; the gathered changes are applied once when it is shown again.
 */
export function createTopicInvalidator(qc: QueryClient) {
  const cache = qc.getQueryCache()
  const fetchStartedAt = new Map<string, number>()
  const unsubscribe = cache.subscribe((e) => {
    if (e.type === 'updated' && e.action.type === 'fetch') fetchStartedAt.set(e.query.queryHash, Date.now())
    else if (e.type === 'removed') fetchStartedAt.delete(e.query.queryHash)
  })
  let topics = new Set<string>()
  let all = false
  let batchAt = 0
  /** Queries a batch touched while they were mid-fetch with older data: refresh them once they land. */
  const deferred = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const schedule = (ms = EVENT_DEBOUNCE_MS) => {
    if (timer || document.hidden) return
    timer = setTimeout(flush, ms)
  }

  const flush = () => {
    timer = undefined
    if (document.hidden) return
    const ids = all ? null : keysForTopics([...topics])
    const since = batchAt
    const label = all ? 'event:all' : `event:${[...topics].join(',')}`
    const hadBatch = all || topics.size > 0
    topics = new Set()
    all = false
    batchAt = 0
    const refresh = new Set<string>()
    const consider = (q: ReturnType<typeof cache.getAll>[number], changedAt: number) => {
      if (CACHED_FOR_GOOD.has(String(q.queryKey[0]))) return
      const started = fetchStartedAt.get(q.queryHash) ?? 0
      // Fetched (or being fetched) after the change arrived: it already has it.
      if (started >= changedAt) return deferred.delete(q.queryHash)
      if (q.state.fetchStatus === 'fetching') {
        const prev = deferred.get(q.queryHash)
        deferred.set(q.queryHash, prev === undefined ? changedAt : Math.min(prev, changedAt))
        return
      }
      deferred.delete(q.queryHash)
      refresh.add(q.queryHash)
    }
    if (hadBatch) {
      for (const q of cache.getAll()) if (ids === null || ids.includes(String(q.queryKey[0]))) consider(q, since)
    }
    for (const [hash, changedAt] of [...deferred]) {
      const q = cache.get(hash)
      if (!q) deferred.delete(hash)
      else consider(q, changedAt)
    }
    if (refresh.size > 0) {
      noteReason(label)
      void qc.invalidateQueries({ predicate: (q) => refresh.has(q.queryHash) }, { cancelRefetch: false }).catch(() => {})
    }
    // Still waiting on fetches that started before the change: look again shortly.
    if (deferred.size > 0) schedule(EVENT_DEBOUNCE_MS)
  }

  const onVisible = () => {
    if (!document.hidden && (all || topics.size > 0 || deferred.size > 0)) schedule(0)
  }
  document.addEventListener('visibilitychange', onVisible)

  const apply = (changed: string[]) => {
    if (!batchAt) batchAt = Date.now()
    if (changed.length === 0) all = true
    changed.forEach((t) => topics.add(t))
    schedule()
  }
  apply.dispose = () => {
    clearTimeout(timer)
    unsubscribe()
    document.removeEventListener('visibilitychange', onVisible)
  }
  return apply
}

/** After a write, refetch what is on screen; run logs of finished runs stay cached (C6). */
function useInvalidateAll() {
  const qc = useQueryClient()
  return () => {
    noteReason('mutation')
    return qc.invalidateQueries({ predicate: (q) => !CACHED_FOR_GOOD.has(String(q.queryKey[0])) })
  }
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
    (params: { conversationId: string; text: string; to?: string; images?: ChatImage[]; replyToMessageId?: string; intent?: 'mention' }) => {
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

export function decisionStepSkipError(error: unknown) {
  return error instanceof ApiError && error.code === 'SKIP' ? error.message : undefined
}

export function useTaskAction(projectId?: string) {
  const qc = useQueryClient()
  const project = useContext(OverviewContext)?.projectId
  return useMutation({
    mutationFn: ({ taskId, action, reason, echo = true, acceptanceRun, planVersion }: {
      taskId: string; action: string; reason?: string; echo?: boolean; acceptanceRun?: string; planVersion?: number
    }) =>
      withActionEcho(qc, {
        projectId: projectId ?? qc.getQueryData<Task>(['task', taskId])?.projectId ?? project,
        taskId, line: echo ? actionLines[action] : undefined,
      }, () => api.act(taskId, action, reason, acceptanceRun, planVersion)),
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
    mutationFn: ({ taskId, botId, instanceId }: { taskId: string; botId: string; instanceId?: string }) =>
      withActionEcho(qc, {
        projectId, taskId, line: assignmentLine(botId), to: botId === 'auto' ? undefined : botId,
      }, () => api.reassignTask(taskId, botId, instanceId)),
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
    onSuccess: result => {
      if (result?.stepSkip) showSkip(result.stepSkip)
    },
    onError: error => {
      const message = decisionStepSkipError(error)
      if (message) toast.error(message)
    },
    onSettled: useInvalidateAll(),
  })
}

/** 「全部标为已读」: the server keeps read marks, so they hold across browsers. */
export function useMarkInboxRead() {
  const qc = useQueryClient()
  const done = useInvalidateAll()
  return useMutation({
    mutationFn: (ids: string[]) => api.markInboxRead(ids),
    onSuccess: (_result, ids) => {
      const read = new Set(ids)
      const apply = (items: InboxItem[] | undefined) =>
        items?.map(item => read.has(item.id) ? { ...item, read: true } : item)
      qc.setQueryData<InboxItem[]>(['inbox'], apply)
      qc.setQueriesData<OverviewSnapshot>({ queryKey: [OVERVIEW_KEY] }, old =>
        old?.data.inbox ? { ...old, data: { ...old.data, inbox: apply(old.data.inbox) } } : old)
      return done()
    },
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
  const mutationKey = ['move-task', projectId]
  const canMove = useCallback(() => !qc.isMutating({ mutationKey: ['move-task', projectId] }), [qc, projectId])
  const mutation = useMutation({
    mutationKey,
    mutationFn: (v: { taskId: string; position?: number; top?: boolean }) =>
      api.moveTask(v.taskId, v.top ? { top: true } : { position: v.position }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key })
      const prev = qc.getQueryData<OverviewSnapshot>(key)?.data.tasks ?? []
      const next = applyMoveToTasks(prev, v.taskId, v)
      updateTasks(() => next)
      return { prev, next }
    },
    onSuccess: async (queue) => {
      await qc.cancelQueries({ queryKey: key })
      updateTasks(tasks => mergeQueuePositions(tasks, queue))
    },
    onError: async (error, _v, ctx) => {
      if (ctx) {
        const previous = new Map(ctx.prev.map(task => [task.id, task]))
        const optimistic = new Map(ctx.next.map(task => [task.id, task]))
        updateTasks(tasks => tasks.map(task => {
          const before = previous.get(task.id)
          const pending = optimistic.get(task.id)
          if (!before || !pending || before === pending) return task
          const { queuePos, queueRank, queueReason } = pending
          if (task.queuePos !== queuePos || task.queueRank !== queueRank || task.queueReason !== queueReason) return task
          return { ...task, queuePos: before.queuePos, queueRank: before.queueRank, queueReason: before.queueReason }
        }))
      }
      if (error instanceof ApiError && [404, 409].includes(error.status)) {
        try {
          await qc.invalidateQueries({ queryKey: key }, { throwOnError: true })
          toast.error('任务顺序已变化，已同步最新结果', { id: 'board-order' })
        } catch {
          toast.error('任务顺序已变化，暂时无法获取最新结果，请稍后再试', { id: 'board-order' })
        }
      } else {
        toast.error('排序未能保存，已恢复原来的顺序，请稍后重试', { id: 'board-order' })
        // The request may still have landed; re-read so the board never keeps a guessed order.
        void qc.invalidateQueries({ queryKey: key })
      }
    },
  })
  return { ...mutation, canMove }
}

export function useUpdateBot() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; patch: BotPatch }) => api.updateBot(v.id, v.patch),
    onMutate: async (v) => {
      if (v.patch.avatar || v.patch.engineKey || v.patch.tiers) return
      await qc.cancelQueries({ queryKey: ['bots'] })
      const prev = qc.getQueriesData<Bot[]>({ queryKey: ['bots'] })
      qc.setQueriesData<Bot[]>({ queryKey: ['bots'] }, (old) =>
        old?.map((b) => (b.id === v.id ? { ...b, ...v.patch } : b)),
      )
      return { prev }
    },
    onSuccess: (saved, { patch }) => {
      if (!saved || (!patch.engineKey && !patch.avatar && !patch.tiers)) return
      // The server returns the display label and may clear a matching fallback.
      qc.setQueriesData<Bot[]>({ queryKey: ['bots'] }, old =>
        old?.map(bot => bot.id !== saved.id ? bot : patch.tiers && !patch.engineKey
          ? { ...bot, tiers: saved.tiers }
          : saved),
      )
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
