// cadora: T-724 C1, T-753 C2
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import launch from '../../../internal/space/browser.cjs'
import { openPlanCardReply } from '../mock-scenarios.mjs'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] })

async function measuredRect(locator, { ignoreVisibility = false } = {}) {
  if (await locator.count() === 0) return null
  return locator.evaluate((element, ignoreVisibility) => {
    const style = getComputedStyle(element)
    if (!ignoreVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null
    const rect = element.getBoundingClientRect()
    const scroller = element.closest('#group-chat-scroll')?.getBoundingClientRect()
    const left = Math.max(0, rect.left, scroller?.left ?? 0)
    const top = Math.max(0, rect.top, scroller?.top ?? 0)
    const right = Math.min(innerWidth, rect.right, scroller?.right ?? innerWidth)
    const bottom = Math.min(innerHeight, rect.bottom, scroller?.bottom ?? innerHeight)
    return right > left && bottom > top ? { left, top, right, bottom } : null
  }, ignoreVisibility)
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
      const { card, input, answer } = await openPlanCardReply(page, base)
      await expect(input).toHaveValue(answer)
      const rewrite = card.locator('[data-plan-actions]').getByRole('button', { name: '按这个重写' })
      await expect(rewrite).toBeEnabled()

      const footer = card.locator('[data-plan-actions]')
      const composer = page.locator('.group-chat-composer')
      const footerRect = await measuredRect(footer)
      const composerRect = await measuredRect(composer)
      const composerArea = intersectionArea(footerRect, composerRect)

      const nav = page.locator('[aria-label="主导航"]')
      const navRect = await measuredRect(nav)
      const navArea = intersectionArea(footerRect, navRect)

      const jump = page.locator('[data-chat-jump] button')
      const jumpLayoutRect = await measuredRect(jump, { ignoreVisibility: true })
      const jumpVisibleRect = await measuredRect(jump)
      const jumpLayoutArea = intersectionArea(footerRect, jumpLayoutRect)
      const jumpVisibleArea = intersectionArea(footerRect, jumpVisibleRect)
      console.log(`${width}px: action=${JSON.stringify(footerRect)} composer=${JSON.stringify(composerRect)} composerArea=${composerArea}px² nav=${JSON.stringify(navRect)} navArea=${navArea}px² jumpLayout=${JSON.stringify(jumpLayoutRect)} jumpVisible=${JSON.stringify(jumpVisibleRect)} jumpLayoutArea=${jumpLayoutArea}px² jumpVisibleArea=${jumpVisibleArea}px²`)

      assert.ok(footerRect && composerRect && composerArea === 0,
        `${width}px: 方案卡操作区与群聊输入区相交面积 ${composerArea}px²; action=${JSON.stringify(footerRect)} composer=${JSON.stringify(composerRect)}`)
      assert.equal(navArea, 0,
        `${width}px: 方案卡操作区与底部悬浮导航相交面积 ${navArea}px²; action=${JSON.stringify(footerRect)} nav=${JSON.stringify(navRect)}`)
      assert.equal(jumpVisibleArea, 0,
        `${width}px: 方案卡操作区与可见回到底部按钮相交面积 ${jumpVisibleArea}px²; action=${JSON.stringify(footerRect)} jump=${JSON.stringify(jumpVisibleRect)}`)
      if (jumpLayoutArea > 0) {
        const state = await jump.evaluate(element => {
          const style = getComputedStyle(element)
          const rect = element.getBoundingClientRect()
          const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          return {
            visible: element.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
            pointerEvents: style.pointerEvents,
            hit: !!target && (target === element || element.contains(target)),
          }
        })
        assert.equal(state.visible, false,
          `${width}px: 回到底部按钮与操作区布局相交时必须隐藏; layoutArea=${jumpLayoutArea}px² state=${JSON.stringify(state)}`)
        assert.ok(state.pointerEvents === 'none' || !state.hit,
          `${width}px: 隐藏的回到底部按钮不得有命中区域; layoutArea=${jumpLayoutArea}px² state=${JSON.stringify(state)}`)
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
