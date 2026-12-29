// cadora: T-810 C1, C2, C4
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
let browser
let page

const url = (project, scenario) => `${base}/#/p/${project}/settings?tab=feedback${scenario ? `&mock-scenario=${scenario}` : ''}`
const row = title => page.locator('main li[data-issue-id]').filter({ has: page.getByRole('heading', { name: title }) })
const open = async (project, scenario) => {
  await page?.close()
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(15000)
  await page.goto(url(project, scenario))
  await expect(page.getByRole('heading', { name: '问题反馈', exact: true }), '应打开问题反馈页').toBeVisible()
}

try {
  browser = await launch()

  // C1: every issue has its status, link, count, sync time and public text.
  await open('mist-tide')
  const statuses = [
    ['派工后运行一直停在等待', '处理中', 58],
    ['一次答复所有问题', '已完成', 52],
    ['自定义提示音', '不计划处理', 49],
    ['长标题在手机上被截断', '重复', 47],
    ['通知点开后停在空白页', '未知', 57],
  ]
  for (const [title, status, number] of statuses) {
    const item = row(title)
    await expect(item.locator('[data-issue-status]'), `C1: ${title} 的状态`).toHaveText(status)
    const link = item.getByRole('link', { name: `#${number}` })
    await expect(link).toHaveAttribute('href', `https://github.com/adougebabi/cadora/issues/${number}`)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noreferrer/)
  }
  await expect(row('反馈表单无法保存').locator('[data-issue-status]')).toHaveText('提交失败')
  // A function: each open() starts a new page.
  const first = () => row('派工后运行一直停在等待')
  await expect(first()).toContainText('缺陷')
  await expect(first()).toContainText('出现 3 次')
  await expect(first().locator('[data-issue-synced] time'), 'C1: 应有最后同步时间').toHaveAttribute('datetime', /^\d{4}-/)
  const toggle = first().getByRole('button', { name: '公开的全文' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(first().locator('[data-issue-body]')).toHaveCount(0)
  await toggle.click()
  await expect(first().locator('[data-issue-body]'), 'C1: 展开后应看到公开的全文').toBeVisible()
  await expect(first().locator('[data-issue-body]')).toContainText('运行环境')

  // C2: switching projects inside the app shows only that project's issues.
  await page.evaluate(() => { location.hash = '#/p/sand-bell/settings?tab=feedback' })
  await expect(row('看板希望能按标签筛选'), 'C2: 应显示另一个项目的反馈').toBeVisible()
  await expect(page.locator('main li[data-issue-id]'), 'C2: 不应混入其他项目的反馈').toHaveCount(1)

  // C4: no status yet reads as 未知, for the state and for the time.
  await open('mist-tide', 'issue-unknown')
  await expect(row('通知点开后停在空白页').locator('[data-issue-status]')).toHaveText('未知')
  await expect(row('通知点开后停在空白页').locator('[data-issue-synced]')).toHaveText('最后同步：未知')

  // C4: the sync on open fails for one issue, then 刷新状态 fails as a whole; the statuses stay.
  await open('mist-tide', 'issue-sync-failed')
  await expect(first().locator('[data-issue-sync-error]'), 'C4: 应写明单条同步失败的原因').toContainText('GitHub 请求超时')
  await expect(first().locator('[data-issue-status]')).toHaveText('处理中')
  await page.getByRole('button', { name: '刷新状态' }).click()
  await expect(page.getByRole('status').filter({ hasText: '状态没有刷新成功' }), 'C4: 应写明整体同步失败的原因').toContainText('GitHub 暂时无法访问')
  for (const [title, status] of statuses) await expect(row(title).locator('[data-issue-status]'), 'C4: 应保留原状态').toHaveText(status)

  // Empty list, no token, and the Cadora project itself.
  await open('mist-tide', 'issue-empty')
  await expect(page.locator('main')).toContainText('反馈由 PM bot 提交')
  await expect(page.locator('main')).toContainText('这个提给 cadora')
  await open('mist-tide', 'issue-unconfigured')
  await expect(page.getByRole('link', { name: '去连接 GitHub' }).or(page.getByRole('button', { name: '去连接 GitHub' }))).toHaveAttribute('href', /#\/settings/)
  await open('cadora')
  await expect(page.locator('main')).toContainText('直接让 PM 建任务')
  assert.equal(await page.getByRole('button', { name: '刷新状态' }).count(), 0, 'Cadora 自己的项目不需要刷新状态')
  console.log('C1、C2、C4 通过')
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
