import test from 'node:test'

test('C3: PC second rows share one SubHeaderBar with capsule chips', async () => {
  await import('./regression/t620-subheader-unify.mjs')
})
