// cadora: T-1004 C1, C3
// 自动化「每周」的星期选项和步进器按钮：点击区在所有宽度都够 44×44px 且互不重叠，按钮看得见的尺寸不变。
// 步进器到上下限时停住，没保存就关掉或刷新都不会留下改动。
// 步进器已启用按钮的边框对按钮底色和面板底色都 ≥ 3:1，亮暗两套主题都测。
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 15000 })
const base = previewUrl()
const shots = process.env.CADORA_EVIDENCE_DIR
// 320px is the narrowest phone: there the weekdays wrap onto a second row.
const WIDTHS = [320, 390, 768, 1024, 1280, 1440]
const TARGET = 44

/** Every button keeps its drawn size and takes clicks over at least 44 × 44px, without making its panel scroll sideways. */
async function checkTargets(buttons, drawn, label) {
  const found = await buttons.evaluateAll(elements => elements.map(el => {
    el.scrollIntoView({ block: 'center' })
    const box = el.getBoundingClientRect()
    const x = box.x + box.width / 2, y = box.y + box.height / 2, step = 0.25
    // How far from the center, in one direction, a click still lands on the button.
    const reach = (dx, dy) => {
      let far = 0
      while (far < 60 && el.contains(document.elementFromPoint(x + dx * (far + step), y + dy * (far + step)))) far += step
      return far
    }
    let sideways = false
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflowX !== 'visible' && node.scrollWidth > node.clientWidth) sideways = true
    }
    return {
      name: el.getAttribute('aria-label') ?? el.textContent, size: [box.width, box.height], sideways,
      hit: [reach(-1, 0) + reach(1, 0), reach(0, -1) + reach(0, 1)],
    }
  }))
  assert.ok(found.length > 1, `${label} 没有找到按钮`)
  for (const { name, size, sideways, hit } of found) {
    assert.deepEqual(size, drawn, `${label} ${name} 看得见的尺寸`)
    // Each side is probed in quarter pixels, so a full 44px reads as 43.5 or more.
    assert.ok(hit.every(length => length >= TARGET - 0.5), `${label} ${name} 的点击区只有 ${hit.join('×')}px`)
    assert.equal(sideways, false, `${label} ${name} 把面板撑出了横向滚动`)
  }
}

/** Border of each enabled button against its own fill and against the panel, painted on a canvas so any color format compares. */
async function checkBorders(buttons, label) {
  await expect.poll(() => buttons.evaluateAll(elements => elements.flatMap(el => el.getAnimations()).length)).toBe(0)
  const found = await buttons.evaluateAll(elements => elements.map(el => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
    const luminance = colors => {
      for (const color of ['white', ...colors]) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1) }
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255)
        .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    const panel = []
    for (let node = el.parentElement; node; node = node.parentElement) panel.unshift(getComputedStyle(node).backgroundColor)
    const s = getComputedStyle(el), fill = [...panel, s.backgroundColor]
    const border = luminance([...fill, s.borderTopColor])
    return { name: el.getAttribute('aria-label'), width: s.borderTopWidth, ratios: [contrast(border, luminance(fill)), contrast(border, luminance(panel))] }
  }))
  assert.ok(found.length > 0, `${label} 没有已启用的步进器按钮`)
  for (const { name, width, ratios } of found) {
    assert.equal(width, '1px', `${label} ${name} 边框宽度`)
    assert.ok(ratios.every(ratio => ratio >= 3), `${label} ${name} 边框对比度（按钮底色 / 面板底色）只有 ${ratios.map(r => r.toFixed(2)).join(' / ')}`)
  }
  return found.flatMap(({ ratios }) => ratios)
}

async function weekdays(page, label) {
  await page.goto(`${base}/#/p/cadora/automations`)
  await page.getByRole('button', { name: '新建自动化' }).first().click()
  const form = page.getByRole('dialog', { name: '新建自动化' })
  await form.getByText('每周', { exact: true }).click()
  const picker = form.locator('[data-weekday-picker]')
  const days = picker.getByRole('button')
  await expect(days).toHaveCount(7)
  await expect.poll(() => form.evaluate(el => el.getAnimations().length)).toBe(0)
  await checkTargets(days, [40, 32], label)

  // The 44px squares of any two days do not overlap.
  const centers = await days.evaluateAll(elements => elements.map(el => {
    const box = el.getBoundingClientRect()
    return [box.x + box.width / 2, box.y + box.height / 2]
  }))
  for (const [i, a] of centers.entries()) {
    for (const b of centers.slice(i + 1)) {
      assert.ok(Math.abs(a[0] - b[0]) > TARGET - 0.1 || Math.abs(a[1] - b[1]) > TARGET - 0.1, `${label} 星期选项点击区重叠 ${a} / ${b}`)
    }
  }

  // A click just outside the drawn pill still picks the day.
  const monday = days.first()
  await monday.scrollIntoViewIfNeeded()
  const box = await monday.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height + 4)
  await expect(monday, `${label} 点在周一下缘外也选中`).toHaveAttribute('aria-pressed', 'true')
  await expect(picker.locator('[aria-pressed=true]')).toHaveCount(1)
  if (shots) await page.screenshot({ path: `${shots}/t1004-weekdays-${label}.png` })
}

