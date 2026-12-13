// VITE_DATA=mock vite build && node e2e/t211-knowledge.mjs
import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const out = '../artifacts/T-211'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
try {
  for (const width of [375, 390, 768, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 }, hasTouch: width < 768, serviceWorkers: 'block',
    })
    await page.route('http://cadora.test/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: resolve('dist', path === '/' ? 'index.html' : path.slice(1)) })
    })
    await page.goto('http://cadora.test/#/p/cadora/knowledge?tab=library')
    const tabs = page.getByRole('tablist', { name: '项目知识' }).getByRole('tab')
    await expect(tabs).toHaveText([/待审提案/, /生效知识库/, /变更历史/])
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('协作与流程规范').first()).toBeVisible()
    await expect(page.locator('body')).not.toContainText('直接写进仓库')
    const refresh = page.getByRole('button', { name: '刷新知识' })
    await expect(refresh).toBeEnabled()
    const add = page.getByRole('button', { name: '新增规则' })
    await expect(add).toBeVisible()
    if (width <= 390) {
      const top = (await tabs.first().boundingBox()).y
      for (const button of [refresh, add]) {
        const rect = await button.boundingBox()
        expect(rect.y + rect.height).toBeLessThanOrEqual(top)
      }
      await expect(page.getByRole('button', { name: '更多', exact: true })).toHaveCount(0)
    }
    await page.screenshot({ path: out + '/knowledge-' + width + '.png', animations: 'disabled' })
    await refresh.click()
    await expect(refresh).toBeEnabled()
    await add.click()
    await expect(page.getByRole('dialog', { name: '新增规则' })).toBeVisible()
    await page.close()
  }
} finally {
  await browser.close()
}
