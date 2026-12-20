import test from 'node:test'

test('C1: the seven PC pages share the same header geometry', async () => {
  await import('./regression/t619-desktop-header.mjs')
})
