import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { prototypes } from './prototypes.ts'
const browser = await chromium.launch()
const base = 'http://127.0.0.1:5186/chat-lab/'
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.setDefaultTimeout(8500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (req) => {
    const u = new URL(req.url())
    if (/^https?:/.test(u.protocol) && (u.origin !== new URL(base).origin || u.pathname.startsWith('/api/')))
      errors.push(u.pathname)
  })
  await p.goto(base + '?page=board&pair=1')
  for (const [label, width] of [
    ['桌面端', 1440],
    ['手机端', 390],
  ]) {
    const frame = p.frameLocator('iframe[title="' + label + '"]')
    await frame.getByText('看板按交付批次筛选').first().waitFor()
    assert.equal(await frame.locator('html').evaluate((e) => e.clientWidth), width)
  }
  await p.locator('.review-notes summary').click()
  await p.getByLabel('任务状态可辨认').check()
  await p.getByLabel('评审结论').selectOption('需要调整')
  await p.getByLabel('反馈', { exact: true }).fill('双端核对')
  assert.ok(!decodeURIComponent(p.url()).includes('双端核对'))
  const file = p.waitForEvent('download')
  await p.getByRole('button', { name: '导出记录' }).click()
  assert.match(
    await readFile(await (await file).path(), 'utf8'),
    /需要调整[\s\S]*\[x\] 任务状态可辨认[\s\S]*双端核对/,
  )
  await p.reload()
  await p.locator('.review-notes summary').click()
  assert.equal(await p.getByLabel('反馈', { exact: true }).inputValue(), '双端核对')
  for (const entry of prototypes) {
    await p.getByLabel('评审页面').selectOption(entry.id)
    const preview = p.frameLocator('iframe').last()
    await preview.locator('main').first().waitFor()
    if (entry.load) {
      if (entry.id === 'answer') {
        await preview.getByRole('radio', { name: /保留摘录/ }).click()
        await preview.getByLabel('你的答复').fill('按最新摘录时间排序')
        await preview.getByRole('button', { name: '预览答复' }).click()
        await preview.getByRole('button', { name: '模拟发送' }).click()
        assert.match(await preview.getByRole('status').innerText(), /按最新摘录时间排序/)
        await p.frameLocator('iframe').first().locator('[data-plan-answer=asking]').waitFor()
      }
    } else
      await preview
        .getByText(/任务看板|任务详情|收件箱|项目规范|自动化|设置|空间/)
        .first()
        .waitFor({ state: 'attached' })
    const hash = await preview.locator('html').evaluate((el) => el.ownerDocument.location.hash)
    assert.equal(hash, '#' + entry.route)
    assert.equal(await p.locator('iframe').count(), 2)
    if (entry.id === 'empty-inbox')
      await p.frameLocator('iframe').first().getByText('这组没有待处理事项').waitFor()
    if (entry.id === 'task') await preview.getByText('交付指引默认收起多余条目').first().waitFor()
  }
  await p.locator('iframe').nth(1).waitFor()
  await p.getByLabel('评审页面').selectOption({ label: '群聊与 PM' })
  await p.frameLocator('iframe').first().locator('[role=log]').waitFor()
  assert.equal(await p.locator('iframe').count(), 1)
  await p.locator('.review-notes summary').click()
  assert.equal(await p.getByLabel('反馈', { exact: true }).inputValue(), '')
  // Exercise the real detail route as well as the lab's in-place decision flow.
  for (const width of [390, 1360]) {
    const detail = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390 })
    detail.setDefaultTimeout(7000)
    detail.on('pageerror', (e) => errors.push(e.message))
    detail.on('console', (m) => {
      if (m.type() === 'error') console.warn('详情页控制台', detail.url(), m.text().split('\n')[0])
    })
    for (const chat of ['pm', 'group']) {
      const url = base + 'frame.html?scene=pm-turns&mode=rules&chat=' + chat + '#/p/cadora/' + chat
      for (const [id, title] of [
        ['T-96105', '复用预览缓存'],
        ['T-96104', '核对导出样例'],
      ]) {
        await detail.goto(url)
        const link = detail.locator('[data-slot=message-bubble] [data-task-chip="' + id + '"]').first()
        await link.waitFor()
        await detail.evaluate(() => window.dispatchEvent(new Event('chat-release-follow')))
        await link.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        if (width === 390) await link.tap()
        else await link.click()
        await detail.waitForURL('**/task/' + id)
        await detail.getByText(title, { exact: true }).first().waitFor({ state: 'attached' })
      }
    }
    await detail.close()
  }
  console.log('通过：PM 和群聊的正文链接在手机轻触、桌面点击时均进入对应任务详情')
  assert.deepEqual(errors, [])
  console.log(prototypes.length, '组页面，双端预览、独立空状态、评审持久化、导出及切回会话均通过')
} finally {
  await browser.close()
}
