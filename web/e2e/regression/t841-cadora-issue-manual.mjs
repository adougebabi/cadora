// cadora: T-841 C1, C2, C3
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { expect as baseExpect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'

const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const launch = require(evidenceDir ? resolve(evidenceDir, 'browser.cjs') : '../../../internal/space/browser.cjs')
const expect = baseExpect.configure({ timeout: 15000 })
const { base, close } = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const heights = { 375: 812, 390: 844, 768: 1024, 1024: 768, 1280: 900, 1440: 900 }
let browser
let page

const row = id => page.locator(`main li[data-issue-id="${id}"]`)
// Links styled as buttons may carry either role.
const control = (scope, name) => scope.getByRole('link', { name, exact: true }).or(scope.getByRole('button', { name, exact: true }))
const open = async (scenario, width = 1280) => {
  await page?.close()
  page = await browser.newPage({ viewport: { width, height: heights[width] }, hasTouch: width <= 768 })
  page.setDefaultTimeout(15000)
  // Records what the page copies; headless Chromium may refuse the real clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copied = text } } })
  })
  await page.goto(`${base}/#/p/mist-tide/settings?tab=feedback&mock-scenario=${scenario}`)
  await expect(page.getByRole('heading', { name: '问题反馈', exact: true }), `${scenario}：应打开问题反馈页`).toBeVisible()
}

/** Every manual record: one row of buttons that fits, at most one primary, touch size as on the failed record. */
async function assertActions(width, names) {
  const groups = page.getByRole('group', { name: '待手动提交记录操作' })
  await expect(groups, `${width}px 应有两条待手动提交的记录`).toHaveCount(2)
  for (const group of await groups.all()) {
    const boxes = await group.locator('[data-button-variant]').evaluateAll(list => list.map(el => {
      const { top, left, right, height } = el.getBoundingClientRect()
      const parent = el.parentElement.getBoundingClientRect()
      return { text: el.textContent.trim(), variant: el.dataset.buttonVariant, top, left, right, height, min: parent.left, max: parent.right, clipped: el.scrollWidth > el.clientWidth + 1 }
    }))
    const detail = `${width}px ${JSON.stringify(boxes)}`
    assert.deepEqual(boxes.map(box => box.text), names, `按钮和顺序不对 ${detail}`)
    assert.ok(boxes.every((box, i) => Math.abs(box.top - boxes[0].top) < 1 && Math.abs(box.height - boxes[0].height) < 1 && !box.clipped
      && box.left >= box.min - 1 && box.right <= box.max + 1 && (!i || box.left >= boxes[i - 1].right)), `按钮应在同一行且不重叠 ${detail}`)
    assert.ok(boxes.filter(box => box.variant === 'primary').length <= 1, `最多一个实心主按钮 ${detail}`)
  }
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main')
    return Math.max(document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth, main.scrollWidth - main.clientWidth)
  })
  assert.ok(overflow <= 0, `${width}px 横向溢出 ${overflow}px`)
}

