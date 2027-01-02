// cadora: T-1003 C1
// cadora: T-1003 C2
// The segmented Chip: equal segments on one track with a raised selected pill, in the phone board's filter sheet and
// the automation form; its selection drives the board and the saved automation. A plain Chip keeps its own look.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
let browser
before(async () => { browser = await launchBrowser() })
after(async () => { await browser?.close() })

async function open(width, path, run) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    await page.goto(base + path)
    await run(page)
  } finally {
    await context.close()
  }
}

const group = (root, name) => root.getByRole('group', { name, exact: true })

async function pressed(chips) {
  return chips.locator('[data-ui-chip]').evaluateAll(all => all.flatMap((el, i) => el.getAttribute('aria-pressed') === 'true' ? [i] : []))
}

async function checkTrack(chips, touch) {
  const now = await chips.evaluate(el => {
    const token = (property, name) => {
      const probe = document.createElement('i')
      probe.style.setProperty(property, `var(${name})`)
      document.body.append(probe)
      const value = getComputedStyle(probe).getPropertyValue(property)
      probe.remove()
      return value
    }
    return {
      track: getComputedStyle(el).backgroundColor,
      wantTrack: token('background-color', '--ui-surface-3'),
      wantPill: token('background-color', '--ui-surface-1'),
      wantInk: token('color', '--ui-primary-ink'),
      overflow: el.scrollWidth - el.clientWidth,
      items: [...el.querySelectorAll(':scope > [data-ui-chip]')].map(chip => {
        const box = chip.getBoundingClientRect()
        const style = getComputedStyle(chip.querySelector('[data-ui-chip-capsule]'))
        return { on: chip.getAttribute('aria-pressed') === 'true', name: chip.textContent.trim(), width: box.width, height: box.height, top: box.top,
          background: style.backgroundColor, color: style.color, shadow: style.boxShadow, border: style.borderTopWidth }
      }),
    }
  })
  const text = JSON.stringify(now)
  assert.equal(await chips.getAttribute('data-appearance'), 'segmented')
  assert.ok(now.items.length >= 2, text)
  assert.equal(now.track, now.wantTrack, `轨道底色 ${text}`)
  assert.ok(now.overflow <= 0, `轨道溢出 ${text}`)
  assert.equal(now.items.filter(item => item.on).length, 1, `应恰好选中一项 ${text}`)
  for (const item of now.items) {
    assert.ok(item.name, `缺可访问名称 ${text}`)
    assert.ok(Math.abs(item.width - now.items[0].width) < 1 && item.top === now.items[0].top, `分段不等宽或不在一行 ${text}`)
    assert.ok(item.height >= (touch ? 44 : 32) && item.width >= (touch ? 44 : 32), `触控尺寸不足 ${text}`)
    assert.equal(item.border, '0px', text)
    if (item.on) {
      assert.equal(item.background, now.wantPill, text)
      assert.equal(item.color, now.wantInk, text)
      assert.notEqual(item.shadow, 'none', text)
    } else {
      assert.equal(item.background, 'rgba(0, 0, 0, 0)', text)
    }
  }
}

/** Arrow keys move focus within the group, Space selects. */
async function selectNextByKeyboard(page, chips) {
  const from = (await pressed(chips))[0]
  await chips.locator('[data-ui-chip]').nth(from).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Space')
  assert.deepEqual(await pressed(chips), [from + 1])
}

