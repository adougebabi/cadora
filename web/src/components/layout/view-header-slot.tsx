import { useSyncExternalStore } from 'react'

// The view header owns one slot pages can portal their toolbar into (Cadora Work Views W04: the board's
// filters, search and 新建任务 sit in the 48px header). A tiny store so pages see the element once it mounts.
let slot: HTMLElement | null = null
const listeners = new Set<() => void>()
export function setViewHeaderSlot(element: HTMLElement | null) {
  if (slot === element) return
  slot = element
  listeners.forEach(listener => listener())
}
export function useViewHeaderSlot() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, () => slot, () => null)
}
