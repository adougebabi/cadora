// cadora: T-558 C4
// Guard: Global settings "通用与外观" tab preserves theme (system/light/dark + immediate apply + reload persistence),
// avatar motion reduction toggle (stops portrait animations, persists across reload, affects group chat, expandable scope),
// and language selector (简体中文).
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')

const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  const page = await context.newPage()

  await page.goto(`${base}/#/settings`)
  await page.getByRole('heading', { name: '外观主题' }).waitFor({ state: 'visible', timeout: 15000 })

  // C1: Three theme radio options, immediate effect, and persistence across reload.
  const themeGroup = page.getByRole('radiogroup', { name: '界面主题' })
  const radios = themeGroup.getByRole('radio')
  assert.deepEqual(
    (await radios.allInnerTexts()).map(t => t.trim()),
    ['跟随系统', '浅色', '深色'],
    'theme options are 跟随系统 / 浅色 / 深色',
  )
  assert.equal(await themeGroup.getByRole('radio', { name: '跟随系统' }).getAttribute('aria-checked'), 'true')

  await themeGroup.getByRole('radio', { name: '深色' }).click()
  assert.equal(await themeGroup.getByRole('radio', { name: '深色' }).getAttribute('aria-checked'), 'true')
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), true, 'dark class applied immediately')

  await page.reload()
  await page.getByRole('heading', { name: '外观主题' }).waitFor({ state: 'visible', timeout: 15000 })
  assert.equal(
    await page.getByRole('radiogroup', { name: '界面主题' }).getByRole('radio', { name: '深色' }).getAttribute('aria-checked'),
    'true',
    'dark theme persists after reload',
  )
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), true, 'dark class persists after reload')

  await page.getByRole('radiogroup', { name: '界面主题' }).getByRole('radio', { name: '浅色' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), false, 'light theme removes dark class immediately')

  await page.reload()
  await page.getByRole('heading', { name: '外观主题' }).waitFor({ state: 'visible', timeout: 15000 })
  assert.equal(
    await page.getByRole('radiogroup', { name: '界面主题' }).getByRole('radio', { name: '浅色' }).getAttribute('aria-checked'),
    'true',
    'light theme persists after reload',
  )

  await page.getByRole('radiogroup', { name: '界面主题' }).getByRole('radio', { name: '跟随系统' }).click()
  assert.equal(
    await page.getByRole('radiogroup', { name: '界面主题' }).getByRole('radio', { name: '跟随系统' }).getAttribute('aria-checked'),
    'true',
  )

  // C2: Avatar motion switch, hint copy, expandable scope, and actual animation state.
  const motionSwitch = page.getByRole('switch', { name: '减少动态效果' })
  await motionSwitch.waitFor({ state: 'visible' })
  assert.equal(await motionSwitch.getAttribute('aria-checked'), 'false')
  assert.ok(await page.getByText('开启后，所有头像保留表情，停止动作').isVisible(), 'motion hint text is visible')

  const detailsSummary = page.locator('summary', { hasText: '预览 8 种头像状态' })
  await detailsSummary.click()
  await page.getByText('适用于群聊、成员列表和其他使用 Bot 头像的位置').waitFor({ state: 'visible' })

  // Select "working" state in the 8-state preview so it has active motion when reduceAvatarMotion is false.
  await page.getByRole('group', { name: '选择头像状态' }).getByRole('button', { name: /工作中/ }).click()
  const activeMotionCount = await page.locator('svg.portrait.portrait-motion').count()
  assert.ok(activeMotionCount > 0, 'portraits animate when reduceAvatarMotion is off')

  // Turn on "减少动态效果" -> avatars become still immediately.
  await motionSwitch.click()
  assert.equal(await motionSwitch.getAttribute('aria-checked'), 'true')
  assert.equal(await page.locator('svg.portrait.portrait-motion').count(), 0, 'portraits stop animating immediately when reduceAvatarMotion is on')
  assert.ok(await page.getByText('仅显示当前状态的表情').isVisible(), 'reduced motion copy shown in preview')

  // Reload and verify reduced motion persists, including on group chat avatars.
  await page.reload()
  await page.getByRole('heading', { name: '头像动效效果' }).waitFor({ state: 'visible', timeout: 15000 })
  assert.equal(await page.getByRole('switch', { name: '减少动态效果' }).getAttribute('aria-checked'), 'true', 'reduceAvatarMotion persists after reload')

  await page.goto(`${base}/#/p/cadora/group`)
  await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  assert.equal(await page.locator('svg.portrait.portrait-motion').count(), 0, 'group chat portraits stay still when reduceAvatarMotion is on')

  // Restore reduceAvatarMotion to off.
  await page.goto(`${base}/#/settings`)
  await page.getByRole('switch', { name: '减少动态效果' }).waitFor({ state: 'visible', timeout: 15000 })
  await page.getByRole('switch', { name: '减少动态效果' }).click()
  assert.equal(await page.getByRole('switch', { name: '减少动态效果' }).getAttribute('aria-checked'), 'false')

  // C3: Language select defaults to 简体中文.
  const langSelect = page.getByLabel('界面语言')
  assert.equal(await langSelect.inputValue(), 'zh-CN')
  const selectedLabel = await langSelect.evaluate(el => el.options[el.selectedIndex]?.textContent?.trim())
  assert.equal(selectedLabel, '简体中文')

  await context.close()
  console.log('t558-general-appearance: ok')
} finally {
  await browser.close()
}
