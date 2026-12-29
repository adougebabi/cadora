// cadora: T-810 C3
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

try {
  browser = await launch()
  page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true })
  page.setDefaultTimeout(15000)
  await page.goto(url('mist-tide', 'issue-failed'))

  const item = page.locator('main li[data-issue-id="CI-9c1f07"]')
  const retry = item.getByRole('button', { name: '重试提交', exact: true })
  const remove = item.getByRole('button', { name: '删除', exact: true })
  const reason = item.locator('[data-issue-error]')
  await expect(reason, 'C3: 失败记录应显示原因').toContainText('连接 GitHub 超时')
  await expect(item.getByText('去 GitHub 手动提交', { exact: true })).toHaveAttribute('href', /^https:\/\/github\.com\/adougebabi\/cadora\/issues\/new/)
  await item.getByRole('button', { name: '待提交的全文' }).click()
  const body = await item.locator('[data-issue-body]').innerText()

  // The mock's first retry fails again.
  // The request is short: record what gets disabled from before the click instead of polling for it.
  await item.evaluate(element => {
    const seen = window.__disabledDuringRetry = new Set()
    const record = () => element.querySelectorAll('button').forEach(button => {
      if (button.disabled || button.getAttribute('aria-disabled') === 'true') seen.add(button.textContent.trim())
    })
    new MutationObserver(record).observe(element, { subtree: true, childList: true, attributes: true })
  })
  await retry.click()
  await expect(reason, 'C3: 重试失败后应显示新的原因').toContainText('GitHub 请求次数已达上限')
  const disabled = await page.evaluate(() => [...window.__disabledDuringRetry])
  for (const name of ['重试提交', '删除']) assert.ok(disabled.some(text => text.includes(name)), `C3: 重试中应禁用「${name}」，实际禁用过：${JSON.stringify(disabled)}`)
  await expect(item.getByRole('heading', { name: '反馈表单无法保存' }), 'C3: 重试失败后标题应保留').toBeVisible()
  await expect(item.locator('[data-issue-body]'), 'C3: 重试失败后全文应保留').toHaveText(body, { useInnerText: true })
  await expect(retry).toBeEnabled()

  // Deleting asks first; cancelling keeps the record.
  await remove.click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(item).toBeVisible()

  // The second retry goes through.
  await retry.click()
  await expect(item.locator('[data-issue-status]'), 'C3: 重试成功后应更新状态').toHaveText('处理中')
  await expect(item.getByRole('link', { name: '#64' }), 'C3: 重试成功后应显示链接').toHaveAttribute('href', 'https://github.com/adougebabi/cadora/issues/64')
  await expect(retry).toHaveCount(0)

  // Confirming the deletion removes the record.
  await page.close()
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(url('mist-tide', 'issue-failed'))
  const kept = page.locator('main li[data-issue-id="CI-9c1f07"]')
  await kept.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '删除记录', exact: true }).click()
  await expect(kept, 'C3: 删除后记录应消失').toHaveCount(0)
  await expect(page.locator('main')).toContainText('还没有提交过问题反馈')
  console.log('C3 通过')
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
