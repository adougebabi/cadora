// cadora: T-739 C1, T-753 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { mockScenarioUrl, workflowScrollSpaceCount } from '../mock-scenarios.mjs'

const base = process.argv[2]?.replace(/\/$/, '')
assert.ok(base, 'usage: node t739-project-settings-scroll.mjs <preview-url>')
const browser = await chromium.launch()

async function readMetrics(main, lastSection) {
  return lastSection.evaluate(target => {
    const mainElement = target.closest('main')
    if (!mainElement) throw new Error('last section is outside layout main')
    const lastRect = target.getBoundingClientRect()
    const mainRect = mainElement.getBoundingClientRect()
    const scrollable = [...document.body.querySelectorAll('*')]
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
    return {
      main: { scrollTop: mainElement.scrollTop, scrollHeight: mainElement.scrollHeight, clientHeight: mainElement.clientHeight },
      lastSection: { top: lastRect.top, bottom: lastRect.bottom, height: lastRect.height },
      mainBounds: { top: mainRect.top, bottom: mainRect.bottom },
      scrollable,
      document: { scrollTop: documentElement.scrollTop, scrollHeight: documentElement.scrollHeight, clientHeight: documentElement.clientHeight },
    }
  })
}

async function openWorkflow(page, base, width) {
  await page.goto(mockScenarioUrl(base, 'workflow-scroll'), { waitUntil: 'domcontentloaded' })
  const main = page.locator('main')
  const pageHeader = main.locator('[data-testid="project-settings-bar"]')
  const tabStrip = main.locator('[data-ui-tabs]')
  const workflowTab = tabStrip.getByRole('tab', { name: '流程与策略', exact: true })
  const panelSelector = '[data-slot="tabs-content"]:visible'
  const panel = main.locator(panelSelector)
  const lastSection = panel.locator('details:has(summary:text-is("其他策略"))')
  const allowedSpaces = panel.getByRole('group', { name: '允许的空间', exact: true })
  const spaceChips = allowedSpaces.locator('[data-pattern-label="chip"]')
  const injectedSpacePrefix = '流程与策略验收 · 交付批次专用工作空间'
  try {
    await expect(pageHeader).toBeVisible({ timeout: 15000 })
    await expect(tabStrip).toBeVisible({ timeout: 15000 })
    const tabDom = await tabStrip.evaluate(element => ({
      wrapper: element.outerHTML.slice(0, 5000),
      tabs: [...element.querySelectorAll('[role="tab"]')].map(tab => ({ text: tab.textContent?.trim(), ariaLabel: tab.getAttribute('aria-label'), selected: tab.getAttribute('aria-selected') })),
    }))
    if (width === 1280) console.log(`1280px project settings tabs DOM selector="main [data-ui-tabs]"; ${JSON.stringify(tabDom)}`)
    await expect(workflowTab).toHaveAttribute('aria-selected', 'true', { timeout: 15000 })
    await expect(panel.getByRole('heading', { name: '工作流与自动化' })).toBeVisible({ timeout: 15000 })
    await expect(allowedSpaces).toBeVisible({ timeout: 15000 })
    await expect.poll(async () => spaceChips.count(), { timeout: 15000, message: 'workflow-scroll mock must render at least 30 space chips' })
      .toBeGreaterThanOrEqual(30)
    const fixtureCounts = await allowedSpaces.evaluate((group, prefix) => {
      const chips = [...group.querySelectorAll('[data-pattern-label="chip"]')]
      const injected = chips.filter(chip => chip.textContent?.trim().startsWith(prefix))
      return {
        renderedCount: chips.length,
        scenarioChipCount: injected.length,
        injectedNames: injected.map(chip => chip.textContent?.trim()),
        groupText: group.innerText.slice(0, 2500),
      }
    }, injectedSpacePrefix)
    const expectedInjectedCount = workflowScrollSpaceCount
    console.log(`${width}px workflow-scroll fixture: rendered chip count=${fixtureCounts.renderedCount}, expected mock injection=${expectedInjectedCount}, rendered scenario chips=${fixtureCounts.scenarioChipCount}, selector="${panelSelector} [role=group][aria-label=允许的空间] [data-pattern-label=chip]"`)
    assert.ok(expectedInjectedCount >= 30,
      `${width}px workflow-scroll mock data must be large enough to force vertical overflow; expected injection=${expectedInjectedCount}`)
    assert.ok(fixtureCounts.scenarioChipCount >= expectedInjectedCount,
      `${width}px scenario spaces did not all reach the rendered chip group; expected injection=${expectedInjectedCount}, metrics=${JSON.stringify(fixtureCounts)}`)
    assert.ok(fixtureCounts.renderedCount >= expectedInjectedCount,
      `${width}px rendered space chips are fewer than mock injected spaces; expected injection=${expectedInjectedCount}, metrics=${JSON.stringify(fixtureCounts)}`)
    await expect(lastSection).toBeVisible({ timeout: 15000 })
  } catch (error) {
    const actualDom = await main.evaluate(element => ({
      pageText: element.innerText.slice(0, 3000),
      metrics: {
        scrollTop: element.scrollTop,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        documentScrollTop: document.scrollingElement.scrollTop,
        documentScrollHeight: document.scrollingElement.scrollHeight,
        documentClientHeight: document.scrollingElement.clientHeight,
      },
      tabStrips: [...element.querySelectorAll('[data-ui-tabs]')].map(strip => ({
        html: strip.outerHTML.slice(0, 5000),
        text: strip.innerText,
        tabs: [...strip.querySelectorAll('[role="tab"]')].map(tab => ({ text: tab.textContent?.trim(), selected: tab.getAttribute('aria-selected') })),
      })),
      visiblePanels: [...element.querySelectorAll('[data-slot="tabs-content"]')]
        .filter(panel => getComputedStyle(panel).display !== 'none')
        .map(panel => ({
          text: panel.innerText.slice(0, 3000),
          groups: [...panel.querySelectorAll('[role="group"]')].map(group => ({ label: group.getAttribute('aria-label'), chips: group.querySelectorAll('[data-pattern-label="chip"]').length })),
        })),
    })).catch(() => ({}))
    console.error(`${width}px project settings DOM after mockScenarioUrl=${page.url()}: selector main [data-ui-tabs], [data-slot=tabs-content], [data-pattern-label=chip]; actual=${JSON.stringify(actualDom)}`)
    throw error
  }
  return { main, pageHeader, panel, lastSection }
}

