import test from 'node:test'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')

test('T-621 C1: the desktop PM header separates its title from the moving feed', async () => {
  const browser = await chromium.launch()
  try {
    for (const width of [1280, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      await page.goto(`${base}/#/p/cadora/pm`)
      const header = page.getByTestId('pm-bar')
      await expect(header.getByRole('heading')).toContainText('PM 直连')
      await expect(page.getByRole('log').locator('[data-message-id]').first()).toBeVisible()

      const layout = await header.evaluate(el => {
        const log = el.parentElement.querySelector('[role="log"]')
        let viewport = log.parentElement
        while (viewport && !(getComputedStyle(viewport).overflowY === 'auto' && viewport.scrollHeight > viewport.clientHeight)) {
          viewport = viewport.parentElement
        }
        if (!viewport) throw new Error('Expected an overflowing PM message feed')

        const probe = document.createElement('span')
        // Cadora Iris 项目页头: the tinted header surface with the card-border divider.
        probe.style.backgroundColor = 'var(--iris-header-bg)'
        probe.style.borderBottomColor = 'var(--ui-border-card)'
        el.append(probe)
        const expected = {
          background: getComputedStyle(probe).backgroundColor,
          divider: getComputedStyle(probe).borderBottomColor,
        }
        probe.remove()

        const style = getComputedStyle(el)
        viewport.scrollTop = 0
        const top = el.getBoundingClientRect().top
        viewport.scrollTop = viewport.scrollHeight
        const after = el.getBoundingClientRect()
        return {
          expected,
          background: style.backgroundColor,
          divider: style.borderBottomColor,
          dividerWidth: style.borderBottomWidth,
          viewportTop: viewport.getBoundingClientRect().top,
          scrolled: viewport.scrollTop,
          headerTop: top,
          headerTopAfterScroll: after.top,
          headerBottom: after.bottom,
        }
      })

      expect(layout.background, `${width}px header surface`).toBe(layout.expected.background)
      expect(layout.divider, `${width}px divider color`).toBe(layout.expected.divider)
      expect(layout.dividerWidth, `${width}px divider width`).toBe('1px')
      expect(layout.scrolled, `${width}px feed scrolled`).toBeGreaterThan(0)
      expect(layout.headerTopAfterScroll, `${width}px header stays in place`).toBe(layout.headerTop)
      expect(layout.viewportTop, `${width}px the scroll viewport begins below the subtitle`).toBe(layout.headerBottom)
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
