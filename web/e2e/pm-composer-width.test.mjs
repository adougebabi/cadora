import test from 'node:test'

test('T-621 C2: the PM composer shares both edges of the desktop message column', async () => {
  await import('./regression/t621-pm-column.mjs')
})