try {
  for (const width of [1024, 1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' })
    try {
      const { main, lastSection } = await openWorkflow(page, base, width)
      await main.evaluate(element => { element.scrollTop = element.scrollHeight })
      const metrics = await readMetrics(main, lastSection)
      const diagnostic = `${width}px selectors: main="main", pageHeader="main [data-testid=project-settings-bar]", panel="main [data-slot=tabs-content]:visible", last="details:has(summary:text-is(其他策略))"; metrics=${JSON.stringify(metrics)}`
      console.log(diagnostic)
      const maxScroll = metrics.main.scrollHeight - metrics.main.clientHeight
      assert.ok(maxScroll > 0, `workflow-scroll fixture must overflow main; ${diagnostic}`)
      assert.ok(Math.abs(maxScroll - metrics.main.scrollTop) <= 1, `main must actually reach maximum scrollTop ${maxScroll}; ${diagnostic}`)
      assert.deepEqual(metrics.scrollable.map(item => item.selector), ['main'], `only layout main may scroll vertically; ${diagnostic}`)
      assert.equal(metrics.document.scrollHeight > metrics.document.clientHeight, false, `document must not add another vertical scroll container; ${diagnostic}`)
      assert.ok(metrics.lastSection.top >= metrics.mainBounds.top - 1 && metrics.lastSection.bottom <= metrics.mainBounds.bottom + 1,
        `last workflow section must be fully visible at main bottom; ${diagnostic}`)
    } catch (error) {
      console.error(`T-739 C1 failed at ${width}px; selectors: main="main", header="main [data-testid=project-settings-bar]", panel="main [data-slot=tabs-content]:visible", last="details:has(summary:text-is(其他策略))"; reason=${error.message}`)
      throw error
    } finally {
      await page.close()
    }
  }

  for (const width of [390, 500]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
    try {
      await page.goto(`${base}/#/p/cadora/settings`, { waitUntil: 'domcontentloaded' })
      const main = page.locator('main')
      const pageHeader = main.locator('[data-testid="project-settings-bar"]')
      const addBot = pageHeader.getByRole('button', { name: '添加 Bot', exact: true })
      await expect(pageHeader).toBeVisible({ timeout: 15000 })
      await expect(addBot).toBeVisible({ timeout: 15000 })
      const headerLayout = await addBot.evaluate(button => {
        const header = button.closest('[data-testid="project-settings-bar"]')
        const tabsRoot = header.closest('[data-slot="tabs"]')
        const buttonRect = button.getBoundingClientRect()
        const headerRect = header.getBoundingClientRect()
        return {
          button: { x: buttonRect.x, y: buttonRect.y, width: buttonRect.width, height: buttonRect.height },
          header: { x: headerRect.x, y: headerRect.y, width: headerRect.width, height: headerRect.height },
          tabsRoot: { className: tabsRoot.className, minHeight: getComputedStyle(tabsRoot).minHeight, position: getComputedStyle(tabsRoot).position },
        }
      })
      assert.ok(headerLayout.button.x >= headerLayout.header.x && headerLayout.button.x + headerLayout.button.width <= headerLayout.header.x + headerLayout.header.width,
        `${width}px mobile header add-bot button must stay inside its header: ${JSON.stringify(headerLayout)}`)
      assert.ok(headerLayout.tabsRoot.className.split(/\s+/).includes('min-h-full') && headerLayout.tabsRoot.position === 'static',
        `${width}px mobile tabs root must retain its baseline height and positioning constraints: ${JSON.stringify(headerLayout.tabsRoot)}`)
    } catch (error) {
      console.error(`T-739 mobile header guard failed at ${width}px; selectors: header="main [data-testid=project-settings-bar]", addBot="[data-testid=project-settings-bar] button"; reason=${error.message}`)
      throw error
    } finally {
      await page.close()
    }

    // mock/api.ts injects scenarios when the document first loads. Start a new page on the
    // scenario URL so the workflow-scroll fixture is present before the mock module initializes.
    const workflowPage = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
    try {
      const { main, lastSection } = await openWorkflow(workflowPage, base, width)
      await main.evaluate(element => { element.scrollTop = element.scrollHeight })
      const metrics = await readMetrics(main, lastSection)
      const diagnostic = `${width}px mobile selectors: main="main", header="main [data-testid=project-settings-bar]", last="details:has(summary:text-is(其他策略))"; metrics=${JSON.stringify(metrics)}`
      console.log(diagnostic)
      const maxScroll = metrics.main.scrollHeight - metrics.main.clientHeight
      assert.ok(maxScroll > 0, `workflow-scroll fixture must overflow mobile main; ${diagnostic}`)
      assert.ok(Math.abs(maxScroll - metrics.main.scrollTop) <= 1, `mobile main must reach its bottom; ${diagnostic}`)
      assert.ok(metrics.lastSection.top >= metrics.mainBounds.top - 1 && metrics.lastSection.bottom <= metrics.mainBounds.bottom + 1,
        `mobile last section must be fully visible and not covered below the viewport; ${diagnostic}`)
    } catch (error) {
      console.error(`T-739 mobile scroll guard failed at ${width}px; selectors: main="main", panel="main [data-slot=tabs-content]:visible", last="details:has(summary:text-is(其他策略))"; reason=${error.message}`)
      throw error
    } finally {
      await workflowPage.close()
    }
  }
  console.log('ok t739-project-settings-scroll')
} finally {
  await browser.close()
}
