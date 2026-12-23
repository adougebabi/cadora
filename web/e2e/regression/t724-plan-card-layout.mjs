// cadora: T-724 C1, T-753 C2
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import launch from '../../../internal/space/browser.cjs'
import { openPlanCardReply } from '../mock-scenarios.mjs'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] })

async function measuredRect(locator) {
  if (await locator.count() === 0) return null
  return locator.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return {
      box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      visible: element.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    }
  })
}

function intersectionArea(a, b) {
  if (!a?.visible || !b?.visible) return 0
  const width = Math.max(0, Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x))
  const height = Math.max(0, Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y))
  return width * height
}

function failureDetails(a, b, area) {
  const format = rect => rect ? JSON.stringify(rect.box) : '不存在'
  return `操作区=${format(a)}; 遮挡元素=${format(b)}; 相交面积=${area}px²`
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
      const footer = card.locator('[data-plan-actions]')
      await expect(footer, `${width}px: 方案卡操作区未出现`).toBeVisible({ timeout: 15_000 })
      await expect(rewrite).toBeEnabled()

      const composer = page.locator('.group-chat-composer')
      const footerRect = await measuredRect(footer)
      const composerRect = await measuredRect(composer)
      const composerArea = intersectionArea(footerRect, composerRect)
      const nav = page.locator('[aria-label="主导航"]')
      const navRect = await measuredRect(nav)
      const navArea = intersectionArea(footerRect, navRect)
      const jump = page.locator('[data-chat-jump] button')
      const jumpRect = await measuredRect(jump)
      const jumpArea = intersectionArea(footerRect, jumpRect)

      assert.ok(footerRect && composerRect && composerArea === 0,
        `${width}px: 方案卡操作区与群聊输入区相交; ${failureDetails(footerRect, composerRect, composerArea)}`)
      assert.equal(navArea, 0,
        `${width}px: 方案卡操作区与底部悬浮导航相交; ${failureDetails(footerRect, navRect, navArea)}`)
      assert.equal(jumpArea, 0,
        `${width}px: 方案卡操作区与回到底部按钮相交; ${failureDetails(footerRect, jumpRect, jumpArea)}`)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
