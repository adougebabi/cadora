import test from 'node:test'

test('T-621 C3: the zero-token PM reply has a visible placeholder and minimum size', async () => {
  await import('./regression/t621-pm-waiting-reply.mjs')
})
