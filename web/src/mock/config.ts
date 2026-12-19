import { inboxMode } from './inbox.ts'

export const demoCredentials = { user: 'demo', password: 'cadora-demo' } as const

// The entry document stays the same across hash routes and reloads.
export const isDemoEntry = globalThis.location?.pathname?.endsWith('/demo.html') ?? false

export function demoStorageKey(key: string) {
  return isDemoEntry ? `demo:${key}` : key
}

export function inboxHistoryStorageKey() {
  const demo = isDemoEntry || import.meta.env?.VITE_DATA === 'mock'
  if (!demo) return 'cadora.inbox.handled'
  return inboxMode() === 'empty' ? 'demo:cadora.inbox.handled.empty' : 'demo:cadora.inbox.handled'
}
