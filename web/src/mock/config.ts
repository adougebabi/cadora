export const demoCredentials = { user: 'demo', password: 'cadora-demo' } as const

// The entry document stays the same across hash routes and reloads.
export const isDemoEntry = globalThis.location?.pathname?.endsWith('/demo.html') ?? false

export function demoStorageKey(key: string) {
  return isDemoEntry ? `demo:${key}` : key
}

export function isEmptyInboxDemo() {
  return new URLSearchParams(globalThis.location?.search).get('inbox') === 'empty'
}

export function inboxHistoryStorageKey() {
  const demo = isDemoEntry || import.meta.env?.VITE_DATA === 'mock'
  return demoStorageKey(demo && isEmptyInboxDemo() ? 'cadora.inbox.handled.empty' : 'cadora.inbox.handled')
}
