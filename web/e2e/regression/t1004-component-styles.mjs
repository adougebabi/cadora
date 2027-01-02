// cadora: T-1004 C1, C3
// 守护型：组件样式从全局样式表移回各自组件后，空态、步进器、通知、确认弹窗和群聊页的
// 紧凑搜索仍能在预览里走到，外观不变。
// 改动前的构建没有 spacesSingle 场景（参数被忽略，空间有多个），「并发设置」要多点一次「调整」，脚本两种都走得通。
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 15000 })
const base = previewUrl()
const WIDTHS = [390, 500, 768, 1024, 1280, 1440]
const spaces = '/#/spaces?mock-scenario=spacesSingle'
const shots = process.env.CADORA_EVIDENCE_DIR

const style = (locator, ...names) => locator.evaluate((el, keys) => {
  const s = getComputedStyle(el)
  return Object.fromEntries(keys.map(key => [key, s[key]]))
}, names)

/** Title and panel are on screen, and the title keeps its weight and size. */
async function checkPanel(page, panel, title, label) {
  await expect(panel, `${label} 面板可见`).toBeVisible()
  const heading = panel.getByRole('heading', { name: title })
  await expect(heading, `${label} 标题可见`).toBeInViewport()
  assert.deepEqual(await style(heading, 'fontWeight', 'fontSize'), { fontWeight: '700', fontSize: '20px' }, `${label} 标题样式`)
  const box = await panel.boundingBox()
  const { width, height } = page.viewportSize()
  assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height + 1, `${label} 面板超出视口 ${JSON.stringify(box)}`)
}

async function emptyInbox(page, width) {
  await page.goto(`${base}/#/inbox?inbox=empty`)
  const empty = page.locator('main [data-pattern-empty-state]').first()
  await expect(empty, `C3 ${width}px 收件箱空态`).toBeVisible()
  await expect(page.locator('main .inbox-card, main .inbox-history > li'), `C3 ${width}px 空收件箱没有记录`).toHaveCount(0)
  assert.deepEqual(await style(empty.locator('[data-pattern-empty-title]'), 'fontWeight', 'fontSize'),
    { fontWeight: '700', fontSize: '20px' }, `C3 ${width}px 空态标题`)
  await expect(empty.locator('[data-pattern-empty-icon]'), `C3 ${width}px 空态只有文字`).toBeHidden()
  if (shots) await page.screenshot({ path: `${shots}/t1004-empty-${width}.png` })
}

async function concurrency(page, width) {
  await page.goto(base + spaces)
  await page.getByRole('button', { name: /^并发设置/ }).click()
  const panel = page.getByRole('dialog', { name: '调整并发' })
  const adjust = page.getByRole('dialog', { name: '并发设置' }).getByRole('button', { name: '调整', exact: true }).first()
  await expect(panel.or(adjust).first()).toBeVisible()
  if (await adjust.isVisible()) await adjust.click()
  await checkPanel(page, panel, '调整并发', `C1 ${width}px 调整并发`)

  const stepper = panel.getByRole('group', { name: 'Bot 槽位' })
  const value = stepper.locator('output')
  const before = Number(await value.textContent())
  await stepper.getByRole('button', { name: /^增加/ }).click()
  await expect(value, `C3 ${width}px 步进器加一`).toHaveText(String(before + 1))
  const { width: w, height: h } = await stepper.getByRole('button', { name: /^减少/ }).boundingBox()
  assert.deepEqual([w, h], [40, 40], `C3 ${width}px 步进器按钮尺寸`)
  if (shots) await page.screenshot({ path: `${shots}/t1004-stepper-${width}.png` })

  await panel.getByRole('button', { name: '保存设置' }).click()
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: '并发已更新' })
  await expect(toast, `C3 ${width}px 通知`).toBeVisible()
  assert.ok(parseFloat((await style(toast, 'minBlockSize')).minBlockSize) > 0, `C3 ${width}px 通知最小高度`)
  if (shots) await page.screenshot({ path: `${shots}/t1004-toast-${width}.png` })
}

