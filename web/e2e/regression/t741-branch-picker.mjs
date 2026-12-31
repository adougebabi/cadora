// cadora: T-741 C1
// cadora: T-741 C2
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const screenshotDir = process.argv.includes('--screenshots') && (process.env.CADORA_EVIDENCE_DIR || tmpdir())
if (screenshotDir) await mkdir(screenshotDir, { recursive: true })

const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const touch = width === 390
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: touch,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    try {
      const url = new URL('/#/p/empty-repository/settings?tab=repository', base)
      await page.goto(url.href)
      const trigger = page.getByRole('button', { name: /^目标分支/ })
      const summary = trigger.getByText('未设置', { exact: true })
      const editor = page.getByRole('dialog', { name: '目标分支', exact: true })
      const field = editor.getByRole('combobox', { name: '目标分支' })
      const list = page.getByRole('listbox', { name: '仓库里的分支' })
      const options = list.getByRole('option')
      const empty = editor.getByText('先在仓库里创建分支', { exact: true })
      const save = editor.getByRole('button', { name: '保存分支', exact: true })
      const recheck = editor.getByRole('button', { name: '重新检查仓库', exact: true })
      const open = () => touch ? trigger.tap() : trigger.click()

      await expect(summary).toBeVisible()
      await expect(trigger.locator('svg').last()).toBeVisible()
      await expect(editor).toBeHidden()
      await expect(list).toBeHidden()
      await checkControls(width, trigger)
      await screenshot(page, width, 'collapsed')

      await open()
      await expect(empty).toBeVisible()
      await expect(field).toHaveValue('')
      await expect(list).toBeHidden()
      await checkControls(width, field, recheck, save)
      await screenshot(page, width, 'empty')
      await save.click()
      await expect(editor).toBeHidden()
      await expect(summary).toBeVisible()

      await open()
      await expect(empty).toBeVisible()
      await field.fill('workbench/preview')
      await save.click()
      const error = editor.getByRole('alert').filter({ hasText: '仓库里没有找到「workbench/preview」' })
      await expect(error).toBeVisible()
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(field).toBeEditable()
      await screenshot(page, width, 'invalid')

      // Set the mock flag during the recheck. Hash history merges the outer query into the
      // route query on navigation, so use native replaceState and restore the URL before navigating.
      const settingsUrl = page.url()
      const fixtureUrl = new URL(settingsUrl)
      fixtureUrl.searchParams.set('branch-picker', 'first-push')
      const replaceUrl = href => page.evaluate(url => {
        History.prototype.replaceState.call(history, history.state, '', url)
      }, href)
      await replaceUrl(fixtureUrl.href)
      try {
        await recheck.click()
        await expect(error).toBeHidden()
        await expect(options).toHaveText(['workbench/preview'])
      } finally {
        await replaceUrl(settingsUrl)
      }
      // The recheck toast sits over the sheet for a few seconds; move the pointer off it so it can time out.
      await page.mouse.move(0, 0)
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
      await field.fill('')
      await expect(options).toHaveText(['workbench/stable', 'workbench/preview', 'docs/initial'])
      await field.fill('BENCH/')
      await expect(options).toHaveText(['workbench/stable', 'workbench/preview'])
      await checkControls(width, field, options.first(), options.last(), save)
      await screenshot(page, width, 'search')
      if (touch) await options.last().tap()
      else await options.last().click()
      await expect(field).toHaveValue('workbench/preview')
      await expect(field).toHaveAttribute('aria-expanded', 'false')
      await expect(list).toBeHidden()

      await save.click()
      await expect(editor).toBeHidden()
      await page.evaluate(() => { location.hash = '#/p/empty-repository/settings?tab=workflow' })
      await expect(trigger).toHaveCount(0)
      await page.evaluate(() => { location.hash = '#/p/empty-repository/settings?tab=repository' })
      await expect(trigger.getByText('workbench/preview', { exact: true })).toBeVisible()
      await expect(list).toBeHidden()
      await screenshot(page, width, 'saved')
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}

async function checkControls(width, ...controls) {
  const minSize = width === 390 ? 44 : 32
  for (const control of controls) {
    const box = await control.boundingBox()
    assert.ok(box && box.width >= minSize && box.height >= minSize, `控件命中区域小于 ${minSize}px`)
    assert.ok(box.x >= 0 && box.x + box.width <= width, `控件超出 ${width}px 视口`)
  }
  const fits = await controls[0].page().evaluate(() => {
    const main = document.querySelector('main')
    const root = document.scrollingElement
    return main.scrollWidth <= main.clientWidth && root.scrollWidth <= root.clientWidth
  })
  assert.ok(fits, `页面在 ${width}px 视口下出现横向溢出`)
}

async function screenshot(page, width, state) {
  if (!screenshotDir) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(screenshotDir, `t741-${width}-${state}.png`), animations: 'disabled' })
}
