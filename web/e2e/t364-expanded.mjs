// T-364: group and PM chat bubbles always render fully expanded, with no 展开详情/收起 toggle.
// VITE_DATA=mock pnpm build && node e2e/t364-expanded.mjs [screenshot-dir]
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ args: ['--single-process', '--no-zygote'] })
try {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId: 'UTC' })
  await page.route('http://cadora.test/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
  })
  const row = id => page.locator(`[data-message-id="${id}"]`)
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [project, view, probe] of [['ael', 'group', 'a8'], ['cadora', 'group', 'cad-kp'], ['ael', 'pm', null], ['cadora', 'pm', null]]) {
      await page.goto(`http://cadora.test/#/p/${project}/${view}`)
      const log = page.getByRole('log').first()
      await expect(log.locator('[data-message-id]').first()).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      // C1–C2: no message anywhere in the conversation carries a 展开详情 / 收起 fold toggle.
      await expect(log.getByRole('button', { name: '展开详情' })).toHaveCount(0)
      const bubbleToggles = await log.locator('[data-message-id]').evaluateAll(rows => rows
        .filter(r => !r.querySelector('article'))
        .flatMap(r => [...r.querySelectorAll('button')].filter(b => /^(展开|收起)/.test(b.textContent.trim())).map(b => `${r.dataset.messageId}: ${b.textContent.trim()}`)))
      expect(bubbleToggles).toEqual([])
      // C3: bubble text is neither clamped nor clipped (8px slack covers inline-chip touch targets, well under one line), and nothing overflows horizontally.
      const clipped = await log.locator('[data-message-id]').evaluateAll(rows => rows
        .filter(r => !r.querySelector('article'))
        .flatMap(r => [...r.querySelectorAll('*')]
          .filter(el => getComputedStyle(el).webkitLineClamp !== 'none' || (getComputedStyle(el).overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 8 && el.closest('[data-slot=message-bubble], .bg-muted')))
          .map(el => `${r.dataset.messageId}: ${el.className}`.slice(0, 120))))
      expect(clipped).toEqual([])
      const oversized = await page.locator('html, [role=log], [data-message-id], [data-slot=message-bubble]').evaluateAll(
        nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.outerHTML.slice(0, 120)))
      expect(oversized).toEqual([])
      if (probe === 'a8') await expect(row('a8')).toContainText('没有来源的旧记录保留原文。')
      if (probe === 'a8') await expect(row('a7')).toContainText('rules.md')
      if (probe === 'cad-kp') await expect(row('cad-kp').locator('code')).toContainText('git worktree')
      if (out) await page.screenshot({ path: join(out, `${project}-${view}-${width}.png`) })
    }
    console.log(width, 'T-364 C1–C3 passed')
  }
} finally {
  await browser.close()
}
