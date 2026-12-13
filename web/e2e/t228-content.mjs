// node e2e/t228-content.mjs http://localhost:5173
import { chromium, expect } from '@playwright/test'

const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true })
    await page.goto(`${process.argv[2]}/#/p/cadora/task/T-193`)
    await expect(page.getByText('验收通过', { exact: true })).toHaveCount(4)
    await expect(page.getByText('未计费', { exact: true })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    for (const [name, title] of [['criteria', '验收标准'], ['checks', '检查项'], ['timeline', '执行时间线']]) {
      const heading = page.getByRole('heading', { name: title })
      await heading.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await expect(heading).toBeInViewport()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: `../artifacts/T-228/${name}-${width}.png` })
    }
    await page.close()
  }
} finally {
  await browser.close()
}
