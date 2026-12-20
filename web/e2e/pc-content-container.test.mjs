import test from 'node:test'

test('C2: the seven PC pages share the centered reading width', async () => {
  await import('./regression/t619-reading-width.mjs')
})
