import { create } from 'zustand'

/** Whether server-sent change notifications are arriving right now. While they are not, live views poll. */
export const useLive = create<{ live: boolean }>(() => ({ live: false }))

export const setLive = (live: boolean) => useLive.setState({ live })
