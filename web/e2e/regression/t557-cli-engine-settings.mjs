// cadora: T-557 C5
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 768, height: 900 } })
  await page.goto(`${base}/#/settings?section=engines`)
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
    await custom.getByRole('button', { name: '添加自定义引擎', exact: true }).click()
    const form = page.getByRole('dialog', { name: '添加自定义引擎' })
    await form.locator('#eng-key').fill(key)
    await form.locator('#eng-cmd').fill(command)
    await form.locator('#eng-bin').fill(binary)
    await form.locator('#eng-quota').fill(quota)
    await form.locator('#eng-format').selectOption({ label: option })
    await form.getByRole('button', { name: '保存' }).click()
    await expect(form).toBeHidden()

    const card = custom.getByRole('listitem').filter({ has: page.getByRole('heading', { name: key, exact: true }) })
    if (format === 'antigravity') {
      await custom.getByText('另有 1 个引擎', { exact: true }).click()
    }
    await card.getByRole('button', { name: '编辑' }).click()
    const edit = page.getByRole('dialog', { name: '编辑自定义引擎' })
    await expect(edit.locator('#eng-key')).toHaveValue(key)
    await expect(edit.locator('#eng-cmd')).toHaveValue(command)
    await expect(edit.locator('#eng-bin')).toHaveValue(binary)
    await expect(edit.locator('#eng-quota')).toHaveValue(quota)
    await expect(edit.locator('#eng-format')).toHaveValue(format)
    await page.keyboard.press('Escape')
    await expect(edit).toBeHidden()
  }

  // Saving custom CLI definitions must leave the built-ins on their own subscription and space status.
  const builtin = page.locator('section').filter({ has: page.getByRole('heading', { name: '内置引擎', exact: true }) })
  for (const { name, readiness } of cli) {
    const row = builtin.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
    await expect(row).toContainText('订阅 CLI')
    await expect(row).toContainText(readiness)
    await expect(row).toContainText(/\d+ 个 Bot 使用/)
  }
} finally {
  await browser.close()
}
