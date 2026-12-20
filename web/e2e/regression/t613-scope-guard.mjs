// cadora: T-613 C6
// Guard mobile headers, page content, and the expected desktop header geometry.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const others = [
  { name: '群聊', path: '/#/p/cadora/group', title: { phone: 'cadora · 项目组', pc: 'cadora / 项目组' }, content: '[data-message-id]', unified: true },
  { name: 'PM 私聊', path: '/#/p/cadora/pm', title: { phone: 'cadora · PM 直连', pc: 'cadora / PM 直连' }, content: '[data-message-id]', unified: true },
  { name: '看板', path: '/#/p/mist-tide/group?tab=board', title: { phone: /^雾汐标本馆 · 看板/, pc: '雾汐标本馆 / 任务看板' }, text: 'T-91028', unified: true },
  { name: '任务详情', path: '/#/p/mist-tide/task/T-91021', title: { phone: '雾汐标本馆 · 任务详情', pc: '雾汐标本馆 / 任务详情' }, text: '检查项' },
  { name: '空间', path: '/#/spaces', title: { phone: 'cadora · 空间', pc: 'cadora / 空间' }, unified: true },
  { name: '项目设置', path: '/#/p/cadora/settings', title: { phone: '项目设置', pc: 'cadora / 项目设置' }, unified: true },
]
const expected = {
  390: { height: 48, gutter: '0px', divider: '0px' },
  768: { height: 46, gutter: '0px', divider: '0px' },
  1280: { height: 48, gutter: '16px', divider: '0px' },
}
// T-619 unifies the project views. T-623 applies the same header to spaces and project settings.
const unified = { height: 56, gutter: '24px', divider: '1px' }

const browser = await chromium.launch()
try {
  for (const width of [390, 768, 1280]) {
    const phone = width <= 768
    for (const target of others) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone, reducedMotion: 'reduce' })
      await page.goto(`${base}${target.path}`)
      const main = page.getByRole('main')
      const title = phone ? target.title.phone : target.title.pc
      const heading = page.getByRole('heading', { level: 1, name: title, exact: typeof title === 'string' })
      const header = main.locator('header').filter({ has: heading }).first()
      await expect(header, `${width}px ${target.name}`).toBeVisible()
      if (target.content) await expect(main.locator(target.content).first()).toBeVisible()
      if (target.text) await expect(main.getByText(target.text).first()).toBeVisible()
      const box = await header.evaluate(el => {
        const style = getComputedStyle(el)
        return {
          height: el.getBoundingClientRect().height,
          gutter: style.paddingLeft,
          divider: style.borderBottomWidth,
          clipped: el.scrollWidth > el.clientWidth + 1,
        }
      })
      const layout = !phone && target.unified ? unified : expected[width]
      assert.equal(box.height, layout.height, `${width}px ${target.name}: header height`)
      assert.equal(box.gutter, layout.gutter, `${width}px ${target.name}: header gutter`)
      assert.equal(box.divider, layout.divider, `${width}px ${target.name}: header divider`)
      assert.ok(!box.clipped, `${width}px ${target.name}: header actions are not clipped`)
      if (phone) {
        await expect(header.getByRole('button', { name: /^返回/ })).toBeVisible()
        await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0)
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px ${target.name}: no horizontal overflow`)
      await page.close()
    }
  }
  console.log('ok t613-scope-guard')
} finally {
  await browser.close()
}
