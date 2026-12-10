// Picks the data source: the real control plane, or the in-memory demo (VITE_DATA=mock, used for the published demo page).
import { httpApi } from './http'
import { api as mockApi } from '@/mock/api'

export const isMock = import.meta.env.VITE_DATA === 'mock'
export const api: typeof httpApi = isMock ? (mockApi as unknown as typeof httpApi) : httpApi
