// cadora: T-593 C2
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173').replace(/\/$/, '')
const preview = 'T-592 按钮原型'

async function expectToken(button, property, value) {
  const expected = await button.evaluate((element, { property, value }) => {
    const probe = element.appendChild(document.createElement('span'))
    probe.style.setProperty(property, value)
    const computed = getComputedStyle(probe).getPropertyValue(property)
    probe.remove()
    return computed
  }, { property, value })
  await expect(button, `${await button.innerText()}: ${property} should resolve to ${value}`).toHaveCSS(property, expected)
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  const sample = name => page.getByRole('region', { name: preview }).getByRole('button', { name, exact: true }).first()
  const open = async path => {
    await page.mouse.move(0, 0)
    await page.goto(`${base}/#${path}`)
    await expect(page.getByRole('region', { name: preview }), `Button examples at ${path}`).toBeVisible({ timeout: 15000 })
  }

  await open('/p/cadora/group?tab=board&buttonPreview=1')
  const primary = sample('新建任务')
  await expect(primary).toBeVisible()
  await expectToken(primary, 'background-color', 'var(--ui-primary)')
  await expectToken(primary, 'color', 'var(--ui-on-primary)')

  await open('/p/cadora/task/T-91048?buttonPreview=1')
  const secondary = sample('重新指派')
  await expect(secondary).toBeVisible()
  await expect(secondary).toHaveAttribute('data-button-size', 'md')
  await expectToken(secondary, 'background-color', 'var(--ui-surface-2)')
  await expectToken(secondary, 'border-top-color', 'var(--ui-border-card)')
  await expect(secondary).toHaveCSS('border-top-width', '1px')
  await expect(secondary).toHaveCSS('border-top-style', 'solid')
  await secondary.hover()
  await expectToken(secondary, 'background-color', 'color-mix(in oklch, var(--ui-surface-2), var(--ui-surface-3))')
  await page.mouse.move(0, 0)

  const ghost = sample('查看 Trace 日志')
  await expectToken(ghost, 'background-color', 'var(--ui-transparent)')
  await ghost.hover()
  await expectToken(ghost, 'background-color', 'var(--ui-surface-3)')

  await open('/spaces?buttonPreview=1')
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
