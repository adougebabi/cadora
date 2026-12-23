// cadora: T-724 C1, T-753 C2
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { planCardReply } from '../../src/mock/scenarios.ts'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] })

async function visibleRect(locator) {
  return locator.evaluate(element => {
    const style = getComputedStyle(element)
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) return null
    const rect = element.getBoundingClientRect()
    const scroller = element.closest('#group-chat-scroll')?.getBoundingClientRect()
    const left = Math.max(0, rect.left, scroller?.left ?? 0)
    const top = Math.max(0, rect.top, scroller?.top ?? 0)
    const right = Math.min(innerWidth, rect.right, scroller?.right ?? innerWidth)
    const bottom = Math.min(innerHeight, rect.bottom, scroller?.bottom ?? innerHeight)
    return right > left && bottom > top ? { left, top, right, bottom } : null
  })
}

function intersectionArea(a, b) {
  if (!a || !b) return 0
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
}

try {
  for (const width of [375, 390, 500, 768, 1280, 1440]) {
    const height = width < 800 ? 812 : 960
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, serviceWorkers: 'block' })
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await page.goto(`${base}/?mock-scenario=plan-card-reply#/p/cadora/group`)
      const card = page.locator('[data-message-id="t753-plan-card"] article')
      const section = card.getByRole('region', { name: '待拍板问题', exact: true })
      await expect(section, 'plan-card-reply 场景缺少带待拍板问题的方案卡').toBeVisible({ timeout: 15_000 })
      await card.evaluate(element => element.scrollIntoView({ block: 'nearest', behavior: 'instant' }))
      const input = section.getByRole('textbox', { name: '回答待拍板问题' })
      await input.fill(planCardReply)
      await expect(input).toHaveValue(planCardReply)
      await input.evaluate(element => element.blur())
      const rewrite = card.locator('[data-plan-actions]').getByRole('button', { name: '按这个重写' })
      await expect(rewrite).toBeEnabled()
      const actionBounds = await rewrite.boundingBox()
      const composer = page.locator('.group-chat-composer')
      const footer = card.locator('[data-plan-actions]')
      const composerRect = await visibleRect(composer)
      const footerRect = await visibleRect(footer)
      const composerArea = intersectionArea(footerRect, composerRect)
      assert.ok(actionBounds && composerRect && footerRect && composerArea === 0,
        `${width}px: 方案卡操作区不得与群聊输入区重叠`)
      assert.ok(actionBounds.x >= 0 && actionBounds.x + actionBounds.width <= width,
        `${width}px: 操作按钮应完整位于视口内`)
      const nav = page.locator('[aria-label="主导航"]')
      let navRect = null
      if (await nav.isVisible()) {
        navRect = await visibleRect(nav)
        assert.equal(intersectionArea(footerRect, navRect), 0,
          `${width}px: 方案卡操作区不得与底部悬浮导航重叠`)
      }
      const jump = page.locator('[data-chat-jump] button')
      const jumpRect = await jump.count() ? await visibleRect(jump) : null
      const jumpArea = intersectionArea(footerRect, jumpRect)
      const navArea = intersectionArea(footerRect, navRect)
      console.log(`${width}px: action=${JSON.stringify(footerRect)} jump=${JSON.stringify(jumpRect)} jumpArea=${jumpArea}px² composer=${JSON.stringify(composerRect)} composerArea=${composerArea}px² nav=${JSON.stringify(navRect)} navArea=${navArea}px²`)
      assert.equal(jumpArea, 0, `${width}px: 方案卡操作区不得被回到底部按钮覆盖`)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
