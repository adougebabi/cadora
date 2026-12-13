// From web/: VITE_DATA=mock pnpm build && node e2e/t67-avatars.mjs <output-dir>
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'
const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    await page.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url())
      return route.fulfill({ path: join('dist', pathname === '/' ? 'index.html' : pathname) })
    })
    await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
    const capture = async name => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (out) await page.screenshot({ path: join(out, name + '-' + width + '.png') })
    }
    await page.goto(origin + '/#/spaces')
    await page.locator('article .bot-avatar').first().waitFor()
    await page.getByRole('button', { name: '项目导航' }).click()
    const rail = page.locator('.rail-sidebar')
    const project = rail.locator('.rail-project-title').filter({ hasText: 'companion-chat' }).first()
    if (await project.getAttribute('aria-expanded') !== 'true') await project.click()
    await expect(rail.locator('.rail-nav-row .avatar-crown').first()).toBeVisible()
    const working = rail.locator('[data-mood=working] .avatar-face').first()
    const pose = await working.getAttribute('transform')
    await expect.poll(() => working.getAttribute('transform')).not.toEqual(pose)
    // U-13, U-60: fixed geometry and immediate motion preference changes.
    const positions = () => rail.locator('.bot-avatar, .rail-row-text').evaluateAll(nodes =>
      nodes.map(el => el.getBoundingClientRect().toJSON()))
    const before = await positions()
    await capture('navigation')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForTimeout(100)
    const still = await working.getAttribute('transform')
    await page.waitForTimeout(150)
    expect(await working.getAttribute('transform')).toEqual(still)
    expect(await rail.locator('.bot-avatar').evaluateAll(nodes => nodes.every(el => !el.getAnimations({ subtree: true }).length))).toBe(true)
    expect(await positions()).toEqual(before)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.keyboard.press('Escape')
    await page.goto(origin + '/#/inbox')
    const card = page.locator('article .bot-avatar').first()
    await card.waitFor()
    await expect(card.locator('svg')).toBeVisible()
    await capture('inbox')
    await page.goto(origin + '/#/p/cadora/group')
    await page.locator('[role=log] .bot-avatar').first().waitFor()
    await capture('group')
    await page.goto(origin + '/#/p/cc/pm')
    const headerCrown = page.locator('header .avatar-crown').first()
    await headerCrown.waitFor()
    const header = await page.locator('header .bot-avatar').first().boundingBox()
    expect((await headerCrown.boundingBox()).y).toBeGreaterThanOrEqual(header.y)
    expect(header.width).toBe(32)
    await page.locator('[role=log] .avatar-crown').first().waitFor()
    await capture('pm')

    // Render the same component with states absent from the default mock team.
    const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } })
    try {
      const { MemberAvatar } = await vite.ssrLoadModule('/src/components/bot/avatar.tsx')
      const markup = ['working', 'offline'].map(status => renderToStaticMarkup(createElement(MemberAvatar, {
        size: 24, bot: { role: 'pm', status, avatar: { seed: 7, shape: 'squircle' } },
      }))).join('')
      await page.evaluate(html => { document.body.innerHTML = html }, markup)
      const pm = page.locator('[data-mood=working]')
      const asleep = page.locator('[data-mood=offline]')
      expect(await asleep.locator('.avatar-face path').first().getAttribute('d'))
        .not.toEqual(await pm.locator('.avatar-face path').first().getAttribute('d'))
      const crown = await pm.locator('.avatar-crown').boundingBox()
      const face = await pm.locator('.avatar-face').boundingBox()
      expect(crown.y + crown.height).toBeLessThan(face.y)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect(pm.locator('.avatar-face')).toBeVisible()
    } finally {
      await vite.close()
    }
    await page.close()
    console.log(width, 'passed')
  }
} finally {
  await browser.close()
}
