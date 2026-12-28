// cadora: T-724 C1, T-753 C2
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { expect } from '@playwright/test'
import { mockScenarioUrl, openPlanCardReply } from '../mock-scenarios.mjs'
import { previewBase } from '../preview-base.mjs'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const require = createRequire(import.meta.url)
const launch = require(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs')

const { base, close } = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const browser = await launch().catch(error => {
  close()
  throw error
})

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

async function assertActionLayout(page, step, width, scenario, action, footer) {
  await step(action, target => expect(target).toBeEnabled())
  await step(footer, target => target.evaluate(element => element.scrollIntoView({ block: 'nearest', behavior: 'instant' })))
  const actionBounds = await step(action, target => target.boundingBox())
  const composerRect = await step(page.locator('.group-chat-composer'), visibleRect)
  const footerRect = await step(footer, visibleRect)
  const composerArea = intersectionArea(footerRect, composerRect)
  const context = `${width}px ${scenario}`
  assert.ok(actionBounds && composerRect && footerRect && composerArea === 0,
    `${context}: 方案卡操作区不得与群聊输入区重叠`)
  assert.ok(actionBounds.x >= 0 && actionBounds.x + actionBounds.width <= width,
    `${context}: 操作按钮应完整位于视口内`)
  const nav = page.locator('[aria-label="主导航"]')
  let navRect = null
  if (await nav.isVisible()) {
    navRect = await step(nav, visibleRect)
    assert.equal(intersectionArea(footerRect, navRect), 0,
      `${context}: 方案卡操作区不得与底部悬浮导航重叠`)
  }
  const jump = page.getByRole('button', { name: '回到底部', exact: true })
  const jumpRect = await jump.count() ? await step(jump, visibleRect) : null
  const jumpArea = intersectionArea(footerRect, jumpRect)
  const navArea = intersectionArea(footerRect, navRect)
  console.log(`${context}: action=${JSON.stringify(footerRect)} jump=${JSON.stringify(jumpRect)} jumpArea=${jumpArea}px² composer=${JSON.stringify(composerRect)} composerArea=${composerArea}px² nav=${JSON.stringify(navRect)} navArea=${navArea}px²`)
  assert.equal(jumpArea, 0, `${context}: 方案卡操作区不得被回到底部按钮覆盖`)
}

try {
  for (const width of [375, 390, 500, 768, 1280, 1440]) {
    const height = width < 800 ? 812 : 960
    for (const scenario of ['plan-card-reply', 'plan-card-rewrite']) {
      // Mock scenarios are injected when the document loads.
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, serviceWorkers: 'block' })
      const step = waitDiagnostics(page)
      try {
        if (scenario === 'plan-card-reply') {
          const reply = await openPlanCardReply(page, base, step)
          const send = reply.getByRole('button', { name: '发送答复', exact: true })
          await assertActionLayout(page, step, width, scenario, send, send.locator('..'))
        } else {
          await step(mockScenarioUrl(base, scenario), url => page.goto(url))
          const footer = page.locator('[data-message-id="t753-plan-card"] [data-plan-actions]')
          // 「按这个重写」 is now 「按答复完善方案」: the card opens the task's rewrite action.
          const name = '按答复完善方案'
          const rewrite = footer.getByRole('link', { name, exact: true })
          await assertActionLayout(page, step, width, scenario, rewrite, footer)
          await step(rewrite, target => target.click())
          const rewriteButton = page.locator('#plan-approve').getByRole('button', { name, exact: true })
          await step(rewriteButton, target => expect(target, '提交已保存答复的重写按钮必须可用').toBeEnabled())
        }
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
  close()
}