try {
  browser = await launch()

  // C1: without a connection the record waits for the user and does not look like an error.
  await open('issue-unconfigured')
  const item = () => row('CI-9c1f07')
  await expect(item().locator('[data-issue-status]'), 'C1: 状态标签').toHaveText('待手动提交')
  await expect(item().locator('[data-issue-status] svg'), 'C1: 状态标签应有图标').toHaveCount(1)
  await expect(item(), 'C1: 应说明还没有提交').toContainText('内容已通过检查，还没有提交到 GitHub。打开后确认并提交即可，作者是你自己的 GitHub 账号。')
  await expect(item(), 'C1: 应说明不会重复创建').toContainText('会先查找，不会重复创建')
  const link = control(item(), '去 GitHub 手动提交')
  await expect(link).toHaveAttribute('href', /^https:\/\/github\.com\/adougebabi\/cadora\/issues\/new\?/)
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(page.locator('main'), 'C1: 不应出现提交失败').not.toContainText('提交失败')
  await expect(page.locator('main'), 'C1: 不应再引导设置令牌').not.toContainText('令牌')
  await expect(page.locator('main [data-issue-error]'), 'C1: 不应有错误说明').toHaveCount(0)
  const neutral = await item().evaluate(el => {
    const probe = document.createElement('i')
    document.body.append(probe)
    const read = (property, token) => { probe.style.setProperty(property, `var(${token})`); return getComputedStyle(probe).getPropertyValue(property) }
    const bad = [read('background-color', '--ui-danger-soft'), read('color', '--ui-danger-ink')]
    probe.remove()
    return [...el.querySelectorAll('[data-issue-status] *, [data-issue-manual], [data-issue-manual] *')]
      .filter(node => { const style = getComputedStyle(node); return bad.includes(style.backgroundColor) || bad.includes(style.color) }).length === 0
  })
  assert.ok(neutral, 'C1: 待手动提交不应使用错误色')
  await expect(page.locator('main')).toContainText('还没有连接 GitHub')
  await expect(control(page.locator('main'), '去连接 GitHub')).toHaveAttribute('href', /#\/settings/)
  await expect(item().getByRole('button', { name: '自动提交', exact: true }), 'C1: 没有连接时不显示自动提交').toHaveCount(0)

  // C2: a link that cannot hold the text says so and offers the full text, hidden marker included.
  const long = () => row('CI-4d8a12')
  await expect(long(), 'C2: 应提示链接放不下').toContainText('内容较长，链接里放不下')
  await expect(item().getByRole('button', { name: '复制全文' }), 'C2: 没截断的记录不需要复制').toHaveCount(0)
  await long().getByRole('button', { name: '复制全文', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__copied ?? ''), 'C2: 复制内容应包含隐藏标记').toContain('<!-- cadora-issue:CI-4d8a12 -->')
  const copied = await page.evaluate(() => window.__copied)
  assert.ok(copied.includes('第 40 步') && copied.includes('反馈编号：CI-4d8a12'), 'C2: 应复制完整内容')
  await expect(page.getByText('已复制全文')).toBeVisible()

  // Deleting asks first, then removes the record.
  await item().getByRole('button', { name: '删除', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '删除记录', exact: true }).click()
  await expect(item(), '删除后记录应消失').toHaveCount(0)

  // C3: an expired authorization asks to connect again; records stay manual.
  await open('issue-reauth')
  await expect(page.locator('main'), 'C3: 应提示授权失效').toContainText('GitHub 授权已失效')
  await expect(control(page.locator('main'), '去重新连接'), 'C3: 应能去重新连接').toHaveAttribute('href', /#\/settings/)
  await expect(page.locator('main')).not.toContainText('还没有连接 GitHub')
  await expect(item().locator('[data-issue-status]')).toHaveText('待手动提交')
  await expect(item().getByRole('button', { name: '自动提交', exact: true })).toHaveCount(0)

  // Connected: the same record can be submitted automatically. This is also the widest row of buttons.
  for (const width of [375, 390, 768, 1024, 1280, 1440]) {
    await open('issue-unconfigured', width)
    await assertActions(width, ['去 GitHub 手动提交', '删除'])
    await open('issue-connected', width)
    await assertActions(width, ['去 GitHub 手动提交', '自动提交', '删除'])
  }
  await expect(page.locator('main')).not.toContainText('还没有连接 GitHub')
  await item().getByRole('button', { name: '自动提交', exact: true }).click()
  await expect(item().locator('[data-issue-status]'), '自动提交后应更新状态').toHaveText('处理中')
  await expect(item().getByRole('link', { name: '#64' })).toBeVisible()
  console.log('C1、C2、C3 通过')
} catch (error) {
  const main = await page?.locator('main').innerText({ timeout: 1000 }).catch(() => '（没有 main）')
  console.error(`失败时的地址：${page?.url()}
失败时的页面内容：
${main?.slice(0, 2000)}`)
  throw error
} finally {
  try {
    await browser?.close()
  } finally {
    close()
  }
}
