// VITE_DATA=mock pnpm build && node e2e/t84-nav.mjs ../artifacts/T-84
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const routes = [
  ['/p/cc/task/T-19', '更多操作'], ['/p/cc/task/T-21', '更多操作'],
  ['/p/cc/group', '项目导航'], ['/p/cc/group?tab=board', '筛选任务'],
  ['/p/cc/pm', '返回'], ['/p/cc/knowledge', '返回'], ['/p/cc/settings', '返回'],
  ['/p/cc/setup', '返回'], ['/projects/new', '返回'], ['/proto/p1', '返回'],
  ['/', '项目导航'], ['/inbox'], ['/settings'], ['/spaces'],
]

// C4 / U-49 — inspect the synchronous style before any pointerup or click.
async function checkPress(target) {
  expect(await target.evaluate(el => {
    const color = () => getComputedStyle(el).backgroundColor
    const initial = color()
    const fire = type => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', isPrimary: true }))
    fire('pointerdown')
    const changed = color() !== initial && getComputedStyle(el).transitionDuration === '0s'
    fire('pointercancel')
    return changed && !el.hasAttribute('data-touch-pressed')
  })).toBe(true)
}

for (const width of [375, 768]) {
  const height = width === 375 ? 812 : 960
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [] })
  try {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
    await page.route('http://cadora.test/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
    })
    for (const [path, label] of routes) {
      await page.goto('about:blank')
      await page.goto('http://cadora.test/#' + path)
      if (label) await expect(page.locator('main [aria-label="' + label + '"]').first()).toBeVisible()
      if (path === '/') await expect(page.locator('.rail-nav-row').first()).toBeVisible()
      if (path.endsWith('board')) await expect(page.locator('h4 a').first()).toBeVisible()
      if (path.startsWith('/p/cc/task')) await expect(page.locator('main h1')).toBeVisible()
      const nav = page.getByRole('navigation', { name: '主导航' })
      const section = ({ '/inbox': '收件箱', '/settings': '设置', '/spaces': '空间' })[path] ?? '消息'
      await expect(nav.locator('[aria-current]')).toHaveText([section])
      const bar = await nav.boundingBox()
      expect(bar.y + bar.height).toBeCloseTo(height, 0)
      await page.evaluate(() => document.fonts.ready)
      expect(await page.locator('main').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(width)

      // C3 / U-39, C-01
      const links = nav.locator('a')
      await expect(links).toHaveCount(4)
      let end = -8
      for (const link of await links.all()) {
        const box = await link.boundingBox()
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.x - end).toBeGreaterThanOrEqual(8)
        end = box.x + box.width
      }
      const small = await page.locator('main :is(button,a[href],summary):visible:not([data-remove],[role=switch],[data-slot=radio-group-item])').evaluateAll(els =>
        els.filter(el => el.getBoundingClientRect().height < 44).map(el => el.ariaLabel || el.textContent))
      expect(small, path).toEqual([])
      if (path === '/p/cc/task/T-19') {
        await expect(page.getByText('进行中', { exact: true }).first()).toBeVisible()
        const buttons = await page.locator('main > div > header button').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))
        expect(buttons).toHaveLength(4)
        for (let i = 1; i < buttons.length; i++) expect(buttons[i].x - buttons[i - 1].right).toBeGreaterThanOrEqual(8)
        await checkPress(page.getByRole('button', { name: '更多操作' }))
        await checkPress(links.first())
        if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], 'task-' + width + '.png') })
      }
      if (path === '/p/cc/task/T-21' || path === '/p/cc/group' || path === '/p/cc/pm') {
        const footer = page.locator(path.endsWith('T-21') ? 'main .fixed' : '[data-testid=composer-frame]').first()
        await expect(footer).toBeVisible()
        const box = await footer.boundingBox()
        expect(box.y + box.height).toBeLessThanOrEqual(bar.y)
      }
      if (path === '/') await checkPress(page.locator('.rail-nav-row').first())
      console.log(width, path, 'OK')
    }
  } finally {
    await browser.close()
  }
}
