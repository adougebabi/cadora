import { create } from 'zustand'

export type Theme = 'system' | 'light' | 'dark'
export type DemoMode = 'normal' | 'loading' | 'empty' | 'error'

interface UiState {
  theme: Theme
  demoMode: DemoMode
  groupTab: 'chat' | 'board'
  botSheet: string | null
  memberSheet: string | null
  drafts: Record<string, string>
  setTheme: (t: Theme) => void
  setDemoMode: (m: DemoMode) => void
  setGroupTab: (t: 'chat' | 'board') => void
  openBot: (id: string | null) => void
  openMembers: (projectId: string | null) => void
  setDraft: (conversationId: string, text: string) => void
}

function readTheme(): Theme {
  try {
    const v = localStorage.getItem('theme')
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

export const useUi = create<UiState>((set) => ({
  theme: readTheme(),
  demoMode: 'normal',
  groupTab: 'chat',
  botSheet: null,
  memberSheet: null,
  drafts: {},
  setTheme: (theme) => {
    try {
      localStorage.setItem('theme', theme)
    } catch {
      /* storage can be unavailable; the theme still applies for this visit */
    }
    set({ theme })
  },
  setDemoMode: (demoMode) => set({ demoMode }),
  setGroupTab: (groupTab) => set({ groupTab }),
  openBot: (botSheet) => set({ botSheet }),
  openMembers: (memberSheet) => set({ memberSheet }),
  setDraft: (id, text) => set((s) => ({ drafts: { ...s.drafts, [id]: text } })),
}))

export function applyTheme(theme: Theme) {
  // In "system" mode an explicit data-theme set by a host page (e.g. an artifact viewer) wins over the OS setting.
  const host = document.documentElement.dataset.theme
  const systemDark = host === 'dark' || (host !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  document.documentElement.classList.toggle('dark', dark)
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim()
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
  }
  if (bg) meta.content = bg
}