async function stepper(page, label) {
  await page.goto(`${base}/#/spaces?mock-scenario=spacesSingle`)
  await page.getByRole('button', { name: /^并发设置/ }).click()
  const panel = page.getByRole('dialog', { name: '调整并发' })
  const slots = panel.getByRole('group', { name: 'Bot 槽位' })
  await expect(slots).toBeVisible()
  await expect.poll(() => panel.evaluate(el => el.getAnimations().length)).toBe(0)
  await checkTargets(panel.locator('.iris-stepper button'), [40, 40], label)

  const value = slots.locator('output')
  const before = Number(await value.textContent())
  const plus = slots.getByRole('button', { name: /^增加/ })
  await plus.scrollIntoViewIfNeeded()
  const box = await plus.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y - 1)
  await expect(value, `${label} 点在加号上缘外也加一`).toHaveText(String(before + 1))
  if (shots) await page.screenshot({ path: `${shots}/t1004-slots-${label}.png` })
}

async function openStepper(page) {
  await page.getByRole('button', { name: /^并发设置/ }).click()
  const panel = page.getByRole('dialog', { name: '调整并发' })
  const slots = panel.getByRole('group', { name: 'Bot 槽位' })
  await expect(slots).toBeVisible()
  return { panel, value: slots.locator('output'), less: slots.getByRole('button', { name: /^减少/ }), more: slots.getByRole('button', { name: /^增加/ }) }
}

/** Limits, closing without saving, and reloading. The dialog has no 取消: its close button and Escape are the ways to cancel. */
async function stepperStates(page, label) {
  await page.goto(`${base}/#/spaces?mock-scenario=spacesSingle`)
  let { panel, value, less, more } = await openStepper(page)
  const saved = await value.textContent()
  const max = (await panel.getByText(/^节点上限为/).textContent()).match(/上限为 (\d+)/)[1]
  assert.ok(Number(saved) > 1 && Number(saved) < Number(max), `${label} 起始值 ${saved} 不在 1 和 ${max} 之间`)

  for (const [button, other, limit, name] of [[more, less, max, '上限'], [less, more, '1', '下限']]) {
    for (let clicks = 0; clicks < 64 && await button.isEnabled(); clicks++) await button.click()
    await expect(value, `${label} 停在${name}`).toHaveText(limit)
    await expect(button, `${label} 到${name}后按钮禁用`).toBeDisabled()
    await expect(other, `${label} 到${name}后另一个按钮可用`).toBeEnabled()
    assert.equal(await button.evaluate(el => getComputedStyle(el).opacity), '0.4', `${label} 到${name}的禁用样式`)
    await button.click({ force: true })
    await expect(value, `${label} 到${name}后再点不变`).toHaveText(limit)
    await other.click()
    await expect(button, `${label} 离开${name}后按钮恢复`).toBeEnabled()
  }

  for (const cancel of [() => panel.getByRole('button', { name: '关闭' }).click(), () => page.keyboard.press('Escape')]) {
    await expect(value).not.toHaveText(saved)
    await cancel()
    await expect(panel, `${label} 已关闭`).toHaveCount(0);
    ({ panel, value, less, more } = await openStepper(page))
    await expect(value, `${label} 取消后再打开是原来的值`).toHaveText(saved)
    await more.click()
  }

  await page.reload();
  ({ value, more } = await openStepper(page))
  await expect(value, `${label} 刷新后重开是原来的值`).toHaveText(saved)
  await more.click()
  await expect(value, `${label} 刷新后还能调整`).toHaveText(String(Number(saved) + 1))
}

const measured = { light: [], dark: [] }
const stepperBorder = colorScheme => async function stepperBorder(page, label) {
  await page.goto(`${base}/#/spaces?mock-scenario=spacesSingle`)
  await page.getByRole('button', { name: /^并发设置/ }).click()
  const panel = page.getByRole('dialog', { name: '调整并发' })
  await expect(panel.getByRole('group', { name: 'Bot 槽位' })).toBeVisible()
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), colorScheme === 'dark', `${label} 主题`)
  measured[colorScheme].push(...await checkBorders(panel.locator('.iris-stepper button:enabled'), `${label} ${colorScheme === 'dark' ? '暗色' : '亮色'}`))
}

const jobs = WIDTHS.flatMap(width => [[weekdays, width], [stepper, width], [stepperStates, width]])
for (const colorScheme of ['light', 'dark']) {
  for (const width of [375, 768, 1024, 1280, 1440]) jobs.push([stepperBorder(colorScheme), width, colorScheme])
}
const total = jobs.length
const browser = await launchBrowser()
const failures = []
try {
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [scene, width, colorScheme = 'light'] = job
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme, reducedMotion: 'reduce', serviceWorkers: 'block' })
      try {
        await scene(await context.newPage(), `${width}px`)
      } catch (error) {
        failures.push(`${scene.name} ${width}px: ${error.message}`)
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
console.log(`通过 C1 C3：星期选项和步进器按钮的点击区、步进器上下限和取消重开、步进器边框对比度（最低亮色 ${Math.min(...measured.light).toFixed(2)}、暗色 ${Math.min(...measured.dark).toFixed(2)}），共 ${total} 个场景`)
