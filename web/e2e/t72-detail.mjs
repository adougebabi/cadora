// VITE_DATA=mock vite build, then node e2e/t72-detail.mjs ../artifacts/T-72
import { chromium, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
// Check the raw HTML separately from React. BASE_URL uses the actual preview server.
const detailPath = '/tasks/T-70'
const html = process.env.BASE_URL
  ? await fetch(new URL(detailPath, process.env.BASE_URL)).then(response => {
      expect(response.status).toBe(200)
      return response.text()
    })
  : await readFile(join(dist, detailPath + '.html'), 'utf8')
const requiredLabels = [
  '任务列表', 'T-70', '重新指派', '暂停运行', '查看 Trace 日志', '更多操作',
  '设计方案', '判断依据', '涉及组件', '修改范围', '验收标准', '自动生成',
  '运行记录', '执行日志', '暂无运行记录', '执行智能体', '代码上下文', '参考附件',
]
for (const label of requiredLabels) expect(html, `GET ${detailPath} 缺少「${label}」`).toContain(label)
expect(html.match(/待验证/g)).toHaveLength(6)
expect(html.match(/type="checkbox"/g)).toHaveLength(6)

const browser = await chromium.launch()
try {
  for (const width of [375, 768, 1440]) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: 960 }, hasTouch: width < 1024, serviceWorkers: 'block' })
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      await page.addInitScript(t => localStorage.setItem('theme', t), theme)
      await page.route('http://cadora.test/**', route => {
        const path = new URL(route.request().url()).pathname
        if (path === detailPath) return route.fulfill({ contentType: 'text/html', body: html })
        return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
      })
      await page.goto('http://cadora.test' + detailPath)
      await expect(page).toHaveURL('http://cadora.test/#/p/cadora/task/T-70')
      // Wait for the interactive route to replace the server-rendered task.
      await expect(page.locator('#root > main')).toHaveCount(0)
      await expect(page.getByRole('button', { name: '重新指派' })).toBeVisible()
      await expect(page.getByRole('checkbox')).toHaveCount(6)
      await expect(page.getByText('待验证', { exact: true })).toHaveCount(6)
      await expect(page.getByText(/暂无运行记录/)).toBeVisible()
      if (process.argv[2] && width < 1440) {
        await page.screenshot({ path: join(process.argv[2], `T-70-${width}-${theme}.png`), fullPage: true })
      }
      await page.goto('http://cadora.test/#/p/cc/task/T-19')
      await expect(page.getByText('进行中', { exact: true }).first()).toBeVisible()
      expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'dark')
      const toolbar = page.locator('header').filter({ hasText: '任务列表' })
      await expect(toolbar.getByRole('button')).toHaveCount(4)
      await expect(toolbar).toContainText('T-19')
      await expect(page.getByRole('checkbox')).toHaveCount(2)
      await expect(page.getByText('2 条标准 · 自动生成')).toBeVisible()
      const titles = page.locator('main section > header h2')
      await expect(titles).toHaveText([/设计方案/, /验收标准/, /执行日志/, /执行智能体/, /代码上下文/, /参考附件/])
      const first = await titles.first().boundingBox()
      const side = await titles.nth(3).boundingBox()
      expect(side.x > first.x).toBe(width !== 375)
      const tops = await toolbar.getByRole('button').evaluateAll(bs => bs.map(b => b.getBoundingClientRect().top))
      expect(new Set(tops).size).toBe(1)
      await page.evaluate(() => document.fonts.ready)
      const overflow = await page.locator('main *').evaluateAll(els => els.filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map(e => e.className))
      expect(overflow).toEqual([])
      if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], `task-${width}-${theme}.png`), fullPage: true, timeout: 5000 })
      await toolbar.getByText('查看 Trace 日志').click()
      await expect(page.getByRole('dialog').locator('pre')).toContainText('准备工作区')
      await page.keyboard.press('Escape')
      await toolbar.getByText('重新指派').click()
      await expect(page.getByRole('dialog').locator('select')).toBeVisible()
      await page.keyboard.press('Escape')
      await page.goto('http://cadora.test/#/p/cadora/task/T-48')
      await expect(page.getByText(/暂无运行记录/)).toBeVisible()
      await expect(page.getByText('暂无参考附件')).toBeVisible()
      expect(errors).toEqual([])
      console.log(width, theme, 'OK')
      await page.close()
    }
  }
} finally {
  await browser.close()
}
