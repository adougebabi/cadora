// cadora: T-905 C1
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const clipsV1 = '摘录初稿按消息编号记录来源，存储位置待确认。'
const archiveV1 = '归档查询按归档时间和记录编号生成分页游标。'
const clipsV2 = '摘录修订稿使用独立的 cue_clips 表，按用户和消息编号去重。'

const browser = await launchBrowser()
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  const section = page.locator('#technical-plan')
  const current = section.locator('#plan-方案')
  const rounds = section.locator('[data-plan-round]')

  for (let pass = 1; pass <= 3; pass++) {
    await page.goto(`${base}/#/p/cadora/task/T-60?mock-scenario=plan-detail-interleaved`)
    // A hash change alone can reuse both task details from the query cache.
    if (pass > 1) await page.reload()
    await expect(current).toBeVisible({ timeout: 30_000 })
    await expect(rounds.locator('h4')).toHaveText(['第 1 轮 · 方案 v1', '第 2 轮 · 方案 v2'])
    const first = rounds.first()
    await first.getByRole('button', { name: '查看 v1 正文' }).click()
    await expect(first.locator('[data-motion-fold]'), 'A 的历史正文只含 A.v1').toContainText(clipsV1)
    await expect(rounds.last()).toContainText('当前版本')
    await expect(current, 'A 的当前正文是 A.v2').toContainText(clipsV2)
    await expect(section, 'A 不包含 B.v1').not.toContainText(archiveV1)
    await first.getByRole('button', { name: '收起 v1 正文' }).click()

    await page.goto(`${base}/#/p/cadora/task/T-61?mock-scenario=plan-detail-interleaved`)
    await expect(current, 'B 的当前正文是 B.v1').toContainText(archiveV1, { timeout: 30_000 })
    await expect(section.getByText(/^v1 ·/)).toBeVisible()
    // A single version is rendered directly, with no history list.
    await expect(rounds).toHaveCount(0)
    await expect(section, 'B 不包含 A.v1').not.toContainText(clipsV1)
    await expect(section, 'B 不包含 A.v2').not.toContainText(clipsV2)
    console.log(`第 ${pass} 次交替读取通过：T-60 [A.v1, A.v2]，T-61 [B.v1]`)
  }
} finally {
  await browser.close()
}
