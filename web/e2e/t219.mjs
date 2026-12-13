// Run against the production web build with node e2e/t219.mjs <baseURL> <outDir>.
import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [base, out] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  let config = { protocol: 'anthropic', baseUrl: '', model: '', hasKey: false }
  const writes = []
  await page.route('**/api/v1/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/me') return route.fulfill({ json: { user: 'test', csrf: 'test' } })
    if (path === '/api/v1/engines') {
      const json = ['claude', 'codex', 'antigravity', 'api'].map(key => ({
        key, label: key, builtin: true, spaces: [], api: key === 'api' ? config : undefined,
      }))
      return route.fulfill({ json })
    }
    if (path === '/api/v1/engines/api/api' && request.method() === 'PUT') {
      const input = request.postDataJSON()
      writes.push(input)
      config = { protocol: input.protocol, baseUrl: input.baseUrl.replace(/\/$/, ''), model: input.model, hasKey: true }
      return route.fulfill({ json: config })
    }
    return route.fulfill({ json: [] })
  })
  await page.goto(base + '/#/settings?section=engines')
  await expect(page.getByText('订阅 CLI')).toHaveCount(3)
  await expect(page.getByRole('switch')).toHaveCount(0)
  const form = page.locator('form').filter({ hasText: 'API 引擎' })
  const save = form.locator('button[type=submit]')
  const key = form.locator('#api-key')
  await save.click()
  for (const message of ['请输入 Base URL', '请输入 API Key', '请输入模型名称']) {
    await expect(form.getByText(message)).toBeVisible()
  }
  expect(writes).toHaveLength(0)
  await form.getByText('OpenAI 兼容').click()
  await form.locator('#api-base').fill('https://example.org/v1/')
  await key.fill('test-key')
  await form.locator('#api-model').fill('example')
  await save.click()
  await expect(page.getByText('API 引擎配置已保存')).toBeVisible()
  expect(writes[0].protocol).toBe('openai')
  await expect(key).toHaveValue('••••••••')
  await expect(form.locator('#api-base')).toHaveValue('https://example.org/v1')
  await save.click()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes[1]).not.toHaveProperty('key')
  await form.getByText('替换', { exact: true }).click()
  await expect(key).toHaveValue('')
  await key.fill('replacement')
  await save.click()
  await expect(key).toHaveValue('••••••••')
  expect(writes[2].key).toBe('replacement')
  await page.reload()
  await expect(key).toHaveValue('••••••••')
  for (const width of [375, 390, 768]) {
    await page.setViewportSize({ width, height: 1100 })
    await page.evaluate(() => document.fonts.ready)
    expect(await form.evaluate(node => [document.documentElement, node, ...node.querySelectorAll('fieldset, button')]
      .every(el => el.scrollWidth <= el.clientWidth))).toBe(true)
    await page.screenshot({ path: out + '/engine-' + width + '.png', fullPage: true })
  }
} finally {
  await browser.close()
}
