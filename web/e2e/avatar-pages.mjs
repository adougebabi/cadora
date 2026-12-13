// Run with VITE_DATA=mock Vite dev server: node e2e/avatar-pages.mjs <base-url> <out-dir>
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const [base, out] = process.argv.slice(2)
await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  for (const width of [375, 768, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 375 })
    for (const [name, route, selector] of [
      ['chat', 'p/cc/group', '[role=log]'],
      ['board', 'p/cc/group?tab=board', '[data-task-id]'],
      ['detail', 'p/cc/task/T-16', 'main'],
      ['pm', 'p/cc/pm', '[role=log]'],
      ['inbox', 'inbox', 'main'],
      ['spaces', 'spaces', 'article [aria-label=空间成员]'],
    ]) {
      await page.goto(base + '/#/' + route)
      await page.locator(selector + ' .bot-avatar:visible').first().waitFor()
      if (name === 'inbox') await page.locator('main li .bot-avatar[data-mood=waiting]').first().waitFor()
      if (name === 'board') await page.locator('[data-task-id="T-16"] .bot-avatar[data-mood=waiting]').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      if (name === 'board') {
        const toggle = page.locator('[data-subtask-toggle][aria-expanded=false]:visible').first()
        if (await toggle.count()) await toggle.click()
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const clipped = await page.locator('li[data-task-id],li[data-subtask-id]').evaluateAll(rows =>
        rows.filter(row => row.scrollWidth > row.clientWidth + 1).map(row => row.textContent))
      assert.deepEqual(clipped, [])
      if (name === 'chat') {
        const head = page.locator('[data-message-id=g2] [data-author-avatar] .bot-avatar').first()
        await head.waitFor({ state: 'attached' })
        assert.equal(await page.locator('[data-message-id=g3] [data-author-avatar] .bot-avatar').count(), 0)
        const element = await head.elementHandle()
        await page.locator('[data-testid=composer-frame] textarea').first().focus()
        assert.ok(await element.evaluate(node => node.isConnected))
      }
      await page.screenshot({ path: `${out}/${name}-${width}.png` })
      if (name === 'chat') {
        await page.locator('[data-message-id=g2] [data-author-avatar]').first().click()
        await page.getByText('头像与状态', { exact: true }).click()
        const key = page.locator('details[open]').filter({ hasText: '头像与状态' })
        assert.equal(await key.locator('tbody .bot-avatar').count(), 20)
        await key.getByText('看这里').click()
        await page.waitForTimeout(450)
        await key.screenshot({ path: `${out}/gaze-${width}.png` })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await key.screenshot({ path: `${out}/still-${width}.png` })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.keyboard.press('Escape')
      }
    }
    await page.close()
  }

  // Extend the existing mock space in this browser context only.
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } })
  await page.route(/\/src\/mock\/data\.ts(\?.*)?$/, async route => {
    const response = await route.fetch()
    const body = await response.text() + `
      for (let i = 0; i < 40; i++) bots.push({
        ...bots[3], id: 'load-' + i, name: '开发 ' + (i + 1), spaceId: 'vps-a',
        avatar: { seed: 101 + i, shape: 'round' }
      })
    `
    await route.fulfill({ response, body })
  })
  await page.goto(base + '/#/spaces')
  await page.getByText('开发 40', { exact: true }).waitFor()
  const group = page.locator('article li .bot-avatar[data-mood=working]')
  assert.ok(await group.evaluateAll(nodes => nodes.filter(n => {
    const box = n.getBoundingClientRect()
    return box.top >= 0 && box.bottom <= innerHeight
  }).length) >= 40)
  await page.mouse.move(650, 500)
  const frames = page.evaluate(async () => {
    const times = []
    for (let i = 0; i < 90; i++) times.push(await new Promise(requestAnimationFrame))
    return times.slice(1).map((time, i) => time - times[i]).sort((a, b) => a - b)
  })
  await page.mouse.wheel(0, 160)
  await page.mouse.wheel(0, -160)
  console.log('95th percentile frame time (ms)', (await frames)[84])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const snapshot = () => group.evaluateAll(nodes => nodes.map(node => node.innerHTML))
  await page.waitForTimeout(100)
  const still = await snapshot()
  await page.waitForTimeout(500)
  assert.deepEqual(await snapshot(), still)
} finally {
  await browser.close()
}
