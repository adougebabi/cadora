// cadora: T-739 C1, T-753 C2
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { expect as playwrightExpect } from '@playwright/test'
import { mockScenarioUrl, workflowScrollSpaceCount } from '../mock-scenarios.mjs'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const require = createRequire(import.meta.url)
const launch = require(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs')

const base = process.argv[2]?.replace(/\/$/, '')
assert.ok(base, 'usage: node t739-project-settings-scroll.mjs <preview-url>')
const browser = await launch()
const expect = playwrightExpect.configure({ timeout: 15_000 })

async function readMetrics(lastSection) {
  return lastSection.evaluate(target => {
    const mainElement = target.closest('main')
    if (!mainElement) throw new Error('last section is outside layout main')
    const lastRect = target.getBoundingClientRect()
    const mainRect = mainElement.getBoundingClientRect()
    // The global project navigation has an independent scroll area outside the settings page.
    const scrollable = [...document.body.querySelectorAll('*')]
      .filter(element => {
        if (element.closest('aside[aria-label="项目导航"]')) return false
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

async function openWorkflow(page, width, step) {
  await step(mockScenarioUrl(base, 'workflow-scroll'), url => page.goto(url, { waitUntil: 'domcontentloaded' }))
  const main = page.getByRole('main')
  const pageHeader = main.getByTestId('project-settings-bar')
  const panel = main.getByRole('tabpanel')
  const lastSection = panel.getByRole('button', { name: '其他策略', exact: true })
  await step(pageHeader, target => expect(target).toBeVisible())
  if (width >= 1280) {
    const workflowLink = main.getByRole('navigation', { name: '管理目录' }).getByRole('link', { name: '流程与策略', exact: true })
    await step(workflowLink, target => expect(target).toHaveAttribute('aria-current', 'page', { timeout: 15_000 }))
  } else {
    const workflowTab = main.getByRole('tab', { name: '流程与策略', exact: true })
    await step(workflowTab, target => expect(target).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 }))
  }
  await step(panel.getByRole('heading', { name: '推进方式', exact: true }), target => expect(target).toBeVisible())

  const openSpaces = panel.getByRole('button', { name: /^允许的空间/ })
  await step(openSpaces, target => target.click())
  const dialog = page.getByRole('dialog', { name: '允许的空间', exact: true })
  const allowedSpaces = dialog.getByRole('group', { name: '允许的空间', exact: true })
  await step(allowedSpaces, target => expect(target).toBeVisible())
  const spaceChips = allowedSpaces.locator('[data-pattern-label="chip"]')
  await step(spaceChips, target => expect.poll(() => target.count(), {
    timeout: 15_000, message: 'workflow-scroll mock must render at least 30 space chips',
  }).toBeGreaterThanOrEqual(30))
  const injectedChips = spaceChips.filter({ hasText: /^流程与策略验收 · 交付批次专用工作空间/ })
  assert.ok(workflowScrollSpaceCount >= 30, `${width}px workflow-scroll mock fixture needs at least 30 scenario spaces`)
  await step(injectedChips, target => expect.poll(() => target.count(), {
    timeout: 15_000, message: `All ${workflowScrollSpaceCount} injected spaces must render as chips`,
  }).toBeGreaterThanOrEqual(workflowScrollSpaceCount))
  await step(spaceChips, target => expect.poll(() => target.count(), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(workflowScrollSpaceCount))
  console.log(`${width}px workflow-scroll fixture: ${await spaceChips.count()} chips, ${await injectedChips.count()} injected`)
  await step(dialog, async target => {
    await page.keyboard.press('Escape')
    await expect(target).toBeHidden()
  })
  await step(lastSection, target => expect(target).toBeVisible())
  return { main, lastSection }
}

try {
  for (const width of [1024, 1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' })
    const step = waitDiagnostics(page)
    try {
      const { main, lastSection } = await openWorkflow(page, width, step)
      await step(main, target => target.evaluate(element => { element.scrollTop = element.scrollHeight }))
      const metrics = await step(lastSection, readMetrics)
      const diagnostic = `${width}px workflow scroll metrics=${JSON.stringify(metrics)}`
      console.log(diagnostic)
      const maxScroll = metrics.main.scrollHeight - metrics.main.clientHeight
      assert.ok(maxScroll > 0, `workflow-scroll fixture must overflow main; ${diagnostic}`)
      assert.ok(Math.abs(maxScroll - metrics.main.scrollTop) <= 1, `main must actually reach maximum scrollTop ${maxScroll}; ${diagnostic}`)
      assert.deepEqual(metrics.scrollable.map(item => item.selector), ['main'], `project settings must use only layout main for vertical scrolling; ${diagnostic}`)
      assert.equal(metrics.document.scrollHeight > metrics.document.clientHeight, false, `document must not add another vertical scroll container; ${diagnostic}`)
      assert.ok(metrics.lastSection.top >= metrics.mainBounds.top - 1 && metrics.lastSection.bottom <= metrics.mainBounds.bottom + 1,
        `last workflow section must be fully visible at main bottom; ${diagnostic}`)
      await step(main.locator('[data-slot="tabs"]'), target =>
        expect(target, 'desktop settings must drop the baseline 100% minimum height').toHaveCSS('min-height', '0px'))
    } finally {
      await page.close()
    }
  }

  for (const width of [390, 500]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
    const step = waitDiagnostics(page)
    try {
      await step(`${base}/#/p/cadora/settings`, url => page.goto(url, { waitUntil: 'domcontentloaded' }))
      const main = page.getByRole('main')
      const pageHeader = main.getByTestId('project-settings-bar')
      const scopeSwitch = pageHeader.getByRole('button', { name: '切换设置范围', exact: true })
      const addMember = main.getByRole('tabpanel').getByRole('button', { name: '添加成员', exact: true })
      await step(pageHeader, target => expect(target).toBeVisible())
      await step(scopeSwitch, target => expect(target).toBeVisible())
      await step(addMember, target => expect(target).toBeVisible())
      const headerLayout = await step(scopeSwitch, target => target.evaluate(button => {
        const header = button.closest('[data-testid="project-settings-bar"]')
        const tabsRoot = header.closest('[data-slot="tabs"]')
        const buttonRect = button.getBoundingClientRect()
        const headerRect = header.getBoundingClientRect()
        return {
          button: { x: buttonRect.x, y: buttonRect.y, width: buttonRect.width, height: buttonRect.height },
          header: { x: headerRect.x, y: headerRect.y, width: headerRect.width, height: headerRect.height },
          tabsRoot: { className: tabsRoot.className, minHeight: getComputedStyle(tabsRoot).minHeight, position: getComputedStyle(tabsRoot).position },
        }
      }))
      const memberLayout = await step(addMember, target => target.evaluate(button => {
        const row = button.parentElement.getBoundingClientRect()
        const bounds = button.getBoundingClientRect()
        return { left: row.left, right: row.right, buttonLeft: bounds.left, buttonRight: bounds.right }
      }))
      assert.ok(memberLayout.buttonLeft >= memberLayout.left && memberLayout.buttonRight <= memberLayout.right,
        `${width}px mobile add-member button must stay inside its section heading row: ${JSON.stringify(memberLayout)}`)
      assert.ok(headerLayout.button.x >= headerLayout.header.x && headerLayout.button.x + headerLayout.button.width <= headerLayout.header.x + headerLayout.header.width,
        `${width}px mobile header settings scope button must stay inside its header: ${JSON.stringify(headerLayout)}`)
      assert.ok(headerLayout.tabsRoot.className.split(/\s+/).includes('min-h-full') && headerLayout.tabsRoot.position === 'static',
        `${width}px mobile tabs root must retain its baseline height and positioning constraints: ${JSON.stringify(headerLayout.tabsRoot)}`)
    } finally {
      await page.close()
    }

    // mock/api.ts injects scenarios when the document first loads. Start a new page on the
    // scenario URL so the workflow-scroll fixture is present before the mock module initializes.
    const workflowPage = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
    const workflowStep = waitDiagnostics(workflowPage)
    try {
      const { main, lastSection } = await openWorkflow(workflowPage, width, workflowStep)
      await workflowStep(main, target => target.evaluate(element => { element.scrollTop = element.scrollHeight }))
      const metrics = await workflowStep(lastSection, readMetrics)
      const diagnostic = `${width}px mobile workflow scroll metrics=${JSON.stringify(metrics)}`
      console.log(diagnostic)
      const maxScroll = metrics.main.scrollHeight - metrics.main.clientHeight
      assert.ok(maxScroll > 0, `workflow-scroll fixture must overflow mobile main; ${diagnostic}`)
      assert.ok(Math.abs(maxScroll - metrics.main.scrollTop) <= 1, `mobile main must reach its bottom; ${diagnostic}`)
      assert.ok(metrics.lastSection.top >= metrics.mainBounds.top - 1 && metrics.lastSection.bottom <= metrics.mainBounds.bottom + 1,
        `mobile last section must be fully visible and not covered below the viewport; ${diagnostic}`)
    } finally {
      await workflowPage.close()
    }
  }
  console.log('ok t739-project-settings-scroll')
} finally {
  await browser.close()
}
