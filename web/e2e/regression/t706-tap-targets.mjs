// cadora: T-706 C1
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
const interactive = 'button, [role="button"], [role="tab"], a[href], input, summary'

// The hit area counts a positioned ::after, which small icon buttons use to reach 44px without growing.
async function checkTargets(container, width) {
  const targets = await container.locator(interactive).evaluateAll(elements => elements.flatMap(element => {
    const box = element.getBoundingClientRect()
    if (!box.width || !box.height || getComputedStyle(element).visibility === 'hidden') return []
    const after = getComputedStyle(element, '::after')
    const reaches = after.content !== 'none' && after.position === 'absolute' && getComputedStyle(element).position !== 'static'
    const grow = side => reaches ? Math.max(0, -parseFloat(after[side]) || 0) : 0
    const x = box.x - grow('left'), y = box.y - grow('top'), right = box.right + grow('right'), bottom = box.bottom + grow('bottom')
    return [{ name: element.getAttribute('aria-label') || element.textContent.trim(), x, y, right, bottom, width: right - x, height: bottom - y }]
  }))
  assert.ok(targets.length > 0, `${width}px：没有找到可点的控件`)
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

      const filters = page.locator('[data-lane-switcher]')
      await expect(filters.getByRole('button', { name: '调整待办顺序' })).toBeVisible()
      await checkTargets(filters, width)

      const card = page.locator('.task-card[data-lane="todo"]').first()
      await expect(card.locator('h4 a[href]')).toBeVisible()

      // Reordering and pinning on a phone happen in the 调整待办顺序 sheet.
      await filters.getByRole('button', { name: '调整待办顺序' }).tap()
      const sheet = page.getByRole('dialog', { name: '调整待办顺序' })
      await expect(sheet.locator('[data-reorder-row]').nth(1)).toBeVisible()
      await checkTargets(sheet, width)
      await sheet.getByRole('button', { name: '取消' }).tap()
      await expect(sheet).toHaveCount(0)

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
