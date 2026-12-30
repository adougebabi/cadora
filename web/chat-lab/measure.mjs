// Compare identical initial snapshots. Never run against a production host.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
const b = await chromium.launch()
try {
  const p = await b.newPage()
  const stamp = '1798500000000'
  await p.addInitScript(() => {
    window.addEventListener('message', (e) => {
      if (e.origin === location.origin && e.data?.kind === 'lab-data') window.initialSnapshot = e.data.snapshot
    })
  })
  for (const [scene, chat, width] of [
    ['field', 'group', 1360],
    ['field', 'group', 390],
    ['field', 'pm', 390],
    ['dispatch', 'pm', 390],
    ['closed', 'group', 390],
    ['live', 'group', 390],
    ['logs', 'group', 1360],
    ['mixed', 'group', 1360],
  ]) {
    await p.setViewportSize({ width, height: width === 390 ? 844 : 852 })
    const out = []
    let initial
    for (const mode of ['original', 'style', 'rules']) {
      await p.goto(
        'http://127.0.0.1:5186/chat-lab/frame.html?' +
          new URLSearchParams({ scene, mode, chat, seed: '810', at: stamp }) +
          '#/p/cadora/' +
          chat,
      )
      await p.locator('[role=log]').waitFor()
      await p.waitForFunction(() => window.initialSnapshot)
      const sample = await p.evaluate(() => JSON.stringify(window.initialSnapshot.messages))
      if (initial) assert.ok(initial === sample, '三版的原始消息不一致：' + scene)
      initial = sample
      const metrics = await p.evaluate(async () => {
        await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const log = document.querySelector('[role=log]')
        return [
          window.initialSnapshot.messages.length,
          log.scrollHeight,
          log.querySelectorAll('details[data-status-process]:not([open])').length,
          log.scrollWidth - log.clientWidth,
        ]
      })
      out.push(metrics.join('/'))
      if (mode === 'rules') assert.equal(metrics[3], 0, '候选版横向溢出：' + scene)
    }
    console.log(scene, chat, width, ...out)
  }
} finally {
  await b.close()
}
