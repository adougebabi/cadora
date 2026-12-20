import test from 'node:test'

test('C2: the PC knowledge second row leaves no gap under the header', async () => {
  await import('./regression/t620-knowledge-sticky-gap.mjs')
})
