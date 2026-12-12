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
const animations = locator => locator.evaluate(el => el.getAnimations({ subtree: true }).map(a => a.animationName))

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
    await page.goto(origin + '/#/')
    const rail = page.locator('.rail-sidebar')
    await rail.locator('.mood-working .avatar-ring').first().waitFor()
    await expect(rail.locator('.rail-nav-row .avatar-crown').first()).toBeVisible()
    expect(await animations(rail.locator('.rail-inbox .bot-avatar'))).toContain('avatar-breathe')
    expect(await animations(rail.locator('.mood-working').first())).toContain('avatar-spin')
    // U-13, U-60: fixed geometry and immediate motion preference changes.
    const positions = () => rail.locator('.bot-avatar, .rail-row-text').evaluateAll(nodes =>
      nodes.map(el => el.getBoundingClientRect().toJSON()))
    const before = await positions()
    await capture('navigation')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await animations(rail)).not.toContain('avatar-spin')
    expect(await rail.locator('.bot-avatar').evaluateAll(nodes => nodes.every(el => !el.getAnimations({ subtree: true }).length))).toBe(true)
    expect(await positions()).toEqual(before)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto(origin + '/#/inbox')
    const card = page.locator('article .bot-avatar').first()
    await card.waitFor()
    expect(await animations(card)).toContain('avatar-breathe')
    await capture('inbox')
    await page.goto(origin + '/#/p/cadora/group')
    await page.locator('header h1', { hasText: 'Cadora' }).waitFor()
    await page.locator('[role=log] .bot-avatar').first().waitFor()
    if (width === 768) await expect(page.locator('header .bot-avatar').first()).toBeVisible()
    await capture('group')
    await page.goto(origin + '/#/p/cc/pm')
    const headerCrown = page.locator('h1 .avatar-crown')
    await headerCrown.waitFor()
    expect((await headerCrown.boundingBox()).y).toBeGreaterThanOrEqual((await page.locator('h1').boundingBox()).y)
    expect((await page.locator('h1 .bot-avatar').boundingBox()).width).toBe(24)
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
      expect(await animations(page.locator('.mood-offline'))).toEqual([])
      const pm = page.locator('.mood-thinking')
      expect(await animations(pm)).toContain('avatar-look')
      const crown = await pm.locator('.avatar-crown').boundingBox()
      const face = await pm.locator('.avatar-face').boundingBox()
      expect(crown.y + crown.height).toBeLessThan(face.y)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      expect(await animations(pm)).toEqual([])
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
