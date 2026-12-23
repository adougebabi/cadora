// T-730: automation page header matches the project task board at every supported viewport.
// Run with a built mock app available at BASE_URL_PREVIEW, or with `pnpm build` output in web/dist.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

const base = process.env.BASE_URL_PREVIEW ?? 'http://cadora.test'
const widths = [375, 390, 500, 768, 1024, 1280, 1440]
const routes = {
  automation: '/#/p/cadora/automations',
  board: '/#/p/cadora/group?tab=board',
}
const evidenceDir = process.env.CADORA_EVIDENCE_DIR ?? '/tmp'
await mkdir(evidenceDir, { recursive: true })

const browser = await chromium.launch()
try {
  for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width <= 768 })
    const headers = {}
    for (const [name, path] of Object.entries(routes)) {
      await page.goto(new URL(path, base).href)
      const title = name === 'automation' ? /自动化$/ : /(?:任务看板|看板(?: \(\d+\))?)$/
      const header = page.getByRole('main').locator('header').filter({ has: page.getByRole('heading', { level: 1, name: title }) }).first()
      await expect(header).toBeVisible()
      headers[name] = await header.evaluate(element => {
        const rect = element.getBoundingClientRect()
        const main = element.closest('main').getBoundingClientRect()
        const style = getComputedStyle(element)
        const heading = element.querySelector('h1')
        return {
          height: rect.height,
          left: rect.left - main.left,
          bottom: rect.bottom - main.top,
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
          borderBottomWidth: style.borderBottomWidth,
          borderBottomStyle: style.borderBottomStyle,
          borderBottomColor: style.borderBottomColor,
          titleSize: getComputedStyle(heading).fontSize,
          titleLineHeight: getComputedStyle(heading).lineHeight,
          titleClientHeight: heading.getBoundingClientRect().height,
        }
      })
      if (width === 1280 || width === 390) {
        await header.screenshot({ path: `/tmp/t730-${name}-${width}.png` })
        if (name === 'automation') {
          await page.screenshot({ path: `${evidenceDir}/t730-automation-${width}.png`, fullPage: true })
        }
      }
    }
    assert.deepEqual(headers.automation, headers.board, `${width}px automation header must match task board`)
    await page.close()
  }

  // Build side-by-side evidence images from the captured header crops.
    const { readFile, writeFile } = await import('node:fs/promises')
  for (const width of [1280, 390]) {
    const [automation, board] = await Promise.all([
      readFile(`/tmp/t730-automation-${width}.png`),
      readFile(`/tmp/t730-board-${width}.png`),
    ])
    const data = buffer => `data:image/png;base64,${buffer.toString('base64')}`
    const compose = await browser.newPage({ viewport: { width: width * 2, height: 160 } })
    await compose.setContent(`<div style="display:flex;align-items:flex-start"><img src="${data(automation)}"><img src="${data(board)}"></div>`)
    await writeFile(`${evidenceDir}/t730-header-comparison-${width}.png`, await compose.screenshot())
    await compose.close()
  }
} finally {
  await browser.close()
}
