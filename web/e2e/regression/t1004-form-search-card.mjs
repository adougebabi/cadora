// cadora: T-1004 C1
// 任务表单、看板紧凑搜索和敞开式聊天卡：输入框边框对比度 ≥ 3:1（失焦和聚焦都测），弹窗关闭按钮的热区够大而图标不变，
// 搜索能匹配、能显示无结果、能清空，敞开式卡片的最大宽度和间距不变。
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 15000 })
const base = previewUrl()
const shots = process.env.CADORA_EVIDENCE_DIR
const group = '/#/p/cadora/group?mock-scenario=groupSearch'
const board = `${group}&tab=board`

const focused = { light: [], dark: [] }

const style = (locator, ...names) => locator.evaluate((el, keys) => {
  const s = getComputedStyle(el)
  return Object.fromEntries(keys.map(key => [key, s[key]]))
}, names)

/** Border against the surface around the control, painted on a canvas so that any color format compares. */
async function checkBorder(control, label) {
  await expect(control, label).toBeVisible()
  await expect(control, `${label} 未聚焦`).not.toBeFocused()
  // The border color eases in after a focus or theme change.
  await expect.poll(() => control.evaluate(el => el.getAnimations().length)).toBe(0)
  const { ratio, width } = await control.evaluate(el => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const layers = []
    for (let node = el.parentElement; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor)
    const luminance = colors => {
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, 1, 1)
      for (const color of colors) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1) }
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255)
        .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const s = getComputedStyle(el)
    const [low, high] = [luminance(layers), luminance([...layers, s.borderTopColor])].sort((a, b) => a - b)
    return { ratio: (high + 0.05) / (low + 0.05), width: s.borderTopWidth }
  })
  assert.equal(width, '1px', `${label} 边框宽度`)
  assert.ok(ratio >= 3, `${label} 边框对比度只有 ${ratio.toFixed(2)}:1`)
}

/** A focused field, as drawn on the page: its border against its own fill, its focus ring against the surface around it. */
async function checkFocus(control, label) {
  await control.focus()
  await expect(control, `${label} 已聚焦`).toBeFocused()
  await expect.poll(() => control.evaluate(el => el.getAnimations().length)).toBe(0)
  const { ring, outline, width, borderRatio, ringRatio } = await control.evaluate(el => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
    const luminance = colors => {
      for (const color of ['white', ...colors]) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1) }
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255)
        .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    const around = []
    for (let node = el.parentElement; node; node = node.parentElement) around.unshift(getComputedStyle(node).backgroundColor)
    const s = getComputedStyle(el), fill = [...around, s.backgroundColor]
    const [, color, ring] = s.boxShadow.match(/^(.+\)) (0px 0px 0px [\d.]+px)$/) ?? []
    return {
      ring, outline: s.outlineWidth, width: s.borderTopWidth,
      borderRatio: contrast(luminance([...fill, s.borderTopColor]), luminance(fill)),
      ringRatio: color ? contrast(luminance([...around, color]), luminance(around)) : 0,
    }
  })
  assert.deepEqual({ ring, outline, width }, { ring: '0px 0px 0px 1px', outline: '0px', width: '1px' }, `${label} 焦点环和边框粗细`)
  assert.ok(borderRatio >= 3, `${label} 聚焦边框对输入框底色只有 ${borderRatio.toFixed(2)}:1`)
  assert.ok(ringRatio >= 3, `${label} 焦点环对周围底色只有 ${ringRatio.toFixed(2)}:1`)
  focused[label.includes('暗色') ? 'dark' : 'light'].push(borderRatio, ringRatio)
}

