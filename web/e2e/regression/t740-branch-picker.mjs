// cadora: T-740 C1
// cadora: T-740 C2
// cadora: T-740 C3
// cadora: T-740 C4
// cadora: T-740 C5
// cadora: T-740 C6
// cadora: T-740 R1.3
// 目标分支：仓库页一行显示当前值，点开后在弹窗里搜索、选择或输入分支；输错时保留输入并说明原因，存好后仓库页显示新值。
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

async function checkLayout(control, width) {
  const box = await control.boundingBox()
  const minimum = width <= 768 ? 44 : 32
  assert.ok(box && box.width >= minimum && box.height >= minimum, `触控区域小于 ${minimum} × ${minimum}（视口 ${width}）`)
  assert.ok(await control.evaluate(element => {
    const root = document.scrollingElement
    const main = document.querySelector('main')
    const rect = element.getBoundingClientRect()
    return root.scrollWidth <= root.clientWidth && main.scrollWidth <= main.clientWidth && rect.left >= 0 && rect.right <= innerWidth
  }), `分支选择区出现横向溢出（视口 ${width}）`)
}

try {
  for (const width of [1440, 1024, 768, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block',
    })
    try {
      await page.goto(new URL('/#/p/cadora/settings?tab=repository', base).href)
      const opener = page.getByRole('button', { name: /^目标分支/ })
      const editor = page.getByRole('dialog', { name: '目标分支', exact: true })
      const field = editor.getByRole('combobox', { name: '目标分支' })
      const save = editor.getByRole('button', { name: '保存分支', exact: true })
      const results = page.getByRole('listbox', { name: '仓库里的分支' })
      await expect(opener.getByText('dev', { exact: true })).toBeVisible()
      await expect(editor).toHaveCount(0)
      await checkLayout(opener, width)

      await opener.click()
      await expect(field).toHaveValue('dev')
      await field.fill('RELEASE/2.1')
      await expect(results.getByRole('option')).toHaveText(['release/2.1-rc'])
      await field.fill('no-matching-branch')
      await expect(editor.getByText('没有匹配的分支，试试其他关键词', { exact: true })).toBeVisible()
      await expect(results).toBeHidden()
      await field.fill('release/2.1')
      const option = results.getByRole('option', { name: 'release/2.1-rc', exact: true })
      for (const control of [option, field, save]) await checkLayout(control, width)
      await option.click()
      await expect(field).toHaveValue('release/2.1-rc')
      await expect(results).toBeHidden()

      // A matching partial name still fails exact validation. Keep the match available to correct it.
      await field.fill('release/2.1')
      await save.click()
      const error = editor.getByRole('alert').filter({ hasText: '仓库里没有找到「release/2.1」' })
      await expect(error).toBeVisible()
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(field).toHaveValue('release/2.1')
      await expect(field).toBeEditable()
      await expect(results.getByRole('option')).toHaveText(['release/2.1-rc'])
      for (const element of [field, error, option, save]) await expect(element).toBeInViewport({ ratio: 0.99 })
      await field.press('ArrowDown')
      await field.press('Enter')
      await expect(field).toHaveValue('release/2.1-rc')
      await expect(field).not.toHaveAttribute('aria-invalid', 'true')
      await save.click()
      await expect(editor).toHaveCount(0)
      await expect(opener.getByText('release/2.1-rc', { exact: true })).toBeVisible()

      // An empty value is allowed and shown as 未设置.
      await opener.click()
      await expect(field).toHaveValue('release/2.1-rc')
      await field.fill('')
      await save.click()
      await expect(editor).toHaveCount(0)
      await expect(opener.getByText('未设置', { exact: true })).toBeVisible()
    } finally {
      await page.close()
    }
  }
  console.log('ok t740-branch-picker')
} finally {
  await browser.close()
}
