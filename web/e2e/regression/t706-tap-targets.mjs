// cadora: T-706 C1
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
const interactive = 'button, [role="button"], [role="tab"], a[href], input, summary'

async function checkTargets(container, width) {
  const targets = await container.locator(interactive).evaluateAll(elements => elements.flatMap(element => {
    const { x, y, width, height, right, bottom } = element.getBoundingClientRect()
    if (!width || !height || getComputedStyle(element).visibility === 'hidden') return []
    return [{ name: element.getAttribute('aria-label') || element.textContent.trim(), x, y, width, height, right, bottom }]
  }))
  for (const [index, target] of targets.entries()) {
    const context = `${width}px · ${target.name}`
    assert.ok(target.width >= 44 && target.height >= 44, `${context} 的热区只有 ${target.width}×${target.height}`)
    for (const neighbor of targets.slice(index + 1)) {
      const overlaps = target.x < neighbor.right && target.right > neighbor.x &&
        target.y < neighbor.bottom && target.bottom > neighbor.y
      assert.ok(!overlaps, `${context} 与 ${neighbor.name} 的热区重叠`)
    }
  }
}

try {
  for (const width of [375, 390, 500, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true, reducedMotion: 'reduce' })
    try {
      await page.goto(`${base}/#/p/cadora/group?tab=board`)
      const header = page.getByTestId('group-bar')
      const create = header.getByRole('button', { name: '新建任务' })
      await expect(create).toBeVisible()
      await checkTargets(header, width)

      await header.getByRole('button', { name: '更多', exact: true }).tap()
      await page.getByRole('menuitem', { name: '筛选任务' }).tap()
      await page.locator('[data-lane-tab="todo"][role="tab"]').tap()
      const card = page.locator('.task-card:has([data-pin-button])').first()
      await expect(card.locator('[data-drag-handle]')).toBeVisible()
      await expect(card.locator('[data-pin-button]')).toBeVisible()
      await expect(card.locator('h4 a[href]')).toBeVisible()
      await checkTargets(card, width)

      const box = await create.boundingBox()
      await page.touchscreen.tap(box.x + 2, box.y + 2)
      await expect(page.getByRole('dialog', { name: '新建任务' })).toBeVisible()
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