/** Points just inside the required square all reach the button, and its own box and glyph keep their size. */
async function checkClose(dialog, size, label) {
  const close = dialog.locator('> [data-slot=dialog-close]')
  await expect(close, `${label} 关闭按钮`).toBeVisible()
  await expect.poll(() => dialog.evaluate(el => el.getAnimations().length)).toBe(0)
  const found = await close.evaluate((el, size) => {
    const box = el.getBoundingClientRect(), panel = el.parentElement.getBoundingClientRect()
    const icon = el.querySelector('svg').getBoundingClientRect()
    const x = box.x + box.width / 2, y = box.y + box.height / 2, reach = size / 2 - 0.5
    const missed = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
      .filter(([dx, dy]) => !el.contains(document.elementFromPoint(x + dx * reach, y + dy * reach)))
    return { missed, box: [box.width, box.height], icon: [icon.width, icon.height], inset: [box.top - panel.top, panel.right - box.right].map(Math.round) }
  }, size)
  assert.deepEqual(found, { missed: [], box: [28, 28], icon: [22, 22], inset: [24, 24] }, `${label} 关闭按钮热区 ${size}px`)
}

async function projectForm(page, label) {
  await page.goto(`${base}/#/projects/new`)
  await checkBorder(page.getByLabel('仓库地址').first(), `${label} 仓库地址`)
  await checkFocus(page.getByLabel('仓库地址').first(), `${label} 仓库地址`)
}

async function taskForm(page, label, { width, touch }) {
  await page.goto(base + board)
  await page.getByRole('button', { name: '新建任务' }).first().click()
  const form = page.getByRole('dialog', { name: '新建任务' })
  const title = form.getByLabel('任务标题'), brief = form.locator('#task-brief'), picker = form.locator('#task-bot-cadora')
  const submit = form.getByRole('button', { name: '派工' })
  await expect(title).toBeVisible()
  await expect(submit, `${label} 没有标题不能派工`).toBeDisabled()

  await checkFocus(title, `${label} 任务标题`)
  if (shots) await page.screenshot({ path: `${shots}/t1004-focus-${label.replaceAll(' ', '-')}.png` })
  await checkFocus(brief, `${label} 任务说明`)
  await brief.focus()
  await checkBorder(title, `${label} 任务标题`)
  await title.focus()
  await checkBorder(brief, `${label} 任务说明`)
  await checkBorder(picker, `${label} 执行成员`)
  if (width > 768) await checkClose(form, touch ? 44 : 32, label)

  await title.fill('给批次索引补上跨项目筛选')
  await brief.fill('第一步：接口按批次返回任务。\n第二步：列表显示批次名称。\n第三步：手机端检查折行。')
  await expect(submit, `${label} 有标题可以派工`).toBeEnabled()
  await picker.click()
  const options = page.getByRole('option')
  await expect(options.first()).toBeVisible()
  await checkBorder(title, `${label} 下拉打开时的任务标题`)
  const choice = options.nth(1)
  const name = (await choice.textContent()).trim()
  await choice.click()
  await expect(picker, `${label} 下拉选中成员`).toContainText(name)
  if (shots) await page.screenshot({ path: `${shots}/t1004-form-${label.replaceAll(' ', '-')}.png` })
  await title.fill('   ')
  await expect(submit, `${label} 标题只有空格不能派工`).toBeDisabled()
}

/** Phones show forms as sheets, so their 44px check uses a dialog that stays a dialog. */
async function phoneDialog(page, label) {
  await page.goto(base + group)
  await expect(page.locator('[data-message-id]').last()).toBeVisible()
  await page.getByRole('button', { name: '查看 Diff' }).first().tap()
  const dialog = page.locator('[data-slot=dialog-content]')
  await expect(dialog).toBeVisible()
  await checkClose(dialog, 44, label)
}

