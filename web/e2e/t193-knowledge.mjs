// VITE_DATA=mock vite build && node e2e/t193-knowledge.mjs dist ../artifacts/T-193
import { chromium, expect } from '@playwright/test'
import { join, resolve } from 'node:path'

const [build = 'dist', out] = process.argv.slice(2)
const browser = await chromium.launch()
try {
  for (const width of [375, 768, 1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 900 : 1024 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://cadora.test/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: join(resolve(build), path === '/' ? 'index.html' : path) })
    })
    await page.goto('http://cadora.test/#/p/cadora/knowledge')
    const tabs = page.getByRole('tablist', { name: '项目知识' }).getByRole('tab')
    await expect(tabs).toHaveText([/待审提案/, /生效知识库/, /变更历史/])
    async function checkToolbar(library = false) {
      const controls = [
        tabs.nth(0), tabs.nth(1), tabs.nth(2), page.getByLabel('刷新知识'),
        page.getByRole('button', { name: '新增规则' }),
      ]
      if (library) controls.push(page.getByLabel('搜索规则'), page.getByRole('button', { name: '规则目录' }))
      await expect(page.getByLabel('刷新知识')).toBeVisible()
      const centers = await Promise.all(controls.map(control => control.evaluate(el => {
        const rect = el.getBoundingClientRect()
        return rect.top + rect.height / 2
      })))
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2)
      await expect(page.getByText(/已留空|智能体在线/)).toHaveCount(0)
    }
    if (width >= 1280) await checkToolbar()
    // Approve a mock proposal so only the ops domain exceeds the limit.
    const proposal = page.getByRole('article').filter({ hasText: '空间资源清理' })
    await proposal.getByRole('button', { name: '写入仓库' }).click()
    const ops = page.getByRole('region', { name: '环境与运维规范' })
    const more = ops.getByText('查看全部 4 条')
    await expect(more).toBeVisible()
    async function checkExpansion() {
      const url = page.url()
      const other = page.getByRole('region', { name: '协作与流程规范' })
      await expect(ops.locator('li')).toHaveText([/空间资源清理/, /父子任务/, /运行失败/])
      await expect(page.getByText(/查看全部 .* 条/)).toHaveCount(1)
      const toggle = ops.locator('h3 button')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await more.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(ops.locator('li')).toHaveCount(4)
      await expect(other.locator('li')).toHaveCount(3)
      expect(page.url()).toBe(url)
      await ops.getByText('收起', { exact: true }).click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(page.url()).toBe(url)
      await expect(ops.locator('li')).toHaveCount(3)
    }
    if (width >= 1280) await checkExpansion()
    await tabs.nth(1).click()
    const list = page.getByRole('region', { name: '规则列表' })
    await expect(list).toBeVisible()
    await expect(more).toBeVisible()
    await expect(list.locator('ul')).toHaveCount(3)
    for (const group of await list.locator('ul').all()) await expect(group.locator('li')).toHaveCount(3)
    if (width >= 1280) {
      await checkToolbar(true)
      await checkExpansion()
      await list.evaluate(el => { el.scrollTop = 0 })
    }
    await page.locator('[data-slot=skeleton]').first().waitFor({ state: 'hidden' })
    if (out) await page.screenshot({ path: `${out}/knowledge-${width}.png` })
    if (width >= 1280) {
      await page.getByRole('button', { name: '规则目录' }).click()
      await expect(page.getByRole('navigation', { name: '规则目录' })).toBeVisible()
      await page.getByRole('button', { name: '返回分组' }).click()
      await page.getByLabel('搜索规则').fill('空间资源清理')
      await expect(list.locator('li')).toHaveCount(1)
      await list.locator('li button').click()
      await expect(page.getByRole('region', { name: '规则详情' })).toContainText('空间资源清理')
      await tabs.nth(2).click()
      await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true')
      await checkToolbar()
    } else {
      await more.click()
      await expect(list.locator('li')).toHaveCount(4)
      await page.getByRole('button', { name: '返回分组' }).click()
      await expect(ops.locator('li')).toHaveCount(3)
    }
    expect(errors).toEqual([])
    console.log(width, 'passed')
    await page.close()
  }
} finally {
  await browser.close()
}
