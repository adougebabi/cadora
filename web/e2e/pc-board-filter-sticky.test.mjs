import test from 'node:test'

test('C1: the PC board filter row stays pinned under the page header while scrolling', async () => {
  await import('./regression/t620-board-filter-sticky.mjs')
})
