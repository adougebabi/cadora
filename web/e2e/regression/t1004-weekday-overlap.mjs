// cadora: T-1004 C1
// 自动化「每周」的星期选项：任何一点最多命中一个星期，也不会同时命中上下的控件；手机和平板竖屏下每个点击区够 44×44px。
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 15000 })
const base = previewUrl()
const WIDTHS = [320, 375, 390, 500, 768, 1024, 1280, 1440]

async function weekdays(page, width) {
  await page.goto(`${base}/#/p/cadora/automations`)
  await page.getByRole('button', { name: '新建自动化' }).first().click()
  const form = page.getByRole('dialog', { name: '新建自动化' })
  await form.getByText('每周', { exact: true }).click()
  const days = form.locator('[data-weekday-picker]').getByRole('button')
  await expect(days).toHaveCount(7)
  await expect.poll(() => form.evaluate(el => el.getAnimations().length)).toBe(0)
  await days.nth(3).evaluate(el => el.scrollIntoView({ block: 'center' }))

  const { shared, areas, rows } = await days.evaluateAll(elements => {
    const targets = [...elements[0].closest('[role=dialog]').querySelectorAll('button, [role=radio], [role=switch], input, textarea')]
    const name = el => el.getAttribute('aria-label') || el.textContent.trim() || el.id
    const boxes = elements.map(el => el.getBoundingClientRect())
    const shared = []
    const probe = (x, y) => {
      const hit = document.elementsFromPoint(x, y).filter(el => targets.includes(el))
      if (hit.length > 1 && hit.some(el => elements.includes(el))) shared.push(`(${x}, ${y}) ${hit.map(name).join('+')}`)
    }
    // Quarter pixels across every row of days, and down through every day into the controls above and below.
    for (const y of new Set(boxes.flatMap(box => [box.top - 5, box.top + box.height / 2, box.bottom + 5]))) {
      for (let x = Math.min(...boxes.map(box => box.left)) - 6; x < Math.max(...boxes.map(box => box.right)) + 6; x += 0.25) probe(x, y)
    }
    for (const box of boxes) for (let y = box.top - 24; y < box.bottom + 24; y += 0.25) probe(box.left + box.width / 2, y)
    const areas = elements.map((el, i) => {
      const s = getComputedStyle(el, '::after'), box = boxes[i]
      const grow = (a, b) => -parseFloat(s[a]) - parseFloat(s[b])
      return { name: name(el), width: box.width + grow('left', 'right'), height: box.height + grow('top', 'bottom') }
    })
    return { shared, areas, rows: new Set(boxes.map(box => box.top)).size }
  })
  assert.deepEqual(shared.slice(0, 5), [], `${width}px 有 ${shared.length} 个点同时命中两个控件`)
  const least = width <= 768 ? 44 : 32
  for (const area of areas) assert.ok(area.width >= least && area.height >= least, `${width}px ${area.name} 点击区 ${area.width}×${area.height}`)
  assert.equal(rows, width < 375 ? 2 : 1, `${width}px 星期排成的行数`)

  // Real clicks along the gap between 周一 and 周二: each one changes at most one day, and it is the nearer one.
  const [monday, tuesday] = [days.nth(0), days.nth(1)]
  const a = await monday.boundingBox(), b = await tuesday.boundingBox()
  const pressed = () => days.evaluateAll(elements => elements.map(el => el.getAttribute('aria-pressed') === 'true'))
  const middle = (a.x + a.width + b.x) / 2
  for (const x of [a.x + a.width - 1, middle - 2, middle - 0.6, middle, middle + 0.4, middle + 2, b.x + 1]) {
    const before = await pressed()
    await page.mouse.click(x, a.y + a.height / 2)
    const changed = (await pressed()).flatMap((value, i) => value === before[i] ? [] : [i])
    assert.ok(changed.length <= 1, `${width}px 点 x=${x} 改了 ${changed.length} 个星期`)
    if (x <= middle - 2) assert.deepEqual(changed, [0], `${width}px 点 x=${x} 应是周一`)
    if (x >= middle + 2) assert.deepEqual(changed, [1], `${width}px 点 x=${x} 应是周二`)
  }
}

const queue = [...WIDTHS]
const browser = await launchBrowser()
const failures = []
try {
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let width = queue.shift(); width; width = queue.shift()) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
      try {
        await weekdays(await context.newPage(), width)
      } catch (error) {
        failures.push(`C1 ${width}px: ${error.message}`)
      } finally {
        await context.close()
      }
    }
  }))
} finally {
  await browser.close()
}
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(`通过 C1：星期选项的点击区互不重叠，${WIDTHS.join('/')} px`)
