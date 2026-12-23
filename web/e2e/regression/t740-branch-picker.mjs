// cadora: T-740 C1
// cadora: T-740 C2
// cadora: T-740 C3
// cadora: T-740 C4
// cadora: T-740 C5
// cadora: T-740 C6
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2]
assert.ok(base, '用法：node web/e2e/regression/t740-branch-picker.mjs "$BASE_URL"')

const browser = await chromium.launch()
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width === 390,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    try {
      await page.goto(new URL('/#/p/cadora/settings?tab=repository', base).href)
      const opener = page.getByRole('button', { name: '选择分支', exact: true })
      const closer = page.getByRole('button', { name: '收起选择', exact: true })
      const search = page.getByRole('textbox', { name: '搜索分支' })
      const field = page.getByRole('textbox', { name: '目标分支' })
      const save = page.getByRole('button', { name: '保存分支', exact: true })
      const results = page.getByRole('list', { name: '仓库里的分支' })
      await expect(opener).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByText('dev', { exact: true })).toBeVisible()
      await expect(search).toBeHidden()
      await expect(results).toBeHidden()
      await expect(field).toBeHidden()
      await checkLayout(opener, width)

      await opener.click()
      await expect(closer).toHaveAttribute('aria-expanded', 'true')
      await expect(search).toBeVisible()
      await expect(results.getByRole('button').first()).toBeVisible()
      await search.fill('RELEASE/2.1')
      await expect(results.getByRole('button')).toHaveText(['release/2.1-rc'])
      await search.fill('no-matching-branch')
      await expect(page.getByText('没有匹配的分支，试试其他关键词', { exact: true })).toBeVisible()
      await expect(results).toBeHidden()
      await search.fill('release/2.1')
      const option = results.getByRole('button', { name: 'release/2.1-rc', exact: true })
      for (const control of [search, option, closer, field, save]) {
        await checkLayout(control, width)
      }

      await option.click()
      await expect(field).toHaveValue('release/2.1-rc')
      await expect(field).toBeFocused()
      await expect(opener).toHaveAttribute('aria-expanded', 'false')
      await expect(results).toBeHidden()

      await field.fill('branch-that-does-not-exist')
      await save.click()
      await expect(page.getByRole('alert')).toContainText('仓库里没有找到「branch-that-does-not-exist」')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(field).toBeEditable()
      await field.fill('release/2.1-rc')
      await expect(field).not.toHaveAttribute('aria-invalid', 'true')
      await save.click()
      await expect(field).toBeHidden()
      await expect(page.getByText('release/2.1-rc', { exact: true })).toBeVisible()
      await page.getByRole('tab', { name: '流程与策略' }).click()
      await page.getByRole('tab', { name: /仓库与接入检查/ }).click()
      await expect(opener).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByText('release/2.1-rc', { exact: true })).toBeVisible()

      await page.goto(new URL('/#/p/empty-repository/settings?tab=repository', base).href)
      await expect(page.getByText('未设置', { exact: true })).toBeVisible()
      await expect(opener).toHaveAttribute('aria-expanded', 'false')
      await opener.click()
      await expect(page.getByText('先在仓库里创建分支', { exact: true })).toBeVisible()
      await expect(results).toBeHidden()
      await expect(field).toHaveValue('')
      await checkLayout(search, width)
      await save.click()
      await expect(field).toBeHidden()
      await expect(page.getByText('未设置', { exact: true })).toBeVisible()
      await expect(opener).toHaveAttribute('aria-expanded', 'false')
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}

async function checkLayout(control, width) {
  const box = await control.boundingBox()
  const minimum = width === 390 ? 44 : 32
  assert.ok(box && box.width >= minimum && box.height >= minimum,
    `触控区域小于 ${minimum} × ${minimum}（视口 ${width}）`)
  const fits = await control.evaluate(element => {
    const documentWidth = document.scrollingElement
    const main = element.closest('main')
    const rect = element.getBoundingClientRect()
    return documentWidth.scrollWidth <= documentWidth.clientWidth &&
      main.scrollWidth <= main.clientWidth && rect.left >= 0 && rect.right <= innerWidth
  })
  assert.ok(fits, `分支选择区出现横向溢出（视口 ${width}）`)
}
