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
  const savedToken = 'mock-regression-token-1234'
  const masked = '已保存（末四位 1234）'
  const clear = section.getByRole('button', { name: '清除令牌', exact: true })

  await expect(input, 'C1: 通用设置应提供令牌输入').toBeVisible()
  await input.fill(savedToken)
  await section.getByRole('button', { name: '保存令牌', exact: true }).click()
  await expect(section.getByPlaceholder(masked, { exact: true })).toBeVisible()
  await expect(input).toHaveValue('')

  await page.reload()
  await expect(section.getByPlaceholder(masked, { exact: true })).toBeVisible()
  await expect(input).toHaveValue('')
  await expect(clear).toBeEnabled()

  const draft = 'mock-unsaved-token-5678'
  await input.fill(draft)
  await section.getByRole('button', { name: '测试连接', exact: true }).click()
  await expect(section.getByRole('status'), 'C2: 原处应显示模拟连接失败的具体原因').toContainText('令牌无效或已过期')
  await expect(input).toHaveValue(draft)

  await clear.click()
  await page.getByRole('alertdialog').getByRole('button', { name: '清除令牌', exact: true }).click()
  await expect(section.getByRole('status')).toHaveText('令牌已清除')
  await expect(clear).toBeDisabled()
  await expect(input).toHaveAttribute('placeholder', '粘贴令牌')
  await page.reload()
  await expect(section.getByPlaceholder('粘贴令牌', { exact: true })).toBeVisible()
  await expect(clear).toBeDisabled()
  await expect(input).toHaveValue('')
  console.log('C1 和 C2 通过')
} finally {
  try {
    await browser?.close()
  } finally {
    close()
  }
}
