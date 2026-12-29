import { restoreImages } from '@/lib/attach'
import type { ChatImage } from '@/lib/types'
import { demoStorageKey } from '@/mock/config'
import { useAttachments } from './attachments'
import { useUi } from './ui'

const key = demoStorageKey('cadora:reload-drafts')

export function saveReloadDrafts(user?: string) {
  if (!user) return
  const images: Record<string, ChatImage[]> = {}
  for (const [id, items] of Object.entries(useAttachments.getState().byConv)) {
    images[id] = items.flatMap((item) => item.image ? [item.image] : [])
  }
  try {
    sessionStorage.setItem(key, JSON.stringify({ user, drafts: useUi.getState().drafts, images }))
  } catch { /* storage unavailable in sandboxed previews */ }
}

export function restoreReloadDrafts(user: string) {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    sessionStorage.removeItem(key)
    const saved = JSON.parse(raw)
    if (saved.user !== user) return
    for (const [id, text] of Object.entries(saved.drafts)) {
      if (typeof text === 'string') useUi.getState().setDraft(id, text)
    }
    for (const [id, images] of Object.entries(saved.images)) {
      if (Array.isArray(images)) restoreImages(id, images)
    }
  } catch {
    // Blocked session storage or an invalid snapshot must not prevent startup.
  }
}
