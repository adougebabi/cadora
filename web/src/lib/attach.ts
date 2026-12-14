// One path for images coming from paste, drop and the file picker (design t-13, C6): check → preview → upload.
import { useCallback } from 'react'
import { api } from './backend'
import { ApiError } from './http'
import { checkImageFiles, fileLabel, MAX_IMAGES, resolveImageMime } from './images'
import type { ChatImage } from './types'
import { EMPTY_PENDING, nextAttachKey, useAttachments, type PendingImage } from '@/store/attachments'

/** Clipboard screenshots arrive as "image.png"; give them a dated name so the viewer and the server have something readable. */
function named(f: File): File {
  const mime = resolveImageMime(f)
  if (f.name && f.name !== 'image.png') {
    if (!f.type && mime) {
      try {
        return new File([f], f.name, { type: mime, lastModified: f.lastModified })
      } catch {
        return f
      }
    }
    return f
  }
  const ext = ((mime || f.type).split('/')[1] ?? 'png').replace('jpeg', 'jpg')
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const name = `截图 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.${ext}`
  try {
    return new File([f], name, { type: mime || f.type, lastModified: f.lastModified })
  } catch {
    return f
  }
}

function uploadError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return '登录已过期，重新登录后再传'
    if (err.status >= 500) return '服务暂时不可用，稍后点「重试」再传一次'
    if (err.message) return err.message
  }
  return '网络中断了。点缩略图上的「重试」再传一次，或者移除它'
}

async function upload(conversationId: string, key: string, file: File, uploadConversation = conversationId) {
  const st = useAttachments.getState()
  st.update(conversationId, key, { status: 'uploading', error: undefined })
  try {
    const image = await api.uploadImage(uploadConversation, file)
    useAttachments.getState().update(conversationId, key, { status: 'done', image })
  } catch (err) {
    const error = uploadError(err)
    // Refused by the server's own check (type, size): retrying cannot help, so it leaves the tray with a notice.
    if (err instanceof ApiError && (err.status === 413 || err.status === 415 || err.status === 400)) {
      useAttachments.getState().remove(conversationId, key)
      useAttachments.getState().setNotice(conversationId, { title: '这个文件没有添加', items: [{ name: file.name, reason: error }] })
      return
    }
    useAttachments.getState().update(conversationId, key, { status: 'failed', error })
  }
}

/** Adds files from any source. Non-images, over-size files and extras beyond the cap are refused with a reason. */
export function addImageFiles(conversationId: string, files: File[], uploadConversation?: string) {
  if (files.length === 0) return
  const st = useAttachments.getState()
  const waiting = st.byConv[conversationId] ?? EMPTY_PENDING
  const { accepted, rejected } = checkImageFiles(files.map(named), waiting.length)
  if (uploadConversation && rejected.length) {
    st.setNotice(conversationId, files.length + waiting.length > MAX_IMAGES
      ? { title: `每条修改意见最多 ${MAX_IMAGES} 张图片` }
      : { title: '这批文件没有添加', items: rejected })
    return
  }
  if (rejected.length) {
    st.setNotice(conversationId, {
      title: rejected.length === 1 && accepted.length === 0 ? '这个文件没有添加' : accepted.length ? `${rejected.length} 个文件没有添加，其余 ${accepted.length} 张已加入` : `${rejected.length} 个文件没有添加`,
      items: rejected,
    })
  } else {
    st.setNotice(conversationId, null)
  }
  const items: PendingImage[] = accepted.map((f) => ({ key: nextAttachKey(), name: fileLabel(f), size: f.size, previewUrl: URL.createObjectURL(f), status: 'uploading', file: f, uploadConversation }))
  if (items.length) st.add(conversationId, items)
  items.forEach((it) => void upload(conversationId, it.key, it.file!, it.uploadConversation))
}

/** Total unique images the composer would hold if `images` were restored into it. */
export function restoredImageCount(conversationId: string, images: ChatImage[]): number {
  const waiting = useAttachments.getState().byConv[conversationId] ?? EMPTY_PENDING
  const have = new Set(waiting.map((p) => p.image?.id).filter(Boolean))
  const unique = images.filter((im) => !have.has(im.id))
  return waiting.length + unique.length
}

/** Puts already-uploaded images back into the composer (up to MAX_IMAGES). */
export function restoreImages(conversationId: string, images: ChatImage[]): { restored: number; skipped: number } {
  const st = useAttachments.getState()
  const waiting = st.byConv[conversationId] ?? EMPTY_PENDING
  const have = new Set(waiting.map((p) => p.image?.id).filter(Boolean))
  const unique = images.filter((im) => !have.has(im.id))
  const room = Math.max(0, MAX_IMAGES - waiting.length)
  const chosen = unique.slice(0, room)
  const items: PendingImage[] = chosen.map((im) => ({
    key: nextAttachKey(),
    name: im.name,
    size: im.size,
    previewUrl: api.imageUrl(im.id),
    status: 'done',
    image: im,
  }))
  if (items.length) st.add(conversationId, items)
  return { restored: chosen.length, skipped: unique.length - chosen.length }
}

export function retryUpload(conversationId: string, key: string) {
  const p = useAttachments.getState().byConv[conversationId]?.find((x) => x.key === key)
  if (p?.file) void upload(conversationId, key, p.file, p.uploadConversation)
}

export function useAddImages(conversationId: string) {
  return useCallback((files: File[]) => addImageFiles(conversationId, files), [conversationId])
}
