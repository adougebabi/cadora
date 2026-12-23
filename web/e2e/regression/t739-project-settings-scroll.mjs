// cadora: T-739 C1, T-753 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { mockScenarioUrl } from '../mock-scenarios.mjs'

const base = process.argv[2]?.replace(/\/$/, '')
assert.ok(base, 'usage: node t739-project-settings-scroll.mjs <preview-url>')
const browser = await chromium.launch()
try {
  for (const width of [1024, 1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' })
    const main = page.locator('main')
    const tabList = page.getByRole('tablist', { name: '项目设置' })
    const workflowTab = tabList.getByRole('tab', { name: '流程与策略' })
    const panelSelector = '[data-slot="tabs-content"]:visible'
    const panel = main.locator(panelSelector)
    const lastSectionSelector = 'details:has(summary:text-is("其他策略"))'
    const lastSection = panel.locator(lastSectionSelector)

    try {
      await page.goto(mockScenarioUrl(base, 'workflow-scroll'), { waitUntil: 'domcontentloaded' })
      await expect(tabList).toBeVisible({ timeout: 15000 })
      await expect(workflowTab, `缺少 mock 场景 workflow-scroll：${page.url()} 未选中流程与策略`).toHaveAttribute('aria-selected', 'true', { timeout: 15000 })
      await expect(panel.getByRole('button', { name: '流程与策略验收 · 交付批次专用工作空间 01', exact: true }),
        '缺少 mock 场景 workflow-scroll：流程与策略未渲染验收工作空间').toBeVisible()
      await expect(panel.getByRole('heading', { name: '工作流与自动化' })).toBeVisible({ timeout: 15000 })
      await expect(panel.getByText('其他策略')).toBeVisible({ timeout: 15000 })
      await expect(lastSection).toBeVisible({ timeout: 15000 })

      await main.hover()
      await page.mouse.wheel(0, await main.evaluate(main => main.scrollHeight))
      await expect.poll(() => main.evaluate(main => Math.abs(main.scrollHeight - main.clientHeight - main.scrollTop)), {
        message: `${width}px: workflow-scroll 场景的 main 应滚到最底部`,
      }).toBeLessThanOrEqual(1)
      const metrics = await lastSection.evaluate(target => {
        const mainElement = target.closest('main')
        if (!mainElement) throw new Error('last section is outside layout main')
        const targetRect = target?.getBoundingClientRect()
        const mainRect = mainElement.getBoundingClientRect()
        const scrollable = [...document.querySelectorAll('body *')]
          .filter(element => {
            const style = getComputedStyle(element)
            return ['auto', 'scroll'].includes(style.overflowY) && element.scrollHeight > element.clientHeight
          })
          .map(element => ({
            selector: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${element.getAttribute('data-slot') ? `[data-slot="${element.getAttribute('data-slot')}"]` : ''}`,
            scrollTop: element.scrollTop,
            scrollHeight: element.scrollHeight,
            clientHeight: element.clientHeight,
          }))
        const documentElement = document.scrollingElement
        const documentScrollable = documentElement.scrollHeight > documentElement.clientHeight
        return {
          main: {
            scrollTop: mainElement.scrollTop,
            scrollHeight: mainElement.scrollHeight,
            clientHeight: mainElement.clientHeight,
          },
          lastSection: targetRect ? { top: targetRect.top, bottom: targetRect.bottom, height: targetRect.height } : null,
          mainBounds: { top: mainRect.top, bottom: mainRect.bottom },
          scrollable,
          documentScrollable,
        }
      })

      const diagnostic = `${width}px selectors: main="main", panel="${panelSelector}", last="${panelSelector} ${lastSectionSelector}"; metrics=${JSON.stringify(metrics)}`
      const maxScroll = metrics.main.scrollHeight - metrics.main.clientHeight
      assert.ok(maxScroll > 0, `expected overflowing project settings content; ${diagnostic}`)
      assert.ok(Math.abs(maxScroll - metrics.main.scrollTop) <= 1, `main did not reach its bottom; ${diagnostic}`)
      assert.deepEqual(metrics.scrollable.map(item => item.selector), ['main'], `expected only main to scroll vertically; ${diagnostic}`)
      assert.equal(metrics.documentScrollable, false, `document adds another vertical scroll container; ${diagnostic}`)
      assert.ok(metrics.lastSection, `could not measure the last section; ${diagnostic}`)
      assert.ok(metrics.lastSection.top >= metrics.mainBounds.top - 1 && metrics.lastSection.bottom <= metrics.mainBounds.bottom + 1,
        `last section is clipped by main; ${diagnostic}`)
    } catch (error) {
      const state = await page.locator('body').evaluate(body => ({
        tabs: [...body.querySelectorAll('[role="tab"]')].map(el => ({ text: el.textContent?.trim(), selected: el.getAttribute('aria-selected') })),
        panels: [...body.querySelectorAll('[data-slot="tabs-content"]')].map(el => ({ text: el.textContent?.trim().slice(0, 180), display: getComputedStyle(el).display })),
        mains: [...body.querySelectorAll('main')].map(el => ({ scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight })),
      })).catch(() => ({}))
      console.error(`T-739 C1 failed at ${width}px; waited for visible workflow panel and its final section; selectors: tablist="[role=tablist]", panel="${panelSelector}", last="${panelSelector} ${lastSectionSelector}"; page state=${JSON.stringify(state)}`)
      throw error
    } finally {
      await page.close()
    }
  }
  console.log('ok t739-project-settings-scroll')
} finally {
  await browser.close()
}
