import { create } from 'zustand'

/** Where he was inside a project: the last entry (or task thread), which task groups are folded, and how far
 *  the project's list was scrolled. Kept per project for the session, so 返回工作台 and switching projects
 *  and back both land where he left off (Cadora Mobile M01–M04, M17–M19; the PC project column). */
export type ProjectEntry = 'pm' | 'group' | 'board' | 'knowledge' | 'automations' | 'history' | 'task'
export type ProjectNav = { entry?: ProjectEntry; thread?: string; open: { running: boolean; queued: boolean }; scroll: number }

const KEY = 'cadora.project-nav'
const initial = (): Record<string, ProjectNav> => {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, ProjectNav> } catch { return {} }
}
const blank: ProjectNav = { open: { running: true, queued: true }, scroll: 0 }

export const useProjectNavStore = create<{ byProject: Record<string, ProjectNav>; patch: (pid: string, next: Partial<ProjectNav>) => void }>(set => ({
  byProject: typeof sessionStorage === 'undefined' ? {} : initial(),
  patch: (pid, next) => set(state => {
    const byProject = { ...state.byProject, [pid]: { ...blank, ...state.byProject[pid], ...next } }
    try { sessionStorage.setItem(KEY, JSON.stringify(byProject)) } catch { /* storage full or blocked: keep it in memory */ }
    return { byProject }
  }),
}))

export function useProjectNav(pid: string): ProjectNav {
  return useProjectNavStore(state => state.byProject[pid]) ?? blank
}

/** The project and entry a location belongs to, if it is inside a project. */
export function projectEntryOf(pathname: string, searchStr: string): { pid: string; entry: ProjectEntry; thread?: string } | undefined {
  const match = /^\/p\/([^/]+)\/(pm|group|knowledge|automations|history|task)(?:\/|$)/.exec(pathname)
  if (!match) return undefined
  const search = new URLSearchParams(searchStr)
  const view = match[2] as ProjectEntry
  if (view === 'group') {
    if (search.get('tab') === 'board') return { pid: match[1], entry: 'board' }
    return { pid: match[1], entry: 'group', thread: search.get('thread') ?? undefined }
  }
  return { pid: match[1], entry: view }
}