for (const width of [375, 768]) {
  test(`手机看板筛选 ${width}px`, () => open(width, '/#/p/cadora/group?tab=board', async page => {
    const trigger = page.getByRole('button', { name: '筛选任务', exact: true })
    await trigger.click()
    const sheet = page.getByRole('dialog', { name: '筛选任务' })
    await sheet.getByTestId('mobile-filter-toolbar').waitFor()
    // Without labels on the board the label group is not rendered: make sure of the scene first.
    const labels = group(sheet, '标签')
    await labels.waitFor()
    assert.ok(await labels.getByRole('button').count() >= 2, '看板没有标签')
    const status = group(sheet, '任务状态')
    await checkTrack(status, true)
    await checkTrack(labels, true)

    await selectNextByKeyboard(page, status)
    await checkTrack(status, true)
    await status.getByRole('button', { name: /^全部/ }).click()
    assert.deepEqual(await pressed(status), [0])

    const chosen = labels.getByRole('button').nth(1)
    const label = (await chosen.textContent()).trim()
    await chosen.click()
    await checkTrack(labels, true)
    assert.equal(await chosen.getAttribute('aria-pressed'), 'true')
    await sheet.getByTestId('board-filter-apply').click()
    await sheet.waitFor({ state: 'hidden' })
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('label'), label)

    await trigger.click()
    await labels.waitFor()
    assert.equal(await labels.getByRole('button', { name: label, exact: true }).getAttribute('aria-pressed'), 'true')
  }))
}

for (const width of [375, 1280]) {
  test(`新建自动化 ${width}px`, () => open(width, '/#/p/cadora/automations', async page => {
    await page.getByRole('button', { name: '新建自动化' }).click()
    const dialog = page.getByRole('dialog', { name: '新建自动化' })
    const target = group(dialog, '发送到')
    const period = group(dialog, '重复周期')
    await target.waitFor()
    const touch = width <= 768
    await checkTrack(target, touch)
    await checkTrack(period, touch)
    await selectNextByKeyboard(page, period)
    await dialog.getByRole('group', { name: '星期' }).waitFor()
    await period.getByRole('button', { name: '每隔', exact: true }).click()
    await dialog.getByLabel('间隔分钟数').fill('30')
    await target.getByRole('button', { name: '项目群聊', exact: true }).click()
    await checkTrack(target, touch)
    await checkTrack(period, touch)
    await dialog.getByLabel('名称').fill('分段回归')
    await dialog.getByLabel('要做什么').fill('检查分段选择')
    await dialog.getByRole('button', { name: '创建自动化', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const row = page.locator('[data-automation]').filter({ hasText: '分段回归' })
    await row.getByRole('button', { name: '编辑' }).click()
    const edit = page.getByRole('dialog').filter({ has: page.getByLabel('间隔分钟数') })
    await edit.waitFor()
    assert.equal(await group(edit, '发送到').getByRole('button', { name: '项目群聊', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.equal(await group(edit, '重复周期').getByRole('button', { name: '每隔', exact: true }).getAttribute('aria-pressed'), 'true')
  }))
}

for (const width of [375, 1280]) {
  test(`普通 Chip ${width}px`, () => open(width, '/#/p/mist-tide/task/T-91022', async page => {
    const chips = page.locator('[data-ui-chips][data-appearance="capsule"]').first()
    await chips.waitFor()
    assert.ok(await chips.getByRole('button').count() >= 2)
    const look = await chips.evaluate(el => {
      const probe = document.createElement('i')
      probe.style.cssText = 'background-color: var(--ui-surface-2); border-radius: var(--ui-radius-pill)'
      document.body.append(probe)
      const want = { background: getComputedStyle(probe).backgroundColor, radius: getComputedStyle(probe).borderTopLeftRadius }
      probe.remove()
      return { want, display: getComputedStyle(el).display, track: getComputedStyle(el).backgroundColor,
        items: [...el.querySelectorAll('[data-ui-chip]')].map(chip => {
          const box = chip.getBoundingClientRect()
          const style = getComputedStyle(chip.querySelector('[data-ui-chip-capsule]'))
          return { width: box.width, height: box.height, background: style.backgroundColor, radius: style.borderTopLeftRadius, border: style.borderTopWidth, shadow: style.boxShadow }
        }) }
    })
    const text = JSON.stringify(look)
    assert.equal(look.display, 'flex', text)
    assert.equal(look.track, 'rgba(0, 0, 0, 0)', text)
    for (const item of look.items) {
      assert.deepEqual([item.background, item.radius, item.border, item.shadow], [look.want.background, look.want.radius, '1px', 'none'], text)
      assert.ok(item.height >= (width <= 768 ? 44 : 32) && (width > 768 || item.width >= 44), `触控尺寸不足 ${text}`)
    }
    await selectNextByKeyboard(page, chips)
  }))
}
