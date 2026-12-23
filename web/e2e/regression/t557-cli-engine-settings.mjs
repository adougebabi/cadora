// cadora: T-557 C5
import { chromium, expect as playwrightExpect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const timeout = 15_000
const expect = playwrightExpect.configure({ timeout: 5_000 })
const browser = await chromium.launch({ timeout })
try {
  const page = await browser.newPage({ viewport: { width: 768, height: 900 } })
  page.setDefaultTimeout(timeout)

  async function step(target, action) {
    const started = performance.now()
    try {
      return await action(target)
    } catch (cause) {
      const elapsed = Math.round(performance.now() - started)
      const snapshot = await page.locator('body').ariaSnapshot({ timeout: 1_000 })
        .catch(error => `无法读取页面元素（${error.message.split('\n')[0]}）`)
      const elements = snapshot.slice(0, 6_000) || '暂无可访问元素'
      throw new Error(`等待或操作 ${target} 失败（${elapsed} ms，${page.url()}）。页面实际元素：\n${elements}`, { cause })
    }
  }

  async function isNativeSelect(field) {
    return step(field, el => el.evaluate(node => node instanceof HTMLSelectElement, undefined, { timeout }))
  }

  const url = `${base}/#/settings?section=engines`
  await step(url, target => page.goto(target, { timeout }))
  const custom = page.locator('section').filter({ has: page.getByRole('heading', { name: '自定义引擎', exact: true }) })

  // Each existing CLI output format must still round-trip through the command, binary and quota fields.
  const cli = [
    { name: 'Claude Code', format: 'claude', binary: 'claude', option: 'Claude (stream-json)', readiness: '已就绪' },
    { name: 'Codex', format: 'codex', binary: 'codex', option: 'Codex (json)', readiness: '已就绪' },
    { name: 'Antigravity', format: 'antigravity', binary: 'agy', option: 'Antigravity (stream-json)', readiness: '未就绪 · 在线空间未检测到' },
  ]
  for (const { format, binary, option } of cli) {
    const key = `cli-${format}`
    const command = `${binary} --output-format json {prompt}`
    const quota = 'quota|rate limit'
    await step(custom.getByRole('button', { name: '添加自定义引擎', exact: true }), button => button.click())
    const form = page.getByRole('dialog', { name: '添加自定义引擎' })
    const fields = [
      ['#eng-key', key],
      ['#eng-cmd', command],
      ['#eng-bin', binary],
      ['#eng-quota', quota],
    ]
    for (const [selector, value] of fields) {
      await step(form.locator(selector), field => field.fill(value))
    }
    const formatField = form.locator('#eng-format')
    if (await isNativeSelect(formatField)) {
      await step(formatField, field => field.selectOption({ label: option }))
    } else {
      await step(form.locator('button#eng-format[role="combobox"]'), button => button.click())
      // The shared Select renders its listbox in a portal outside the form.
      const choice = page.getByRole('listbox').getByRole('option', { name: option, exact: true })
      await step(choice, item => item.click())
    }
    await step(form.getByRole('button', { name: '保存' }), button => button.click())
    await step(form, dialog => expect(dialog).toBeHidden())

    const heading = page.getByRole('heading', { name: key, exact: true, includeHidden: true })
    const card = custom.locator('li').filter({ has: heading })
    await step(card, row => expect(row).toBeAttached())
    const collapsed = custom.locator('details:not([open])').filter({ has: heading })
    if (await collapsed.count()) {
      await step(collapsed.locator('summary'), summary => summary.click())
    }
    await step(card.getByRole('button', { name: '编辑' }), button => button.click())
    const edit = page.getByRole('dialog', { name: '编辑自定义引擎' })
    for (const [selector, value] of fields) {
      await step(edit.locator(selector), field => expect(field).toHaveValue(value))
    }
    const savedFormat = edit.locator('#eng-format')
    if (await isNativeSelect(savedFormat)) {
      await step(savedFormat, field => expect(field).toHaveValue(format))
    } else {
      await step(savedFormat.locator('[data-slot="select-value"]'), value => expect(value).toHaveText(option))
    }
    await page.keyboard.press('Escape')
    await step(edit, dialog => expect(dialog).toBeHidden())
  }

  // Saving custom CLI definitions must leave the built-ins on their own subscription and space status.
  const builtin = page.locator('section').filter({ has: page.getByRole('heading', { name: '内置引擎', exact: true }) })
  for (const { name, readiness } of cli) {
    const row = builtin.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
    for (const text of ['订阅 CLI', readiness, /\d+ 个 Bot 使用/]) {
      await step(row, item => expect(item).toContainText(text))
    }
  }
} finally {
  await browser.close()
}
