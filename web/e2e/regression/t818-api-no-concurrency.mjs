// T-818 C1: API instance settings no longer expose the unused concurrency limit.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { previewBase } from '../preview-base.mjs'

const preview = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const require = createRequire(import.meta.url)
const launcher = process.env.CADORA_EVIDENCE_DIR
  ? require(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs')
  : require('../../../internal/space/browser.cjs')
const launch = launcher.default ?? launcher
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
try {
  await page.goto(preview.base + '/#/settings?section=engines', { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'API 实例' }).waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /并发上限/, 'API 实例列表和详情不应显示并发上限')
  const apiSection = page.getByRole('heading', { name: 'API 实例' }).locator('..')
  const rows = apiSection.locator('[data-directory-row]')
  assert.ok(await rows.count() > 0, '默认 mock 应提供至少一个 API 实例用于查看详情')
  await rows.first().click()
  await page.getByRole('dialog').waitFor()
  assert.doesNotMatch(await page.getByRole('dialog').innerText(), /并发上限/, 'API 实例详情不应显示并发上限')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '添加引擎', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加引擎' })
  await dialog.waitFor()
  assert.equal(await dialog.getByLabel('并发上限').count(), 0, '新建表单不应有并发上限输入')
} finally {
  await page.close()
  await browser.close()
  preview.close()
}
