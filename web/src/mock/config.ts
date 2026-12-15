export const demoCredentials = { user: 'demo', password: 'cadora-demo' } as const

// The entry document stays the same across hash routes and reloads.
export const isDemoEntry = globalThis.location?.pathname?.endsWith('/demo.html') ?? false

export function demoStorageKey(key: string) {
  return isDemoEntry ? `demo:${key}` : key
}
