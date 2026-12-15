// Select the data source before the first session check.
import { httpApi } from './http'
import { api as mockApi } from '@/mock/api'
import { isDemoEntry } from '@/mock/config'
import type { Me } from './types'

export const isMock = isDemoEntry || import.meta.env.VITE_DATA === 'mock'
type Backend = Omit<typeof httpApi, 'me'> & { me: () => Promise<Me | null> }
export const api: Backend = isMock ? (mockApi as unknown as Backend) : httpApi
