// cadora: T-704 C1
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const widths = [375, 390, 500, 768, 1024, 1280, 1440]
const browser = await chromium.launch()

async function bottom(scroller) {
  const position = await scroller.evaluate(el => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  assert.ok(position > 0, 'fixture must exercise vertical scrolling')
}

async function alignStart(target) {
  await target.evaluate(el => el.scrollIntoView({ block: 'start', inline: 'nearest' }))
}

async function firstLineInside(target, top, bottom, context) {
  await expect(target).toBeVisible()
  const line = await target.evaluate(el => {
    const range = document.createRange()
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = text.nextNode(); node; node = text.nextNode()) {
      if (!node.textContent.trim() || node.parentElement.closest('.sr-only, [aria-hidden="true"]')) continue
      range.selectNodeContents(node)
      const rect = [...range.getClientRects()].find(rect => rect.width > 0)
      if (rect) return { top: rect.top, bottom: rect.bottom }
    }
    throw new Error('No rendered text in the target')
  })
  assert.ok(line.top >= top - 1 && line.bottom <= bottom + 1,
    `${context}: first line [${line.top}, ${line.bottom}] falls outside [${top}, ${bottom}]`)
}

try {
  for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: 600 }, hasTouch: width <= 768 })
    try {
      const main = page.getByRole('main')
      await page.goto(`${base}/#/projects/new`)
      const projectHeader = page.getByTestId('new-project-bar')
      const spacesTitle = page.locator('#np-spaces')
      const mergeTitle = page.locator('#np-merge')
      await expect(spacesTitle.locator('..').locator('button').first()).toBeVisible()
      await alignStart(spacesTitle)
      let mainBounds = await main.boundingBox()
      let bounds = await projectHeader.boundingBox()
      await firstLineInside(spacesTitle, bounds.y + bounds.height, mainBounds.y + mainBounds.height, `${width}: 新建 · 空间标题`)
      await bottom(main)
      bounds = await projectHeader.boundingBox()
      assert.ok(Math.abs(bounds.y - mainBounds.y) <= 1, `${width}: 新建页头没有贴在滚动区顶部`)
      for (const target of [mergeTitle, page.locator('#np-merge-hint')]) {
        await firstLineInside(target, bounds.y + bounds.height, mainBounds.y + mainBounds.height, `${width}: 新建 · 合并策略`)
      }

      await page.goto(`${base}/#/p/cadora/group?tab=board`)
      const board = page.getByTestId('kanban-board')
      const cardTitle = board.locator('.task-card :is(h4 a, a[title])').first()
      await expect(cardTitle).toBeVisible()
      const pageHeader = main.locator('header:has(h1)').first()
      const boardBar = width <= 768 ? page.locator('[data-lane-switcher]') : page.getByTestId('board-toolbar')
      const boardChrome = page.locator('[data-scroll-header="secondary"]')
      const slots = page.getByRole('region', { name: 'Bot 槽位', exact: true })
      await alignStart(cardTitle)
      mainBounds = await main.boundingBox()
      bounds = await boardChrome.boundingBox()
      await firstLineInside(cardTitle, bounds.y + bounds.height, mainBounds.y + mainBounds.height, `${width}: 看板 · 任务标题`)
      await bottom(main)
      const pageTop = await pageHeader.boundingBox()
      bounds = await boardBar.boundingBox()
      assert.ok(Math.abs(pageTop.y - mainBounds.y) <= 1, `${width}: 看板页头没有贴在滚动区顶部`)
      assert.ok(bounds.y >= pageTop.y + pageTop.height - 1, `${width}: 看板工具栏压住页头`)
      const chrome = await boardChrome.boundingBox()
      const slot = await slots.boundingBox()
      assert.ok(slot.y >= bounds.y + bounds.height - 1 && slot.y + slot.height < chrome.y + chrome.height,
        `${width}: 吸顶区接缝、标签和槽位摘要重叠`)
      await firstLineInside(slots.getByRole('heading'), bounds.y + bounds.height, chrome.y + chrome.height, `${width}: 看板 · 槽位摘要`)

      const chatUrl = `${base}/#/p/cadora/group`
      // Load the entry document from scratch instead of reusing the board's router state.
      await page.goto('about:blank')
      await page.goto(chatUrl)
      const chat = page.locator('#group-chat-scroll')
      const messages = chat.locator('[data-message-id]')
      // A direct load must put a real message inside the chat viewport.
      await expect(messages.last()).toBeInViewport()
      await chat.hover()
      await page.mouse.wheel(0, -100_000)
      await expect.poll(() => chat.evaluate(el => el.scrollTop)).toBe(0)
      const chatHeader = await main.locator('header:has(h1)').first().boundingBox()
      const chatBounds = await chat.boundingBox()
      assert.ok(chatBounds.y >= chatHeader.y + chatHeader.height - 1, `${width}: 群聊页头压住消息区`)
      if (width > 768) {
        const filter = await page.getByRole('group', { name: '筛选群聊' }).boundingBox()
        assert.ok(filter && filter.y + filter.height < chatBounds.y, `${width}: 群聊筛选栏与消息区没有留出接缝`)
      }
      await firstLineInside(messages.first(), chatBounds.y, chatBounds.y + chatBounds.height, `${width}: 群聊 · 第一条消息`)
      const firstCard = chat.locator('[data-pattern-card]').first()
      await expect(firstCard).toBeVisible()
      await alignStart(firstCard)
      const card = await firstCard.boundingBox()
      assert.ok(card.y > chatBounds.y && card.y < chatBounds.y + chatBounds.height,
        `${width}: 群聊 · 第一张卡片上边缘被裁切`)
      await bottom(chat)
      const composer = await page.getByTestId('composer-frame').boundingBox()
      const lastMessage = await messages.last().boundingBox()
      assert.ok(lastMessage.y + lastMessage.height <= chatBounds.y + chatBounds.height + 1 &&
        chatBounds.y + chatBounds.height <= composer.y + 1, `${width}: 群聊输入区压住末条消息`)
    } finally {
      await page.close()
    }
  }
  console.log('ok t703-sticky-overlap')
} finally {
  await browser.close()
}
