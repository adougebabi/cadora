// cadora: T-593 C4
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')

async function expectColor(button, property, token) {
  const expected = await button.evaluate((element, token) => {
    const probe = element.appendChild(document.createElement('span'))
    probe.style.color = `var(${token})`
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)
  await expect(button).toHaveCSS(property, expected)
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' })
  await page.goto(`${base}/#/p/cadora/group?tab=board&buttonPreview=1`)
  const preview = page.getByRole('region', { name: 'T-592 按钮原型' })
  const buttons = preview.getByRole('button', { name: '新建任务', exact: true })
  await expect(buttons).toHaveCount(3)
  const [enabled, disabled, loading] = await buttons.all()

  await expectColor(enabled, 'background-color', '--ui-primary')
  await enabled.hover()
  await expectColor(enabled, 'background-color', '--ui-primary-hover')
  await page.mouse.down()
  await expectColor(enabled, 'background-color', '--ui-primary-active')
  // Release away from the button so it doesn't run the sample action.
  await page.mouse.move(0, 0)
  await page.mouse.up()

  await expect(disabled).toBeDisabled()
  await disabled.hover()
  await expectColor(disabled, 'background-color', '--ui-surface-4')
  await expectColor(disabled, 'color', '--ui-ink-3')
  await expect(disabled).toHaveCSS('cursor', 'not-allowed')

  await expect(loading).toBeDisabled()
  await expect(loading).toHaveAttribute('aria-busy', 'true')
  await expect(loading).toHaveCSS('cursor', 'progress')
  assert.equal((await loading.boundingBox()).width, (await enabled.boundingBox()).width)
  assert.equal(await loading.evaluate(button => getComputedStyle(button, '::after').content), '""',
    'loading shows a spinner while the button keeps its accessible label')

  const newTask = page.getByRole('button', { name: '新建任务', exact: true })
  await newTask.and(page.locator('[data-pattern-action]')).click()
  const dialog = page.getByRole('dialog', { name: '新建任务' })
  const submit = dialog.locator('button[type="submit"]')
  await expect(submit).toBeDisabled()
  await submit.click({ force: true })
  await expect(dialog).toBeVisible()
  await expect(submit).not.toHaveAttribute('aria-busy', 'true')

  await dialog.locator('#task-title').fill('验证派工加载状态')
  await expect(submit).toBeEnabled()
  const widths = await submit.evaluate(button => {
    const idle = button.getBoundingClientRect().width
    return new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (button.getAttribute('aria-busy') !== 'true') return
        observer.disconnect()
        resolve({ idle, busy: button.getBoundingClientRect().width })
      })
      observer.observe(button, { attributeFilter: ['aria-busy'] })
      button.click()
      setTimeout(() => {
        observer.disconnect()
        resolve(null)
      }, 3000)
    })
  })
  assert.ok(widths, 'the real submit button entered the busy state')
  assert.equal(widths.busy, widths.idle, 'the real submit button kept its width')
  await expect(dialog).toBeHidden()

  console.log('t593-button-states: ok')
} finally {
  await browser.close()
}
