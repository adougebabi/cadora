// VITE_DATA=mock pnpm build, then node e2e/t86-acceptance.mjs ../artifacts/T-86
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const outDir = process.argv[2]
if (outDir) await mkdir(outDir, { recursive: true })

const browser = await chromium.launch()
try {
  for (const width of [375, 768, 1440]) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({
        viewport: { width, height: 960 },
        hasTouch: width < 1024,
        serviceWorkers: 'block',
      })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
      await page.route('http://cadora.test/**', (route) => {
        const p = new URL(route.request().url()).pathname
        return route.fulfill({ path: join(dist, p === '/' ? 'index.html' : p) })
      })

      for (const [id, pid, count] of [
        ['T-19', 'cc', 2],
        ['T-70', 'cadora', 6],
        ['T-49', 'cadora', 4],
      ]) {
        await page.goto(`http://cadora.test/#/p/${pid}/task/${id}`)
        const card = page.locator('section').filter({ has: page.locator('> header h2', { hasText: '验收标准' }) })
        await expect(card).toBeVisible()
        await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
        if (id === 'T-19') await expect(page.getByText('小克').first()).toBeVisible()
        const rows = card.locator('> ul > li')
        await expect(rows).toHaveCount(count)
        await page.evaluate(() => document.fonts.ready)

        const metrics = await rows.evaluateAll((lis) =>
          lis.map((li) => {
            const cardRect = li.closest('section').getBoundingClientRect()
            const input = li.querySelector('input[type="checkbox"]')
            const visual = input?.nextElementSibling
            const text = li.querySelector('span.leading-6')
            const pill = text?.nextElementSibling
            const r = (el) => {
              if (!el) return null
              const b = el.getBoundingClientRect()
              return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom }
            }
            return {
              card: { x: cardRect.x, right: cardRect.right },
              input: r(input),
              visual: r(visual),
              text: r(text),
              pill: r(pill),
              liOverflow: li.scrollWidth > li.clientWidth + 1,
            }
          }),
        )

        const pageOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        )
        expect(pageOverflow, `${id}@${width}/${theme} page horizontal overflow`).toBe(false)

        for (let i = 0; i < metrics.length; i++) {
          const m = metrics[i]
          expect(m.liOverflow, `${id}[${i}]@${width}/${theme} li horizontal overflow`).toBe(false)
          expect(m.input.x).toBeGreaterThanOrEqual(m.card.x)
          expect(m.pill.right).toBeLessThanOrEqual(m.card.right)

          if (width === 375) {
            // C1: acceptance tag sits below the criterion text, not squeezed onto the same line.
            expect(m.pill.y, `${id}[${i}]@${width} pill below text`).toBeGreaterThanOrEqual(m.text.bottom - 1)
            expect(Math.abs(m.pill.x - m.text.x), `${id}[${i}]@${width} pill aligned with text`).toBeLessThanOrEqual(2)
            // C2: checkbox touch area is >= 44x44px and visual box is enlarged (>= 20px).
            expect(m.input.h, `${id}[${i}]@${width} checkbox touch height`).toBeGreaterThanOrEqual(44)
            expect(m.input.w, `${id}[${i}]@${width} checkbox touch width`).toBeGreaterThanOrEqual(44)
            expect(m.visual.h, `${id}[${i}]@${width} visual checkbox enlarged`).toBeGreaterThanOrEqual(20)
            expect(m.visual.w, `${id}[${i}]@${width} visual checkbox enlarged`).toBeGreaterThanOrEqual(20)
            if (i > 0) {
              expect(m.input.y, `${id}[${i}]@${width} touch targets do not overlap`).toBeGreaterThanOrEqual(
                metrics[i - 1].input.bottom - 0.5,
              )
            }
          } else {
            // C3: desktop / wide layout keeps inline tag on the right and original 16px checkbox.
            expect(m.pill.x, `${id}[${i}]@${width} pill to the right of text`).toBeGreaterThanOrEqual(m.text.right - 1)
            expect(Math.abs(m.pill.y - m.text.y), `${id}[${i}]@${width} pill on first line`).toBeLessThanOrEqual(8)
            expect(Math.round(m.input.h), `${id}[${i}]@${width} desktop checkbox height`).toBe(16)
            expect(Math.round(m.input.w), `${id}[${i}]@${width} desktop checkbox width`).toBe(16)
          }
        }

        if (outDir && (id === 'T-19' || id === 'T-70' || (id === 'T-49' && width === 375 && theme === 'light'))) {
          await page.screenshot({ path: join(outDir, `${id}-${width}-${theme}.png`), fullPage: true })
        }
      }

      expect(errors).toEqual([])
      console.log(width, theme, 'OK')
      await page.close()
    }
  }
} finally {
  await browser.close()
}
