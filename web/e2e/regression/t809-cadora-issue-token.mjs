// cadora: T-820 C1
// cadora: T-820 C2
// cadora: T-820 C3
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'

const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const launch = require(evidenceDir ? resolve(evidenceDir, 'browser.cjs') : '../../../internal/space/browser.cjs')
const { base, close } = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
let browser

try {
  browser = await launch()
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
  page.setDefaultTimeout(8000)
  await page.goto(`${base}/#/settings?mock-scenario=issue-failed`)

  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Cadora 问题反馈', exact: true }) })
  const input = section.getByLabel('个人访问令牌')
  const savedToken = `ghp_${'long-secret-segment-'.repeat(80)}1234`
  const savedPlaceholder = '已保存（末四位 1234）'
  const clear = section.getByRole('button', { name: '清除令牌', exact: true })

  await expect(input, 'C1: 令牌输入框应可见').toBeVisible()
  await input.fill(savedToken)
  await section.getByRole('button', { name: '保存令牌', exact: true }).click()
  await expect(input).toHaveValue('')
  await expect(input).toHaveAttribute('placeholder', savedPlaceholder)
  await expect(input).not.toHaveAttribute('placeholder', new RegExp(savedToken.slice(0, 24)))

  await page.reload()
  await expect(input).toHaveAttribute('placeholder', savedPlaceholder)
  await expect(input).toHaveValue('')
  await expect(clear).toBeEnabled()

  const draft = `ghp_${'unsaved-multiline-test-'.repeat(24)}5678`
  await input.fill(draft)
  await section.getByRole('button', { name: '测试连接', exact: true }).click()
  const failure = section.getByRole('status')
  await expect(failure, 'C2: 原处应显示 mock 注入的具体多行失败原因').toContainText('令牌无效或已过期。')
  await expect(failure).toContainText('请检查令牌权限是否包含 Issues 写入。')
  await expect(failure).toContainText('若令牌已轮换，请粘贴最新令牌后重试。')
  await expect(input).toHaveValue(draft)

  await clear.click()
  await page.getByRole('alertdialog').getByRole('button', { name: '清除令牌', exact: true }).click()
  await expect(section.getByRole('status')).toHaveText('令牌已清除')
  await expect(clear).toBeDisabled()
  await expect(input).toHaveAttribute('placeholder', '粘贴令牌')
  await page.reload()
  await expect(input).toHaveAttribute('placeholder', '粘贴令牌')
  await expect(clear).toBeDisabled()
  await expect(input).toHaveValue('')

  // C3: the mock's push channel injects the real topic event; request log records mock API calls.
  await expect.poll(() => page.evaluate(() => typeof window.__cadoraMockEmitTopics)).toBe('function')
  await page.evaluate(() => { window.__cadoraMockRequests.length = 0 })
  await page.evaluate(() => window.__cadoraMockEmitTopics(['issues']))
  await expect.poll(() => page.evaluate(() => window.__cadoraMockRequests.length)).toBeGreaterThan(0)
  await expect.poll(() => page.evaluate(() => window.__cadoraMockRequests.some(path => path.startsWith('query:cadoraIssueSettings')))).toBe(true)
  const actualRequests = await page.evaluate(() => window.__cadoraMockRequests.slice())
  if (!actualRequests.includes('/settings/cadora-issues') || actualRequests.some(path => path !== '/settings/cadora-issues' && path !== 'query:cadoraIssueSettings')) {
    throw new Error(`C3: issues 通知应只请求反馈设置数据；实际请求列表：${JSON.stringify(actualRequests)}`)
  }
  console.log(`C1、C2、C3 通过；issues 通知实际请求：${JSON.stringify(actualRequests)}`)
} catch (error) {
  if (browser) {
    const pages = browser.contexts().flatMap(context => context.pages())
    const page = pages[0]
    if (page) {
      const diagnostics = await page.locator('body').innerText().catch(() => '(页面文本不可读取)')
      const requests = await page.evaluate(() => window.__cadoraMockRequests ?? []).catch(() => [])
      console.error(`诊断：页面实际文本=${JSON.stringify(diagnostics.slice(0, 2500))}；mock 请求=${JSON.stringify(requests)}`)
    }
  }
  throw error
} finally {
  try {
    await browser?.close()
  } finally {
    close()
  }
}
