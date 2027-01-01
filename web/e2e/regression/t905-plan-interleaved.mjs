// cadora: T-905 C1
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const clips = ['摘录初稿按消息编号记录来源，存储位置待确认。', '摘录修订稿使用独立的 cue_clips 表，按用户和消息编号去重。']
const archive = ['归档查询按归档时间和记录编号生成分页游标。', '归档修订稿将筛选条件写入游标，切换筛选后从第一页读取。']

async function checkTask(page, id, own, other) {
  await page.goto(`${base}/#/p/cadora/task/${id}?mock-scenario=plan-detail-interleaved`)
  const section = page.locator('#technical-plan')
  const current = section.locator('#plan-方案')
  const rounds = section.locator('[data-plan-round]')
  await expect(current.locator('p').first()).toHaveText(own[1], { timeout: 15_000 })
  await expect(rounds.locator('h4'), `${id} 依次展示两轮`).toHaveText(['第 1 轮 · 方案 v1', '第 2 轮 · 方案 v2'])
  const first = rounds.first()
  await first.getByRole('button', { name: '查看 v1 正文' }).click()
  await expect(first.locator('[data-motion-fold] p').first()).toHaveText(own[0])
  await expect(rounds.last()).toContainText('当前版本')
  for (const text of other) await expect(section).not.toContainText(text)
}

const browser = await launchBrowser()
try {
  for (let pass = 1; pass <= 3; pass++) {
    // Use a fresh page per pair so both reads reach the mock instead of the query cache.
    const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' })
    await checkTask(page, 'T-60', clips, archive)
    await checkTask(page, 'T-61', archive, clips)
    await page.close()
    console.log(`第 ${pass} 次交替读取通过：T-60 [A.v1, A.v2]，T-61 [B.v1, B.v2]`)
  }
} finally {
  await browser.close()
}
