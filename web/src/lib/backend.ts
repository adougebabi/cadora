// Select the data source before the first session check.
import { httpApi } from './http'
import { api as mockApi, mockInboxSnapshot } from '@/mock/api'
import { isDemoEntry } from '@/mock/config'
import { createInboxHistory } from '@/mock/inbox'
import type { KnowledgeView, Me, PrototypeInfo } from './types'

export const isMock = isDemoEntry || import.meta.env.VITE_DATA === 'mock'
// The old single-engine settings endpoint has no frontend callers.
type Backend = Omit<typeof httpApi, 'me' | 'prototypeInfo' | 'knowledge' | 'saveEngineApi'> & {
  me: () => Promise<Me | null>
  prototypeInfo: (id: string) => Promise<PrototypeInfo | null>
  knowledge: (id: string) => Promise<KnowledgeView | null>
}
export const api: Backend = isMock ? mockApi : httpApi
export const { createAutomation, updateAutomation, deleteAutomation } = api
export const demoInboxSnapshot = isMock ? mockInboxSnapshot : undefined
export const demoInboxHistory = isMock ? createInboxHistory : undefined
