// Chat image rules shared by paste, drop and the file picker (design t-13): one check, one message per reason.

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
export const IMAGE_ACCEPT = IMAGE_TYPES.join(',')
export const MAX_IMAGE_MB = 10
export const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024
export const MAX_IMAGES = 4

const EXT_TO_MIME: Record<string, (typeof IMAGE_TYPES)[number]> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

/** Resolves a file's MIME type, falling back to its extension when the OS omits file.type. */
export function resolveImageMime(f: { name?: string; type?: string }): string {
  const raw = (f.type ?? '').toLowerCase()
  if (raw) return raw
  const ext = (f.name ?? '').toLowerCase().split('.').pop() ?? ''
  return EXT_TO_MIME[ext] ?? ''
}

export interface Rejected {
  name: string
  reason: string
}

/** Human-readable size: 812 KB, 12.4 MB. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`
}

/** Display name for a file: clipboard screenshots often come without one. */
export function fileLabel(f: { name?: string; type?: string }): string {
  if (f.name) return f.name
  const [kind, sub] = (f.type ?? '').split('/')
  return kind === 'image' && sub ? `粘贴的图片.${sub.replace('jpeg', 'jpg')}` : '粘贴的文件'
}

function reasonFor(f: { name?: string; type?: string; size: number }): string | null {
  const type = resolveImageMime(f)
  const ext = (f.name ?? '').toLowerCase().split('.').pop() ?? ''
  if (!(IMAGE_TYPES as readonly string[]).includes(type)) {
    if (type === 'image/heic' || type === 'image/heif' || ext === 'heic' || ext === 'heif') return 'HEIC 格式暂不支持，在相册里导出为 JPG 再发'
    if (type.startsWith('image/')) return '这种图片格式不支持，换成 PNG、JPG、WebP 或 GIF'
    return '不是图片，只能发 PNG、JPG、WebP、GIF'
  }
  if (f.size > MAX_IMAGE_BYTES) return `有 ${formatBytes(f.size)}，超过单张 ${MAX_IMAGE_MB} MB 上限，压缩或裁剪后再发`
  if (f.size === 0) return '是空文件，换一张图片再发'
  return null
}

/**
 * Splits dropped/pasted/picked files into the ones to add and the ones refused with a reason.
 * `already` is how many images are waiting in the composer (the cap is per message).
 */
export function checkImageFiles<T extends { name?: string; type?: string; size: number }>(files: T[], already: number): { accepted: T[]; rejected: Rejected[] } {
  const accepted: T[] = []
  const rejected: Rejected[] = []
  for (const f of files) {
    const why = reasonFor(f)
    if (why) rejected.push({ name: fileLabel(f), reason: why })
    else if (already + accepted.length >= MAX_IMAGES) rejected.push({ name: fileLabel(f), reason: `一条消息最多 ${MAX_IMAGES} 张，剩下的分开发` })
    else accepted.push(f)
  }
  return { accepted, rejected }
}

/** Splits a file name for middle truncation (U-18): the tail (extension or last characters) always stays visible. */
export function splitName(name: string): [string, string] {
  if (name.length < 12) return [name, '']
  const dot = name.lastIndexOf('.')
  const cut = dot > 0 && name.length - dot <= 6 ? Math.max(dot - 4, 1) : name.length - 6
  return [name.slice(0, cut), name.slice(cut)]
}

/** Short format label for the viewer: PNG, JPEG, WebP, GIF. */
export function formatLabel(mime: string): string {
  return ({ 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP', 'image/gif': 'GIF' } as Record<string, string>)[mime] ?? mime.replace('image/', '').toUpperCase()
}

/**
 * Bubble size for a single image (design t-13): natural aspect ratio, width 132–240px (220px on phones),
 * height at most 240px. Unknown size → square.
 */
export function singleImageBox(width: number, height: number, maxWidth = 240): { width: number; ratio: string } {
  if (!width || !height) return { width: Math.min(200, maxWidth), ratio: '1 / 1' }
  const ar = width / height
  let w = Math.min(maxWidth, Math.max(132, width))
  if (w / ar > 240) w = Math.max(132, 240 * ar)
  // Very tall images are cropped to 240px high; very wide ones keep at least a 16:5 strip.
  const h = Math.max(Math.min(240, w / ar), w / (16 / 5))
  return { width: Math.round(w), ratio: `${Math.round(w)} / ${Math.round(h)}` }
}