async function confirm(page, width) {
  await page.goto(base + spaces)
  await page.getByRole('button', { name: /^琥珀演示节点/ }).first().click()
  await page.getByRole('dialog').locator('[data-remove-space]').click()
  const panel = page.getByRole('alertdialog')
  await checkPanel(page, panel, '删除空间', `C1 ${width}px 确认弹窗`)
  const keep = panel.getByRole('button', { name: '保留空间' })
  await expect(keep, `C1 ${width}px 焦点在取消按钮`).toBeFocused()
  const [a, b] = await Promise.all([keep, panel.getByRole('button').last()].map(button => button.boundingBox()))
  assert.ok(a.y === b.y && a.height === 44 && b.height === 44, `C1 ${width}px 按钮同排等高 ${JSON.stringify([a, b])}`)
  if (shots) await page.screenshot({ path: `${shots}/t1004-confirm-${width}.png` })
  await keep.click()
  await expect(panel).toHaveCount(0)
}

/** The project search (Ctrl K) and the other searches of the group page: compact ones keep their own frame. */
async function groupSearch(page, width) {
  const messages = page.locator('[data-message-id]')
  await page.goto(`${base}/#/p/cadora/group?mock-scenario=groupSearch`)
  await expect(messages.filter({ hasText: '批次索引的手机端检查已经开始' })).toBeVisible()
  const phone = width <= 768

  if (!phone) {
    const inChat = page.getByRole('searchbox', { name: '搜索消息' })
    assert.deepEqual(await style(inChat, 'minHeight', 'fontSize', 'borderTopWidth'),
      { minHeight: '0px', fontSize: '12px', borderTopWidth: '0px' }, `C1 ${width}px 群聊搜索保持紧凑`)
    await inChat.fill('批次索引')
    await expect(messages.filter({ hasText: '预览节点的磁盘已经清理完' }), `C1 ${width}px 不匹配的消息被筛掉`).toHaveCount(0)
    await expect(messages.filter({ hasText: '批次索引今天分三步交付' })).toBeVisible()
    await inChat.fill('')
  }

  await page.keyboard.press('Control+k')
  const panel = page.getByRole('dialog', { name: phone ? '项目导航' : '搜索' })
  const search = panel.locator('#project-search')
  await expect(search, `C1 ${width}px 项目搜索`).toBeFocused()
  assert.deepEqual(await style(search, 'minHeight', 'height', 'fontSize', 'borderTopWidth', 'borderTopLeftRadius'), phone
    ? { minHeight: '44px', height: '44px', fontSize: '13px', borderTopWidth: '0px', borderTopLeftRadius: '12px' }
    : { minHeight: '46px', height: '46px', fontSize: '14px', borderTopWidth: '1px', borderTopLeftRadius: '10px' }, `C1 ${width}px 项目搜索样式`)
  await search.fill('批次索引')
  await expect(panel.getByText('雾汐标本馆').first(), `C1 ${width}px 搜到另一个项目`).toBeVisible()
  await expect(panel.getByText('砂铃巡星台'), `C1 ${width}px 不匹配的项目被筛掉`).toHaveCount(0)
  if (shots) await page.screenshot({ path: `${shots}/t1004-search-${width}.png` })
}

const browser = await launchBrowser()
const failures = []
try {
  for (const width of WIDTHS) {
    // A scenario is read when the page loads, so every scene gets its own page.
    await Promise.all([emptyInbox, concurrency, confirm, groupSearch].map(async scene => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
      try {
        await scene(await context.newPage(), width)
      } catch (error) {
        failures.push(`${scene.name} ${width}px: ${error.message}`)
      } finally {
        await context.close()
      }
    }))
  }
} finally {
  await browser.close()
}
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(`通过 C1 C3：空态、步进器、通知、确认弹窗和群聊搜索，${WIDTHS.join('/')} px`)
