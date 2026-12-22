// cadora: T-724 C3
import assert from 'node:assert/strict'
import { access, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const evidenceDir = process.env.CADORA_EVIDENCE_DIR || '/tmp/cadora-t724-evidence'
const captures = [375, 390, 500, 768, 1280, 1440]
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] })

try {
  await mkdir(evidenceDir, { recursive: true })
  for (const width of captures) {
    const height = width < 800 ? 812 : 960
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, serviceWorkers: 'block' })
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await page.goto(`${base}/#/p/cadora/group`)
      const card = page.locator('[data-message-id="cad-plan-ready"] article')
      const footer = card.locator('[data-plan-actions]')
      await expect(footer).toBeVisible({ timeout: 15_000 })
      await footer.scrollIntoViewIfNeeded()
      const file = join(evidenceDir, `t724-plan-card-${width}.png`)
      await page.screenshot({ path: file, fullPage: false })
      await access(file)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
