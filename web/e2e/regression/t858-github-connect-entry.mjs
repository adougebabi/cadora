// cadora: T-858 C1, C2, C3
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 9000 })
const base = previewUrl()
let browser
let page

const main = () => page.getByRole('main')
const section = () => main().locator('section').filter({
  has: page.getByRole('heading', { name: '问题反馈', exact: true }),
})
const control = (name, scope = section()) => scope.getByRole('button', { name, exact: true }).or(scope.getByRole('link', { name, exact: true }))
const requests = () => page.evaluate(() => window.__cadoraMockRequests.slice())
const clearRequests = () => page.evaluate(() => { window.__cadoraMockRequests.length = 0 })

async function openFeedback(scenario) {
  await page?.close()
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  await page.goto(`${base}/#/p/mist-tide/settings?tab=feedback&mock-scenario=${scenario}`)
  await expect(section(), `${scenario} 应打开项目问题反馈页`).toBeVisible()
}

try {
  browser = await launchBrowser()

  // C1 + C3: 点击「去连接 GitHub」应在原处进入设备流授权，不跳回 #/settings，且保留反馈列表与手动提交
  await openFeedback('issue-unconfigured')
  const connectBtn = control('去连接 GitHub')
  await expect(connectBtn).toBeVisible()
  const href = await connectBtn.getAttribute('href')
  assert.ok(!href || !/#?\/settings/.test(href), `C1 「去连接 GitHub」不得指向通用设置路由，实际 href=${href}`)

  await clearRequests()
  await connectBtn.click()
  assert.ok((await requests()).includes('POST /settings/cadora-issues/github/connect'), 'C1 应发起设备流授权请求')
  assert.ok(page.url().includes('/p/mist-tide/settings'), `C1 不应跳转到通用设置页，当前 URL=${page.url()}`)

  const deviceCode = section().locator('code')
  await expect(deviceCode, 'C1 应显示 8 位设备码').toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  const authLink = control('打开 GitHub 授权页')
  await expect(authLink).toHaveAttribute('href', 'https://github.com/login/device')
  await expect(authLink).toHaveAttribute('target', '_blank')

  // C3: 授权等待期间，反馈列表、待手动提交操作与展开全文保持可用
  await expect(section().getByRole('list', { name: '已提交的问题反馈' })).toBeVisible()
  await expect(section().getByRole('link', { name: '去 GitHub 手动提交' }).first()).toBeVisible()
  const expandBtn = section().getByRole('button', { name: '待提交的全文' }).first()
  await expandBtn.click()
  await expect(expandBtn).toHaveAttribute('aria-expanded', 'true')

  // 取消连接后回到未连接提示，再次连接可自动完成
  await control('取消连接').click()
  await expect(section()).toContainText('还没有连接 GitHub')
  await control('去连接 GitHub').click()
  await expect(section(), 'C1 授权完成后应就地切换为已连接状态').toContainText('自动提交')

  // C2 (场景一): GitHub App 未配置时，在原处说明原因并给出手动提交入口，不跳转设置页
  await openFeedback('auth-unavailable')
  await control('去连接 GitHub').click()
  assert.ok(page.url().includes('/p/mist-tide/settings'), `C2 未配置时不应跳转到设置页，当前 URL=${page.url()}`)
  await expect(section()).toContainText('此版本未配置 GitHub App')
  await expect(section().getByRole('link', { name: '去 GitHub 手动提交' }).first()).toHaveAttribute('href', /github\.com\/adougebabi\/cadora\/issues\/new/)

  // C2 (场景二): 授权失败时，在原处说明原因并给出重试与手动提交入口，不跳转设置页
  await openFeedback('auth-denied')
  await control('去连接 GitHub').click()
  await expect(section(), 'C2 授权被拒绝后应在原处显示具体原因').toContainText('GitHub 授权已被拒绝')
  assert.ok(page.url().includes('/p/mist-tide/settings'), `C2 授权失败时不应跳转到设置页，当前 URL=${page.url()}`)
  await expect(control('重试连接')).toBeVisible()
  await expect(section().getByRole('link', { name: '去 GitHub 手动提交' }).first()).toBeVisible()
} finally {
  await browser?.close()
}
