// cadora: T-954 C2
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()

// Settings pages and their components neither read nor write the field.
const src = fileURLToPath(new URL('../../src/', import.meta.url))
for (const dir of ['pages', 'components']) {
  for (const file of readdirSync(`${src}${dir}`, { recursive: true }).filter(name => /\.tsx?$/.test(name))) {
    assert.doesNotMatch(readFileSync(`${src}${dir}/${file}`, 'utf8'), /humanWip/, `web/src/${dir}/${file} 仍引用 humanWipCap`)
  }
}

const browser = await launchBrowser()
try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    await page.goto(`${base}/#/p/cadora/settings?tab=workflow`)
    const other = page.getByRole('button', { name: '其他策略', exact: true })
    await expect(other).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('等你处理的上限')).toHaveCount(0)
    await other.click()
    const policies = page.getByTestId('other-policies')
    // The neighbouring limits stay.
    await expect(policies.getByText('单个任务最多运行', { exact: true }).first()).toBeVisible()
    await expect(policies.getByText('等你太久时', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('等你处理的上限')).toHaveCount(0)
    await page.close()
  }
  console.log('ok t954-no-human-wip-cap')
} finally {
  await browser.close()
}
