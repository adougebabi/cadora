// cadora: T-905 C3
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

async function checkRefresh(page, entry) {
  await page.goto(`${base}/#/p/cadora/task/T-60?mock-scenario=plan-detail-three-rounds#${entry}`)

  const section = page.locator('#technical-plan')
  const first = section.locator('[data-plan-round="1"]')
  const second = section.locator('[data-plan-round="2"]')
  const openFirst = first.getByRole('button', { name: '查看 v1 正文' })
  const openSecond = second.getByRole('button', { name: '查看 v2 正文' })
  await expect(openFirst, '历史方案已加载').toBeVisible({ timeout: 30_000 })

  // The two-round baseline has only v1 available to expand. Exercise the same reload before checking v3.
  const hasSecondFold = await openSecond.isVisible()
  const selected = hasSecondFold ? 2 : 1
  const firstBody = first.locator('[data-motion-fold]').getByText('摘录记录的存放位置等拍板')
  const secondBody = second.locator('[data-motion-fold]').getByText('唯一索引保证幂等')
  const selectedBody = hasSecondFold ? secondBody : firstBody
  await openFirst.click()
  await expect(firstBody).toBeVisible()
  if (hasSecondFold) {
    await first.getByRole('button', { name: '收起 v1 正文' }).click()
    await openSecond.click()
  }
  await expect(selectedBody).toBeVisible()
  await selectedBody.scrollIntoViewIfNeeded()
  await expect(selectedBody).toBeInViewport()
  await expect(page).toHaveURL(new RegExp(`#${entry}$`))

  await page.reload()
  await expect(section.locator('[data-plan-round="1"] h4')).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(new RegExp(`#${entry}$`))
  const selectedRound = section.locator(`[data-plan-round="${selected}"]`)
  await expect(selectedRound.getByRole('button', { name: `收起 v${selected} 正文` })).toHaveAttribute('aria-expanded', 'true')
  await expect(selectedBody, `刷新后 v${selected} 正文仍展开`).toBeVisible()
  await expect(selectedBody, `刷新后第一屏可见 v${selected} 正文`).toBeInViewport({ ratio: 0.5 })

  await expect(section.locator('[data-plan-round] h4')).toHaveText([
    '第 1 轮 · 方案 v1',
    '第 2 轮 · 方案 v2',
    '第 3 轮 · 方案 v3',
  ])
  await expect(openFirst).toHaveAttribute('aria-expanded', 'false')
  await expect(secondBody).toBeVisible()
  await expect(section.locator('#plan-方案')).toContainText('游标由摘录时间和记录 ID 组成，按这两个字段倒序翻页。')
}

try {
  for (const width of [390, 500, 768, 1280, 1440, 375]) {
    const failures = []
    for (const entry of ['technical-plan', 'plan-feedback', 'plan-approve']) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, serviceWorkers: 'block' })
      try {
        await checkRefresh(page, entry)
        console.log(`${width}px #${entry} 刷新后 v2 仍展开，首屏可见正文`)
      } catch (error) {
        failures.push(`${width}px #${entry} ${error.message}`)
      } finally {
        await page.close()
      }
    }
    if (failures.length) throw new Error(failures.join('\n'))
  }
} finally {
  await browser.close()
}
