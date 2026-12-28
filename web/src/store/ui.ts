import { create } from 'zustand'
import { demoStorageKey } from '@/mock/config'

export type Theme = 'system' | 'light' | 'dark'
export type BotEngineBinding = { spaceId: string; engineKey: string; engineLabel: string }
const themeKey = demoStorageKey('theme')
const motionKey = demoStorageKey('reduceAvatarMotion')

interface UiState {
  reduceAvatarMotion: boolean
  setReduceAvatarMotion: (value: boolean) => void
  theme: Theme
  groupTab: 'chat' | 'board'
  botSheet: string | null
  /** The bot sheet opens on the settings rather than the profile card. */
  botConfig: boolean
  botEngineBindings: Partial<Record<string, BotEngineBinding>>
  setBotEngineBinding: (id: string, binding: BotEngineBinding) => void
  memberSheet: string | null
  drafts: Record<string, string>
  setTheme: (t: Theme) => void
  setGroupTab: (t: 'chat' | 'board') => void
  openBot: (id: string | null, config?: boolean) => void
  openMembers: (projectId: string | null) => void
  setDraft: (conversationId: string, text: string) => void
}

function readTheme(): Theme {
  try {
    const v = localStorage.getItem(themeKey)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

export const useUi = create<UiState>((set) => ({
  theme: readTheme(),
  reduceAvatarMotion: (() => {
    try { return localStorage.getItem(motionKey) === 'true' }
    catch { return false }
  })(),
  setReduceAvatarMotion: (value) => {
    try { localStorage.setItem(motionKey, String(value)) }
    catch { /* Keep the setting for this visit. */ }
    set({ reduceAvatarMotion: value })
  },
  groupTab: 'chat',
  botSheet: null,
  botConfig: false,
  botEngineBindings: {},
  setBotEngineBinding: (id, binding) => set(s => ({ botEngineBindings: { ...s.botEngineBindings, [id]: binding } })),
  memberSheet: null,
  drafts: {},
  setTheme: (theme) => {
    try {
      localStorage.setItem(themeKey, theme)
    } catch {
      /* storage can be unavailable; the theme still applies for this visit */
    }
    set({ theme })
  },
  setGroupTab: (groupTab) => set({ groupTab }),
  openBot: (botSheet, config = false) => set({ botSheet, botConfig: config }),
  openMembers: (memberSheet) => set({ memberSheet }),
  setDraft: (id, text) => set((s) => ({ drafts: { ...s.drafts, [id]: text } })),
}))

export function useBotBinding(bot: { id: string; spaceId?: string; engineKey?: string; engine: string }): BotEngineBinding {
  const binding = useUi(s => s.botEngineBindings[bot.id])
  return binding ?? { spaceId: bot.spaceId ?? '', engineKey: bot.engineKey ?? '', engineLabel: bot.engine }
}

export function applyTheme(theme: Theme) {
  // In "system" mode an explicit data-theme set by a host page (e.g. an artifact viewer) wins over the OS setting.
  const host = document.documentElement.dataset.theme
  const systemDark = host === 'dark' || (host !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  const root = document.documentElement
  if (root.classList.contains('dark') !== dark) {
    root.classList.add('theme-switching')
    root.classList.toggle('dark', dark)
    void getComputedStyle(document.body).opacity
    root.classList.remove('theme-switching')
  }
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim()
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
  }
  if (bg) meta.content = bg
}

// Message forms outside the chat composer share its per-location draft store.
export function useDraft(id: string) {
  const text = useUi((state) => state.drafts[id] ?? '')
  return [text, (value: string) => useUi.getState().setDraft(id, value)] as const
}

// The project group remembers which view (群聊 / 任务看板 / 项目知识) was open last, per project.
export type GroupView = 'chat' | 'board' | 'knowledge'

export function lastGroupView(projectId: string): GroupView {
  try {
    const v = localStorage.getItem(demoStorageKey('group-view:' + projectId))
    return v === 'board' || v === 'knowledge' ? v : 'chat'
  } catch {
    return 'chat'
  }
}

export function rememberGroupView(projectId: string, view: GroupView) {
  try {
    localStorage.setItem(demoStorageKey('group-view:' + projectId), view)
  } catch {
    /* storage can be unavailable; the view just isn't remembered */
  }
}
