// cadora: T-703 C1
// cadora: T-703 C3
// cadora: T-703 C4
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const widths = [375, 768, 1024, 1280, 1440]

async function checkActionPriority(group) {
  const actions = await group.getByRole('button').evaluateAll(buttons => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--ui-primary)'
    document.body.append(probe)
    const primary = getComputedStyle(probe).color
    probe.remove()
    return buttons.filter(button => button.checkVisibility()).map(button => {
      const variant = button.getAttribute('data-button-variant')
      const capsule = button.querySelector('[data-ui-chip-capsule]') ?? button
      const { x, y } = button.getBoundingClientRect()
      return {
        name: button.textContent.trim(),
        solid: variant === 'primary' || getComputedStyle(capsule).backgroundColor === primary,
        danger: variant === 'danger',
        x, y,
      }
    }).sort((a, b) => a.y - b.y || a.x - b.x)
  })
  assert.ok(actions.filter(action => action.solid).length <= 1, JSON.stringify(actions))
  actions.forEach((action, index) => {
    if (action.danger) {
      assert.ok(!actions[index - 1]?.solid && !actions[index + 1]?.solid,
        `${action.name} is adjacent to a primary action`)
    }
  })
}

async function checkContrast(text) {
  // Measure the settled surface: wait for finite entry animations (list fade-in) before sampling.
  await text.evaluateAll(() => Promise.all(document.getAnimations()
    .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
    .map(animation => animation.finished.catch(() => undefined))))
  const samples = await text.evaluateAll(elements => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const rgba = color => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return { rgb: [r, g, b], alpha: a / 255 }
    }
    const over = (front, back) => {
      const remaining = back.alpha * (1 - front.alpha)
      const alpha = front.alpha + remaining
      return {
        rgb: alpha === 0 ? [0, 0, 0]
          : front.rgb.map((v, i) => (v * front.alpha + back.rgb[i] * remaining) / alpha),
        alpha,
      }
    }
    const luminance = color => color.rgb.reduce((sum, channel, index) => {
      const s = channel / 255
      const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      return sum + [0.2126, 0.7152, 0.0722][index] * linear
    }, 0)

    return elements.filter(el => el.checkVisibility() && el.textContent.trim()).map(el => {
      let fg = rgba(getComputedStyle(el).color)
      let bg = rgba('transparent')
      for (let parent = el; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent)
        const surface = rgba(style.backgroundColor)
        fg = over(fg, surface)
        bg = over(bg, surface)
        fg.alpha *= Number(style.opacity)
        bg.alpha *= Number(style.opacity)
      }
      const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x)
      return { text: el.textContent.trim(), ratio: (a + 0.05) / (b + 0.05) }
    })
  })
  assert.ok(samples.length, 'Expected visible text to measure')
  assert.deepEqual(samples.filter(sample => sample.ratio < 4.5), [])
}

export function registerInboxAndBoardRules(openPage) {
  test('web-component-one-primary-button in inbox cards and board toolbars', async () => {
    for (const width of widths) {
      const page = await openPage(width)
      try {
        await page.goto('/#/inbox')
        await expect(page.locator('.inbox-card').first()).toBeVisible()
        const notices = page.getByTestId('inbox-notices').getByRole('button', { name: /^其他通知/ })
        if (await notices.getAttribute('aria-expanded') === 'false') await notices.dispatchEvent('click')

        for (const card of await page.locator('.inbox-card:has(.inbox-card-actions)').all()) {
          await checkActionPriority(card.locator('.inbox-card-actions'))
        }
        const notice = page.locator('.inbox-card').filter({ hasText: '灰岩演示节点已离线两天' })
        if (width >= 1280) {
          // Split view (Cadora Iris): the selected item's actions live in the detail pane.
          await notice.locator('.inbox-card-select').click()
          const pane = page.locator('.inbox-detail-actions')
          await expect(pane.getByRole('button', { name: '知道了' })).toHaveAttribute('data-button-variant', 'secondary')
          await checkActionPriority(pane)
        } else {
          await expect(notice.getByRole('button', { name: '知道了' })).toHaveAttribute('data-button-variant', 'secondary')
          await expect(notice.getByRole('button', { name: '查看详情' })).toHaveAttribute('data-button-variant', 'ghost')
        }

        await page.goto('/#/p/mist-tide/group?tab=board')
        if (width <= 768) {
          await page.getByRole('button', { name: '更多', exact: true }).dispatchEvent('click')
          await page.getByRole('menuitem', { name: '筛选任务' }).dispatchEvent('click')
        }
        const toolbar = page.getByTestId(width <= 768 ? 'mobile-filter-toolbar' : 'board-toolbar')
        const intervention = toolbar.locator('[data-status-filter="intervention"]')
        await expect(intervention).toBeEnabled()
        await expect(toolbar).toHaveAttribute('role', 'toolbar')
        await checkActionPriority(toolbar)
        await intervention.dispatchEvent('click')
        await expect(intervention).toHaveAttribute('aria-pressed', 'true')
        await checkActionPriority(toolbar)
      } finally {
        await page.close()
      }
    }
  })

  test('web-component-state-not-color-only keeps unread inbox titles readable', async () => {
    for (const width of [375, 1280]) {
      const page = await openPage(width)
      try {
        await page.goto('/#/inbox')
        const unread = page.locator('.inbox-card[data-read="false"]')
        await expect(unread.first()).toBeVisible()
        for (const card of await unread.all()) {
          await expect(card.getByText('未读', { exact: true })).toBeVisible()
          const title = card.getByRole('heading', { level: 3 })
          await expect(title).toBeEnabled()
          const isReadable = await title.evaluate(el => {
            const style = getComputedStyle(el)
            const probe = document.createElement('span')
            probe.style.color = 'var(--ui-ink-1)'
            el.append(probe)
            const expected = getComputedStyle(probe).color
            probe.remove()
            return style.color === expected && Number(style.opacity) === 1
          })
          assert.ok(isReadable, `Unread title uses subdued styling: ${await title.innerText()}`)
        }
        await expect(page.locator('.inbox-card[data-read="true"] .inbox-unread')).toHaveCount(0)
      } finally {
        await page.close()
      }
    }
  })

  test('web-token-contrast measures settings descriptions and inbox timestamps on their rendered surfaces', async () => {
    for (const width of [375, 1280]) {
      for (const colorScheme of ['light', 'dark']) {
        const page = await openPage(width)
        try {
          await page.addInitScript(theme => localStorage.setItem('theme', theme), colorScheme)
          await page.goto('/#/settings')
          await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme)
          const panel = page.getByRole('tabpanel')
          await expect(panel.getByText(/开启后，所有头像/)).toBeVisible()
          await checkContrast(panel.locator('[data-pattern-field-hint], p.text-muted-foreground'))
          await page.goto('/#/inbox')
          const times = page.locator('.inbox-card-time time')
          await expect(times.first()).toBeVisible()
          await checkContrast(times)
        } finally {
          await page.close()
        }
      }
    }
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const baseURL = process.argv[2]
  assert.ok(baseURL, 'Provide the mock preview URL')
  let browser
  before(async () => { browser = await chromium.launch() })
  after(async () => { await browser?.close() })
  registerInboxAndBoardRules(width => browser.newPage({
    baseURL,
    viewport: { width, height: 900 },
    reducedMotion: 'no-preference',
    hasTouch: width <= 768,
  }))
}