async function boardSearch(page, label) {
  await page.goto(base + board)
  const cards = page.locator('.task-card')
  const search = page.locator('#board-search')
  await expect(cards.filter({ hasText: '看板按交付批次筛选' })).toBeVisible()
  const all = await cards.count()
  assert.deepEqual(await style(search, 'minHeight', 'fontSize', 'borderTopWidth', 'paddingLeft'),
    { minHeight: '0px', fontSize: '12px', borderTopWidth: '0px', paddingLeft: '0px' }, `${label} 看板搜索保持紧凑`)

  await search.fill('交付批次')
  await expect(cards.filter({ hasText: '归档查询分页方案' }), `${label} 不匹配的任务被筛掉`).toHaveCount(0)
  await expect(cards.filter({ hasText: '看板按交付批次筛选' }), `${label} 匹配的任务留下`).toBeVisible()
  const matched = await cards.count()
  assert.ok(matched > 0 && matched < all, `${label} 匹配 ${matched} / ${all}`)
  if (shots) await page.screenshot({ path: `${shots}/t1004-board-${label.replaceAll(' ', '-')}.png` })

  await search.fill('没有这样的任务')
  await expect(cards, `${label} 无结果`).toHaveCount(0)
  await expect(search, `${label} 无结果时搜索还在`).toBeVisible()
  await search.fill('')
  await expect(cards, `${label} 清空后任务都回来`).toHaveCount(all)
}

// No page renders surface="open" yet, so a real card of the group chat is switched to it in the page.
async function openCard(page, label, { width }) {
  await page.goto(base + group)
  const card = page.locator('[data-chat-layout=group] [data-pattern-card][class="@container"]').last()
  await expect(card).toBeVisible()
  // Set and measured in one step, again if the chat replaced the card just then: its live tasks redraw the list.
  const measure = () => card.evaluate(el => {
    if (!el.isConnected) return null
    el.dataset.surface = 'open'
    const s = getComputedStyle(el)
    return {
      maxWidth: s.maxInlineSize, gap: s.rowGap, border: s.borderTopWidth, padding: s.paddingTop, shadow: s.boxShadow,
      own: el.getBoundingClientRect().width, lane: el.parentElement.getBoundingClientRect().width,
    }
  })
  let measured = null
  await expect.poll(async () => (measured = await measure()) !== null, `${label} 敞开式卡片`).toBe(true)
  const { own, lane, ...found } = measured
  assert.deepEqual(found, { maxWidth: '676px', gap: '6px', border: '0px', padding: width < 1024 ? '0px' : '20px', shadow: 'none' }, `${label} 敞开式卡片`)
  assert.ok(Math.abs(own - Math.min(lane, 676)) < 1, `${label} 敞开式卡片宽 ${own}，所在列宽 ${lane}`)
}

const jobs = []
for (const colorScheme of ['light', 'dark']) {
  for (const width of [390, 768, 1024, 1280, 1440]) {
    jobs.push([projectForm, { width, colorScheme }], [taskForm, { width, colorScheme }])
  }
}
jobs.push([taskForm, { width: 1024, colorScheme: 'light', touch: true }])
for (const width of [390, 768]) jobs.push([phoneDialog, { width, colorScheme: 'light', touch: true }])
for (const width of [1024, 1280, 1440]) jobs.push([boardSearch, { width, colorScheme: 'light' }])
for (const width of [390, 768, 1024, 1280, 1440]) jobs.push([openCard, { width, colorScheme: 'light' }])

const browser = await launchBrowser()
const failures = []
const total = jobs.length
try {
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [scene, { width, colorScheme, touch = false }] = job
      const label = `${width}px ${colorScheme === 'dark' ? '暗色' : '亮色'}${touch ? ' 触屏' : ''}`
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme, hasTouch: touch, isMobile: touch, reducedMotion: 'reduce', serviceWorkers: 'block' })
      try {
        await scene(await context.newPage(), label, { width, touch })
      } catch (error) {
        failures.push(`C1 ${scene.name} ${label}: ${error.message}`)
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
console.log(`通过 C1：任务表单、看板搜索和敞开式卡片，共 ${total} 个场景；聚焦态最低对比度亮色 ${Math.min(...focused.light).toFixed(2)}、暗色 ${Math.min(...focused.dark).toFixed(2)}`)
