// cadora: T-609 C2
// cadora: T-609 C3
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const nav = page.getByRole('navigation', { name: '主导航' })
  const tab = name => nav.getByRole('link', { name: new RegExp(`^${name}(，|$)`) })

  await page.goto(`${base}/#/`)
  const headerFor = name => page.getByRole('main').locator('header').filter({
    has: page.getByRole('heading', { level: 1, name, exact: true }),
  })
  const workbench = headerFor('工作台')
  await expect(workbench).toBeVisible()
  const workbenchHeight = (await workbench.boundingBox()).height
  await expect(tab('工作台')).toHaveAttribute('aria-current', 'page')

  // Direct links can contain a trailing slash, including links opened outside the app.
  await page.goto(`${base}/#/inbox/`)
  const header = page.getByTestId('inbox-bar')
  await expect(header).toBeVisible()
  await expect(tab('收件箱')).toHaveAttribute('aria-current', 'page')
  assert.deepEqual(await nav.getByRole('link').evaluateAll(links =>
    links.map(link => link.getAttribute('aria-label').split('，')[0])), ['工作台', '收件箱', '设置'])
  assert.equal(await nav.evaluate(el => getComputedStyle(el).position), 'fixed')
  assert.notEqual(
    await tab('收件箱').evaluate(el => getComputedStyle(el).color),
    await tab('工作台').evaluate(el => getComputedStyle(el).color),
    'the active inbox tab uses the selected color',
  )

  const back = header.getByRole('button', { name: '返回' })
  const read = header.getByRole('button', { name: '全部已读' })
  const headerBox = await header.boundingBox()
  assert.equal(headerBox.height, workbenchHeight, 'inbox follows the workbench header height')
  async function assertTapTarget(button) {
    const box = await button.boundingBox()
    assert.ok(box.width >= 44)
    assert.ok(box.y >= headerBox.y && box.y + box.height <= headerBox.y + headerBox.height)
    assert.ok(await button.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      const middle = rect.top + rect.height / 2
      return [-21, 21].every(offset => el.contains(document.elementFromPoint(x, middle + offset)))
    }), 'the visible control or its touch area covers a 44px target')
  }
  for (const [button, icon] of [[back, '.lucide-arrow-left'], [read, '.lucide-check-check']]) {
    await expect(button.locator(`svg${icon}:first-child`)).toBeVisible()
    await assertTapTarget(button)
  }

  // The title row keeps its tap targets even on a shorter phone.
  await page.setViewportSize({ width: 390, height: 700 })
  const top = page.locator('.inbox-top')
  assert.ok((await top.boundingBox()).height <= 700 * 0.12)
  await expect(header).toHaveCSS('border-bottom-width', '1px')
  for (const button of [back, read]) {
    await assertTapTarget(button)
  }

  await expect(read).toBeEnabled()
  await read.click()
  await expect(read).toBeDisabled()
  await expect(page.locator('.inbox-unread')).toHaveCount(0)

  await back.click()
  await expect(tab('工作台')).toHaveAttribute('aria-current', 'page')
  await tab('收件箱').click()
  await expect(tab('收件箱')).toHaveAttribute('aria-current', 'page')
  const failure = page.locator('.inbox-card').filter({ hasText: 'T-91049' })
  await failure.getByRole('button', { name: '查看任务' }).click()
  await expect(page).toHaveURL(/\/task\/T-91049$/)
  await expect(nav).toHaveCount(0)

  await page.goto(`${base}/#/settings`)
  await expect(tab('设置')).toHaveAttribute('aria-current', 'page')
  const settingsHeader = headerFor('设置')
  await expect(settingsHeader).toBeVisible()
  assert.equal((await settingsHeader.boundingBox()).height, headerBox.height, 'inbox and settings header heights match')

  await page.goto(`${base}/#/p/cadora/pm`)
  const pmHeader = page.getByTestId('pm-bar')
  await expect(pmHeader).toBeVisible()
  await expect(nav).toHaveCount(0)
  assert.equal((await pmHeader.boundingBox()).height, headerBox.height, 'inbox and PM header heights match')
  console.log('ok t609-inbox-mobile')
} finally {
  await browser.close()
}
