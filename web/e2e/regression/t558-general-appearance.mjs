// cadora: T-558 C4
// Guard: Global settings "通用与外观" tab preserves theme (system/light/dark + immediate apply + reload persistence),
// avatar motion reduction toggle (stops portrait animations, persists across reload, affects group chat, expandable scope),
// and language selector (简体中文).
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')

const timeout = 15_000
const browser = await chromium.launch({ timeout })
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  const page = await context.newPage()
  const step = waitDiagnostics(page, timeout)

  await step(`${base}/#/settings`, target => page.goto(target))

  // C1: Three theme chip options, immediate effect, and persistence across reload.
  const themeGroup = page.getByRole('group', { name: '界面主题' })
  const themeButton = name => themeGroup.getByRole('button', { name, exact: true })
  const root = page.locator('html')
  const darkClass = /(?:^|\s)dark(?:\s|$)/

  async function waitForTheme(name, dark) {
    const button = themeButton(name)
    await Promise.all([
      step(button, target => expect(target).toHaveAttribute('aria-pressed', 'true', { timeout })),
      step(root, target => dark
        ? expect(target).toHaveClass(darkClass, { timeout })
        : expect(target).not.toHaveClass(darkClass, { timeout })),
    ])
  }

  await waitForTheme('跟随系统', false)
  const themeChips = themeGroup.getByRole('button')
  assert.deepEqual(
    (await themeChips.allInnerTexts()).map(t => t.trim()),
    ['跟随系统', '浅色', '深色'],
    'theme options are 跟随系统 / 浅色 / 深色',
  )
  await step(themeButton('深色'), target => target.click())
  await waitForTheme('深色', true)

  await step('刷新 ' + page.url(), () => page.reload())
  await waitForTheme('深色', true)

  await step(themeButton('浅色'), target => target.click())
  await waitForTheme('浅色', false)

  await step('刷新 ' + page.url(), () => page.reload())
  await waitForTheme('浅色', false)

  await step(themeButton('跟随系统'), target => target.click())
  await waitForTheme('跟随系统', false)

  // C2: Avatar motion switch, hint copy, expandable scope, and actual animation state.
  const motionSwitch = page.getByRole('switch', { name: '减少动态效果' })
  await step(motionSwitch, target => target.waitFor({ state: 'visible' }))
  assert.equal(await step(motionSwitch, target => target.getAttribute('aria-checked')), 'false')
  await step(page.getByText('开启后，所有头像保留表情，停止动作'), async target =>
    assert.ok(await target.isVisible(), 'motion hint text is visible'))

  const detailsSummary = page.locator('summary', { hasText: '预览 8 种头像状态' })
  await step(detailsSummary, target => target.click())
  await step(page.getByText('适用于群聊、成员列表和其他使用 Bot 头像的位置'), target => target.waitFor({ state: 'visible' }))

  // Select "working" state in the 8-state preview so it has active motion when reduceAvatarMotion is false.
  await step(page.getByRole('group', { name: '选择头像状态' }).getByRole('button', { name: /工作中/ }), target => target.click())
  const animatedPortraits = page.locator('svg.portrait.portrait-motion')
  await step(animatedPortraits, async target =>
    assert.ok(await target.count() > 0, 'portraits animate when reduceAvatarMotion is off'))

  // Turn on "减少动态效果" -> avatars become still immediately.
  await step(motionSwitch, target => target.click())
  assert.equal(await step(motionSwitch, target => target.getAttribute('aria-checked')), 'true')
  await step(animatedPortraits, async target =>
    assert.equal(await target.count(), 0, 'portraits stop animating immediately when reduceAvatarMotion is on'))
  await step(page.getByText('仅显示当前状态的表情'), async target =>
    assert.ok(await target.isVisible(), 'reduced motion copy shown in preview'))

  // Reload and verify reduced motion persists, including on group chat avatars.
  await step('刷新 ' + page.url(), () => page.reload())
  await step(page.getByRole('heading', { name: '头像动效效果' }), target => target.waitFor({ state: 'visible', timeout: 15000 }))
  assert.equal(await step(page.getByRole('switch', { name: '减少动态效果' }), target => target.getAttribute('aria-checked')), 'true', 'reduceAvatarMotion persists after reload')

  await step(`${base}/#/p/cadora/group`, target => page.goto(target))
  await step(page.locator('[data-message-id]').first(), target => target.waitFor({ state: 'visible', timeout: 15000 }))
  await step(animatedPortraits, async target =>
    assert.equal(await target.count(), 0, 'group chat portraits stay still when reduceAvatarMotion is on'))

  // Restore reduceAvatarMotion to off.
  await step(`${base}/#/settings`, target => page.goto(target))
  await step(page.getByRole('switch', { name: '减少动态效果' }), target => target.waitFor({ state: 'visible', timeout: 15000 }))
  await step(page.getByRole('switch', { name: '减少动态效果' }), target => target.click())
  assert.equal(await step(page.getByRole('switch', { name: '减少动态效果' }), target => target.getAttribute('aria-checked')), 'false')

  // C3: Language select defaults to 简体中文.
  const langSelect = page.locator('#settings-language')
  const nativeSelect = await step(langSelect, target => target.evaluate(el => el instanceof HTMLSelectElement))
  if (nativeSelect) {
    await step(langSelect, target => expect(target).toHaveValue('zh-CN'))
    const selectedLabel = await step(langSelect, target => target.evaluate(el => el.selectedOptions[0]?.textContent?.trim()))
    assert.equal(selectedLabel, '简体中文')
  } else {
    await step(langSelect, target => expect(target).toHaveRole('combobox'))
    await step(langSelect.locator('[data-slot="select-value"]'), target => expect(target).toHaveText('简体中文'))
    const formValue = langSelect.locator('..').locator('input[aria-hidden="true"]')
    await step(formValue, target => expect(target).toHaveValue('zh-CN'))
  }

  await context.close()
  console.log('t558-general-appearance: ok')
} finally {
  await browser.close()
}
