// cadora: T-876 C1
// cadora: T-876 C2
// cadora: T-876 C3
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 9000 })
const base = previewUrl()
const settingsPath = '/settings/cadora-issues'
const sensitivePattern = /\b(?:access_token|refresh_token|client_secret|bearer)\b|gh[oup]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}/i

let browser
let page
const consoleLogs = []

const section = () => page.locator('section').filter({
  has: page.getByRole('heading', { name: 'Cadora 问题反馈', exact: true }),
})
const button = name => section().getByRole('button', { name, exact: true })
const requests = () => page.evaluate(() => window.__cadoraMockRequests.slice())
const clearRequests = () => page.evaluate(() => { window.__cadoraMockRequests.length = 0 })
const countSettingsRequests = async () => (await requests()).filter(path => path === settingsPath).length

try {
  browser = await launchBrowser()
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  page.on('console', msg => {
    consoleLogs.push(`[${msg.type()}] ${msg.text()}`)
  })

  await page.goto(`${base}/#/settings?mock-scenario=auth-poll-refresh`)
  await expect(section(), '应打开通用设置中的 Cadora 问题反馈').toBeVisible()
  await expect(section(), '初始应处于未连接状态').toContainText('未连接 GitHub')

  await clearRequests()
  await button('连接 GitHub 账号').click()
  assert.ok((await requests()).includes('POST /settings/cadora-issues/github/connect'), '应实际发起设备流连接')

  const device = section().locator('code')
  await expect(section(), '点击连接后应进入等待授权状态').toContainText('等待 GitHub 授权')
  await expect(device, '应显示 8 位设备码').toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  const code = (await device.textContent())?.trim()
  assert.ok(code, '设备码不应为空')
  await expect(button('取消连接'), '等待授权时应显示取消连接按钮').toBeVisible()

  // C1: 刷新浏览器页面后，继续轮询同一设备码并保留取消按钮，不回到未连接初始状态
  await page.reload()
  await expect(section(), 'C1 刷新后应仍显示反馈设置').toBeVisible()
  await expect(section(), 'C1 刷新后不应回到未连接初始状态').not.toContainText('未连接 GitHub')
  await expect(section(), 'C1 刷新后应保持等待 GitHub 授权状态').toContainText('等待 GitHub 授权')
  await expect(device, 'C1 刷新后应保留同一设备码').toHaveText(code)
  await expect(button('取消连接'), 'C1 刷新后应保留取消连接按钮').toBeEnabled()

  await clearRequests()
  await expect.poll(countSettingsRequests, {
    timeout: 6000,
    intervals: [150, 300],
    message: 'C1 刷新后应继续轮询反馈设置接口',
  }).toBeGreaterThan(0)

  // C2: 刷新后收到正常的等待授权响应时，仍显示等待授权状态且不显示错误提示
  await expect(section(), 'C2 正常轮询响应后应保持等待授权状态').toContainText('等待 GitHub 授权')
  await expect(device, 'C2 正常轮询响应后应保留同一设备码').toHaveText(code)
  await expect(section(), 'C2 正常轮询响应时不应显示错误提示').not.toContainText(/异常|失败|未能读取/)

  // C3: 刷新后收到异常响应时，显示出错提示，保留设备码与取消按钮，且提示与日志不出现明文令牌或敏感字段
  await page.evaluate(() => {
    sessionStorage.setItem('cadora:mock-auth-poll-error', '1')
  })
  await expect(section(), 'C3 异常响应后应显示出错提示').toContainText('授权服务响应异常，请稍后重试', { timeout: 15000 })
  await expect(section(), 'C3 异常响应时应保留等待授权状态').toContainText('等待 GitHub 授权')
  await expect(device, 'C3 异常响应时应保留同一设备码').toHaveText(code)
  await expect(button('取消连接'), 'C3 异常响应时应保留取消连接按钮').toBeEnabled()

  const sectionText = await section().innerText()
  assert.ok(!sensitivePattern.test(sectionText), `C3 页面提示不应包含明文令牌或敏感字段: ${sectionText}`)
  for (const log of consoleLogs) {
    assert.ok(!sensitivePattern.test(log), `C3 控制台日志不应包含明文令牌或敏感字段: ${log}`)
  }

  // 后续正常响应恢复时，错误提示消失
  await page.evaluate(() => {
    sessionStorage.removeItem('cadora:mock-auth-poll-error')
  })
  await expect(section(), 'C3 后续恢复正常响应后错误提示应消失').not.toContainText('授权服务响应异常', { timeout: 10000 })
  await expect(device, 'C3 恢复正常响应后应仍保留同一设备码').toHaveText(code)
  await expect(button('取消连接'), 'C3 恢复正常响应后应仍保留取消连接按钮').toBeEnabled()

  // 清理等待会话
  await button('取消连接').click()
  await expect(section()).toContainText('未连接 GitHub')

  console.log('T-876 C1–C3 通过')
} catch (error) {
  const diagnostics = await page?.locator('body').innerText({ timeout: 1000 }).catch(() => '(页面文本不可读取)')
  console.error(`页面 ${page?.url()}\n${diagnostics?.slice(0, 3000)}`)
  throw error
} finally {
  await browser?.close()
}
