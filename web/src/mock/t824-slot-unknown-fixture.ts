import type { Space } from '@/lib/types'

/** T-824 slots variants layered onto T-816's `mock-slot-shares=unknown` scenario. */
export type SlotUnknownShape = 'missing' | 'null'

export function slotUnknownShape(): SlotUnknownShape | undefined {
  const query = globalThis.location?.hash.split('?')[1]
  if (!query) return undefined
  const params = new URLSearchParams(query)
  if (params.get('mock-slot-shares') !== 'unknown') return undefined
  const shape = params.get('mock-slot-count')
  return shape === 'missing' || shape === 'null' ? shape : undefined
}

export function withUnknownSlots(spaces: Space[], shape = slotUnknownShape()): Space[] {
  if (!shape) return spaces
  return spaces.map(space => {
    if (space.id !== 'demo-node-amber' && space.id !== 'demo-node-ivory') return space
    if (shape === 'missing') {
      const { slots: _slots, ...rest } = space
      return rest as Space
    }
    return { ...space, slots: null as unknown as number }
  })
}
