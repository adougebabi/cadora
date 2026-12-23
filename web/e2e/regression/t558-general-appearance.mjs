// cadora: T-558 C4
// Guard: Global settings "通用与外观" tab preserves theme (system/light/dark + immediate apply + reload persistence),
// avatar motion reduction toggle (stops portrait animations, persists across reload, affects group chat, expandable scope),
// and language selector (简体中文).
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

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
  page.setDefaultTimeout(timeout)

  await page.goto(`${base}/#/settings`)

  // C1: Three theme chip options, immediate effect, and persistence across reload.
  const themeGroup = page.getByRole('group', { name: '界面主题' })
  const themeButton = name => themeGroup.getByRole('button', { name, exact: true })
  const root = page.locator('html')
  const darkClass = /(?:^|\s)dark(?:\s|$)/

  async function waitForTheme(name, dark) {
    const button = themeButton(name)
    const started = performance.now()
    try {
      await Promise.all([
        expect(button).toHaveAttribute('aria-pressed', 'true', { timeout }),
        dark ? expect(root).toHaveClass(darkClass, { timeout }) : expect(root).not.toHaveClass(darkClass, { timeout }),
      ])
    } catch (cause) {
      const elapsed = Math.round(performance.now() - started)
      const snapshot = await page.locator('body').ariaSnapshot({ timeout: 1_000 })
        .catch(error => `无法读取页面元素（${error.message.split('\n')[0]}）`)
      const actualClass = await root.getAttribute('class', { timeout: 1_000 }).catch(() => '无法读取')
      const elements = snapshot.slice(0, 6_000) || '暂无可访问元素'
      throw new Error(
        `等待 ${elapsed} ms 后，${button} 的 aria-pressed=true 或 html 的暗色状态（预期 ${dark}）未就绪。\n`
        + `页面 ${page.url()} 实际 html.class=${JSON.stringify(actualClass)}，实际元素：\n${elements}`,
        { cause },
      )
    }
  }

  await waitForTheme('跟随系统', false)
  const themeChips = themeGroup.getByRole('button')
  assert.deepEqual(
    (await themeChips.allInnerTexts()).map(t => t.trim()),
    ['跟随系统', '浅色', '深色'],
    'theme options are 跟随系统 / 浅色 / 深色',
  )
  await themeButton('深色').click()
  await waitForTheme('深色', true)

  await page.reload()
  await waitForTheme('深色', true)

  await themeButton('浅色').click()
  await waitForTheme('浅色', false)

  await page.reload()
  await waitForTheme('浅色', false)

  await themeButton('跟随系统').click()
  await waitForTheme('跟随系统', false)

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
  const langSelect = page.locator('#settings-language')
  const nativeSelect = await langSelect.evaluate(el => el instanceof HTMLSelectElement)
  if (nativeSelect) {
    await expect(langSelect).toHaveValue('zh-CN')
    const selectedLabel = await langSelect.evaluate(el => el.selectedOptions[0]?.textContent?.trim())
    assert.equal(selectedLabel, '简体中文')
  } else {
    await expect(langSelect).toHaveRole('combobox')
    await expect(langSelect.locator('[data-slot="select-value"]')).toHaveText('简体中文')
    const formValue = langSelect.locator('..').locator('input[aria-hidden="true"]')
    await expect(formValue).toHaveValue('zh-CN')
  }

  await context.close()
  console.log('t558-general-appearance: ok')
} finally {
  await browser.close()
}
