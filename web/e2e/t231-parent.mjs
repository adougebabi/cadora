// From web/ run node e2e/t231-parent.mjs
import { chromium, expect } from '@playwright/test'
import { fixture } from './t231-fixture.mjs'
import { build } from 'vite'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const out = resolve('../artifacts/T-231')
await mkdir(out, { recursive: true })
process.env.VITE_DATA = 'mock'
const dir = resolve('node_modules/.t231-preview')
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
  for (const width of [375, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 1050 }, serviceWorkers: 'block' })
    await page.route('http://cadora.test/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: resolve(dir, path === '/' ? 'index.html' : path.slice(1)) })
    })
    await page.goto('http://cadora.test/#/p/cc/group?tab=board')
    await page.locator('[data-lane-tab=doing]').click({ timeout: 8000 })
    const card = page.locator('li[data-task-id="T-206"]')
    await expect(card.locator('[data-subtask-progress="1/5"]')).toBeVisible()
    await expect(card).toContainText('同步检查失败')
    await expect(card).toContainText('已取消：本期暂缓导出')
    const count = page.getByTestId('lane-tab-count-doing')
    const top = await page.locator('li[data-task-id]').count()
    await expect(count).toHaveText(String(top))
    await card.locator('[data-subtask-toggle]').click()
    await expect(card.locator('[data-subtask-id="T-208"]')).toContainText('验收中')
    await expect(card.locator('[data-subtask-id="T-209"]')).toContainText('合并中')
    await expect(count).toHaveText(String(top))
    await card.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: resolve(out, 'board-' + width + '.png') })
  }
} finally {
  await browser.close()
}
