import type { PrototypeScreenshot } from './types'

/** The pages a code-mode design was screenshotted on, in order, each once (with the screenshot's name). */
export function previewPages(shots: PrototypeScreenshot[] | undefined): { path: string; name: string }[] {
  const seen = new Set<string>()
  const out: { path: string; name: string }[] = []
  for (const s of shots ?? []) {
    if (!s.path || seen.has(s.path)) continue
    seen.add(s.path)
    out.push({ path: s.path, name: s.name })
  }
  return out
}

/**
 * Where the clickable preview shows a page: the static build has one entry page, so a hash route
 * (/#/p/demo/group) opens on it; any other path opens the entry page.
 */
export function previewSrc(siteUrl: string, path?: string): string {
  const entry = siteUrl
  if (!path) return entry
  const hash = path.startsWith('/#') ? path.slice(1) : path.startsWith('#') ? path : ''
  return hash ? entry + hash : entry
}
