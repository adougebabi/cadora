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
for (const width of [375, 768, 1440]) for (const theme of ['light', 'dark']) {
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
    await expect(single).toContainText('改派至 @Codex Bot')
    await expect(single).not.toContainText('本批派工')
    await expect(page.locator('[data-message-id="cad-dispatch"]')).toContainText('指派至:Codex Bot')
    await page.waitForTimeout(450)
    for (const open of [false, true]) {
      if (open) await click(header)
      await expect(header).toHaveAttribute('aria-expanded', String(open))
      await expect(batch.getByRole('button', { name: /^T-/ })).toHaveCount(open ? 2 : 0)
      await log.evaluate(el => el.parentElement.scrollTop = 0)
      expect(await log.evaluate(el => [el, ...el.querySelectorAll('article')].every(n => n.scrollWidth <= n.clientWidth + 1))).toBe(true)
      await capture(open ? 'open' : 'closed')
    }
    await expect(batch).toContainText('原先派给 @DevOps Bot')
    await expect(batch).toContainText('改派至 @Codex Bot')
    await single.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await capture('single')
    await click(header)
    await expect(header).toHaveAttribute('aria-expanded', 'false')
    await click(header)
    for (const id of ['T-49', 'T-50']) {
      if (id === 'T-50') {
        await page.goto(url)
        await page.reload()
        await expect(header).toHaveAttribute('aria-expanded', 'false')
        await click(header)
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
