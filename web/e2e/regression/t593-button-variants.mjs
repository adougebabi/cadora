// cadora: T-593 C2
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const preview = 'T-592 按钮原型'

async function expectToken(button, property, value) {
  const expected = await button.evaluate((element, { property, value }) => {
    const probe = element.appendChild(document.createElement('span'))
    probe.style.setProperty(property, value)
    const computed = getComputedStyle(probe).getPropertyValue(property)
    probe.remove()
    return computed
  }, { property, value })
  await expect(button).toHaveCSS(property, expected)
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' })
  const sample = name => page.getByRole('region', { name: preview }).getByRole('button', { name, exact: true }).first()

  await page.goto(`${base}/#/p/cadora/group?tab=board&buttonPreview=1`)
  const primary = sample('新建任务')
  await expect(primary).toBeVisible()
  await expectToken(primary, 'background-color', 'var(--ui-primary)')
  await expectToken(primary, 'color', 'var(--ui-on-primary)')

  await page.goto(`${base}/#/p/cadora/task/T-91048?buttonPreview=1`)
  const secondary = sample('重新指派')
  await expect(secondary).toBeVisible()
  await expectToken(secondary, 'background-color', 'var(--ui-surface-2)')
  await expectToken(secondary, 'border-top-color', 'var(--ui-border-card)')
  await expect(secondary).toHaveCSS('border-top-width', '1px')
  await expect(secondary).toHaveCSS('border-top-style', 'solid')
  await secondary.hover()
  await expectToken(secondary, 'background-color', 'color-mix(in oklch, var(--ui-surface-2), var(--ui-surface-3))')

  const ghost = sample('查看 Trace 日志')
  await expectToken(ghost, 'background-color', 'var(--ui-transparent)')
  await ghost.hover()
  await expectToken(ghost, 'background-color', 'var(--ui-surface-3)')

  await page.goto(`${base}/#/spaces?buttonPreview=1`)
  const danger = sample('删除空间')
  await expect(danger).toBeVisible()
  await expectToken(danger, 'background-color', 'var(--ui-surface-2)')
  await expectToken(danger, 'border-top-color', 'var(--ui-danger-text)')
  await expectToken(danger, 'color', 'var(--ui-danger-text)')
  await expect(danger).toHaveCSS('border-top-width', '1px')
  await expect(danger).toHaveCSS('border-top-style', 'solid')

  console.log('t593-button-variants: ok')
} finally {
  await browser.close()
}
