import type { Space } from '@/lib/types'

/** T-824 variants of the T-816 unknown-share mock scenario. */
export type SlotUnknownShape = 'missing' | 'null'

export function slotUnknownShape(): SlotUnknownShape | undefined {
  const query = globalThis.location?.hash.split('?')[1]
  const value = query ? new URLSearchParams(query).get('mock-slot-shares') : null
  return value === 'slots-missing' || value === 'slots-null' ? value.slice('slots-'.length) as SlotUnknownShape : undefined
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
