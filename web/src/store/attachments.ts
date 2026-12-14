import { create } from 'zustand'
import type { ChatImage } from '@/lib/types'
import type { Rejected } from '@/lib/images'

/** An image waiting in the composer. It is uploaded as its own object as soon as it is added. */
export interface PendingImage {
  /** Client-side key (stable across upload retries). */
  key: string
  name: string
  size: number
  /** Object URL of the local file, or the server URL for images put back from a failed message. */
  previewUrl: string
  status: 'uploading' | 'done' | 'failed'
  /** Set once uploaded: the stored object the message will refer to. */
  image?: ChatImage
  error?: string
  /** Kept for retrying a failed upload. */
  file?: File
  uploadConversation?: string
}

/** The inline notice above the textarea (design t-13: role="alert", never a toast). */
export interface AttachNotice {
  title: string
  detail?: string
  items?: Rejected[]
}

interface AttachState {
  byConv: Record<string, PendingImage[]>
  notice: Record<string, AttachNotice | null>
  /** Conversation whose send is waiting for uploads to finish. */
  sendWhenReady: Record<string, boolean>
  add: (conversationId: string, items: PendingImage[]) => void
  update: (conversationId: string, key: string, patch: Partial<PendingImage>) => void
  remove: (conversationId: string, key: string) => void
  clear: (conversationId: string) => void
  setNotice: (conversationId: string, notice: AttachNotice | null) => void
  setSendWhenReady: (conversationId: string, on: boolean) => void
}

export const EMPTY_PENDING: PendingImage[] = []

let seq = 0
export function nextAttachKey(): string {
  return `att-${++seq}-${Date.now().toString(36)}`
}

function revoke(p: PendingImage) {
  if (p.previewUrl.startsWith('blob:') && p.file) URL.revokeObjectURL(p.previewUrl)
}

export const useAttachments = create<AttachState>((set) => ({
  byConv: {},
  notice: {},
  sendWhenReady: {},
  add: (id, items) => set((s) => ({ byConv: { ...s.byConv, [id]: [...(s.byConv[id] ?? []), ...items] } })),
  update: (id, key, patch) =>
    set((s) => {
      const list = s.byConv[id]
      if (!list) return s
      return { byConv: { ...s.byConv, [id]: list.map((p) => (p.key === key ? { ...p, ...patch } : p)) } }
    }),
  remove: (id, key) =>
    set((s) => {
      const list = s.byConv[id] ?? []
      const gone = list.find((p) => p.key === key)
      if (gone) revoke(gone)
      return { byConv: { ...s.byConv, [id]: list.filter((p) => p.key !== key) } }
    }),
  // After a send the previews stay referenced by nothing; uploaded images are shown from the server from now on.
  clear: (id) =>
    set((s) => {
      ;(s.byConv[id] ?? []).forEach(revoke)
      return { byConv: { ...s.byConv, [id]: [] }, sendWhenReady: { ...s.sendWhenReady, [id]: false } }
    }),
  setNotice: (id, notice) => set((s) => ({ notice: { ...s.notice, [id]: notice } })),
  setSendWhenReady: (id, on) => set((s) => ({ sendWhenReady: { ...s.sendWhenReady, [id]: on } })),
}))
