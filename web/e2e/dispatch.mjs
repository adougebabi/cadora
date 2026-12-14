// T-101 C1–C5, C-20 / P-04 / U-39. Build with VITE_DATA=mock.
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pdf = process.env.CADORA_PDF_CAPTURE === '1'
const click = target => pdf ? target.evaluate(el => el.click()) : target.click()
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
for (const width of [375, 768, 1280]) for (const theme of ['light', 'dark']) {
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote'] : [] })
  try {
    const page = await browser.newPage({ viewport: { width, height: 960 }, hasTouch: width < 1024, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(12000)
    await page.addInitScript(t => localStorage.setItem('theme', t), theme)
    await page.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url())
      return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
    })
    const url = origin + '/#/p/cadora/group?tab=chat'
    if (pdf) await page.addInitScript(() => {
      window.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 16)
      window.cancelAnimationFrame = clearTimeout
    })
    await page.goto(url)
    if (pdf) {
      await page.emulateMedia({ media: 'screen' })
      await page.addStyleTag({ content: '* { print-color-adjust: exact; -webkit-print-color-adjust: exact; }' })
    }
    const log = page.getByRole('log')
    const header = page.getByRole('button', { name: /本批派工 · 2 个任务/ })
    const batch = log.locator('article').filter({ has: header })
    const single = page.locator('[data-message-id="cad-g3"] article')
    async function capture(view) {
      if (!out) return
      const stem = join(out, `${theme}-${width}-${view}`)
      if (pdf) await page.pdf({ path: stem + '.pdf', width: width + 'px', height: '960px', printBackground: true, pageRanges: '1' })
      else await page.screenshot({ path: stem + '.png' })
    }
    await expect(header).toHaveCount(1)
    const queue = page.locator('[data-message-id="cad-queue"]')
    await expect(queue).toContainText('全部已入队，按依赖顺序自动调度')
    await expect(queue).toContainText('预计总耗时 ~26m')
    await click(queue.getByRole('button', { name: /^T-92/ }).first())
    await expect(queue.locator('article li')).toHaveCount(1)
    await click(queue.getByText('全部派工'))
    await expect(queue.locator('article li')).toHaveCount(3)
    await click(queue.getByText('查看全部派工及依赖链'))
    await expect(queue.getByText('前置任务', { exact: false }).first()).toContainText('T-48')
    await click(queue.getByText('收起派工及依赖链'))
    await expect(single).toContainText('@Codex Bot')
    await expect(single).toContainText('本批派工 · 1 个任务')
    await expect(page.locator('[data-message-id="cad-dispatch"]')).toContainText('@Codex Bot')
    await page.waitForTimeout(450)
    for (const open of [false, true]) {
      await click(header)
      await expect(header).toHaveAttribute('aria-expanded', String(open))
      await expect(batch.getByRole('button', { name: /^T-/ })).toHaveCount(open ? 2 : 0)
      await batch.evaluate(el => el.scrollIntoView({ block: 'center' }))
      expect(await log.evaluate(el => [el, ...el.querySelectorAll('article')].every(n => n.scrollWidth <= n.clientWidth + 1))).toBe(true)
      await capture(open ? 'open' : 'closed')
    }
    await click(batch.getByText('查看全部派工及依赖链'))
    await expect(batch).toContainText('原先派给 @DevOps Bot')
    await expect(batch).toContainText('改派至 @Codex Bot')
    await click(batch.getByText('收起派工及依赖链'))
    await single.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await capture('single')
    await click(header)
    await expect(header).toHaveAttribute('aria-expanded', 'false')
    await click(header)
    for (const id of ['T-49', 'T-50']) {
      if (id === 'T-50') {
        await page.goto(url)
        await page.reload()
        await expect(header).toHaveAttribute('aria-expanded', 'true')
      }
      await expect(header).toHaveAttribute('aria-expanded', 'true')
      await click(batch.getByRole('button', { name: new RegExp(id) }))
      await expect(page).toHaveURL(new RegExp('/task/' + id))
      await expect(page.locator('main')).toContainText(id)
    }
    console.log(theme, width, 'passed')
  } finally {
    await browser.close()
  }
}
