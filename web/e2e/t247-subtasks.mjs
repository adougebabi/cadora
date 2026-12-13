// Run from web with node e2e/t247-subtasks.mjs
import { chromium, expect } from '@playwright/test'
import { fixture } from './t231-fixture.mjs'
import { build } from 'vite'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

Object.assign(fixture[2], { title: '运行状态与依赖任务完成后的自动重试机制', queueWait: true, waiting: '依赖 T-230，完成后自动重试' })
const out = resolve('../artifacts/T-247')
await mkdir(out, { recursive: true })
process.env.VITE_DATA = 'mock'
const dir = resolve('node_modules/.t247-preview')
await build({
  logLevel: 'error', build: { outDir: dir, emptyOutDir: false },
  plugins: [{
    name: 'parent-fixture', enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/src/mock/data.ts')) return code + '\ntasks.push(...' + JSON.stringify(fixture) + ')'
    },
  }],
})
const browser = await chromium.launch()
try {
  for (const width of [768, 375, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 1050 }, serviceWorkers: 'block' })
    await page.route('http://cadora.test/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: resolve(dir, path === '/' ? 'index.html' : path.slice(1)) })
    })
    await page.goto('http://cadora.test/#/p/cc/group?tab=board')
    if (width < 1024) await page.locator('[data-lane-tab=doing]').click({ timeout: 8000 })
    const card = page.locator('li[data-task-id="T-206"]')
    const toggle = card.locator('[data-subtask-toggle]')
    await expect(toggle).toBeVisible()
    const widths = () => page.locator('[data-lane-list]').evaluateAll(nodes => nodes.map(n => n.clientWidth))
    const before = await widths()
    await toggle.click()
    await page.waitForTimeout(500)
    await card.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: resolve(out, 'board-' + width + '.png') })
    const rows = card.locator('[data-subtask-id]')
    const fields = card.locator('[data-subtask-id="T-208"] a .truncate')
    expect(await widths()).toEqual(before)
    expect(new Set(before).size).toBe(1)
    const sizes = await rows.evaluateAll(nodes => nodes.map(row => ({
      height: row.clientHeight, overflow: row.scrollWidth > row.clientWidth,
    })))
    expect(sizes).toHaveLength(5)
    expect(new Set(sizes.map(row => row.height)).size).toBe(1)
    expect(sizes.some(row => row.overflow)).toBe(false)
    await expect(fields).toHaveCount(2)
    const [title, reason] = await fields.evaluateAll(nodes => nodes.map(el => ({
      width: el.clientWidth, clipped: el.scrollWidth > el.clientWidth,
      lines: Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)),
    })))
    for (const field of [title, reason]) {
      expect(field.lines).toBe(1)
      expect(field.clipped).toBe(width !== 768)
    }
    if (width !== 768) expect(title.width).toBeGreaterThan(reason.width)
    if (width === 1280) {
      for (const field of await fields.all()) {
        const box = await field.boundingBox()
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        const tip = page.getByRole('tooltip')
        await expect(tip).toHaveText(await field.innerText())
        await expect(field).toHaveAttribute('aria-describedby', await tip.getAttribute('id'))
        const popup = await tip.boundingBox()
        expect(popup.y + popup.height <= box.y || popup.y >= box.y + box.height).toBe(true)
      }
    }
    await toggle.click()
    await page.waitForTimeout(500)
    expect(await widths()).toEqual(before)
  }
} finally {
  await browser.close()
}
