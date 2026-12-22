// cadora: T-670 C3
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { chromium, expect } from '@playwright/test'
import { build } from 'vite'

const web = fileURLToPath(new URL('../../', import.meta.url))
const preview = new URL(process.argv[2])
const baseline = 'aa40e09f54b88da676539238e8632986e69475b6'
const baselineHost = 'http://t670-baseline.test'
const git = promisify(execFile)

const routes = [
  ['/', 'main header h1'],
  ['/#/inbox', 'main article'],
  ['/#/settings', '[role="tabpanel"]'],
  ['/#/spaces', 'main dl'],
  ['/#/p/cadora/pm', '[data-message-id]'],
  ['/#/p/cadora/settings', '[role="tabpanel"]'],
  ['/#/p/mist-tide/task/T-91021', 'main header h1'],
  ['/#/projects/new', '[data-testid="new-project-bar"]'],
  ['/#/p/cadora/setup', '[data-testid="setup-bar"]'],
  ['/#/proto/P-9?task=T-91022', '[data-testid="proto-bar"]'],
  ['/#/p/cadora/group', '[data-message-id]'],
  ['/#/p/cadora/group?tab=board', '.board-card-list'],
  ['/#/p/cadora/knowledge', 'main article'],
]

async function buildBaseline(directory) {
  // Replay the pre-task project header and pages against the same fixtures and build pipeline.
  const files = [
    'src/components/layout/group-bar.tsx',
    'src/components/layout/mobile-page-header.tsx',
    'src/pages/group.tsx',
    'src/pages/knowledge.tsx',
  ]
  const sources = new Map(await Promise.all(files.map(async file => {
    const { stdout } = await git('git', ['show', `${baseline}:web/${file}`], { cwd: web })
    return [file, stdout]
  })))
  const cwd = process.cwd()
  try {
    process.chdir(web)
    process.env.VITE_DATA = 'mock'
    await build({
      build: { outDir: directory, reportCompressedSize: false },
      plugins: [{ name: 't670-baseline', enforce: 'pre', load: id => sources.get(relative(web, id)) }],
    })
  } finally {
    process.chdir(cwd)
  }
}

async function open(page, url, ready, retry) {
  const previous = new URL(page.url())
  const desktopTabs = page.locator('[data-testid="group-bar"][data-page-header="desktop"]').getByRole('tablist', { name: '项目导航' })
  const nextView = url.hash === '#/p/cadora/group?tab=board' ? /^任务看板/ :
    url.hash === '#/p/cadora/knowledge' ? /^项目知识/ : undefined
  const desktopProject = nextView && previous.origin === url.origin && await desktopTabs.count()
  if (desktopProject && retry) {
    await desktopTabs.getByRole('tab', { name: '项目群聊' }).evaluate(tab => tab.click())
    await expect(page).toHaveURL(new URL('/#/p/cadora/group', url).href)
    await expect(desktopTabs.getByRole('tab', { name: /^项目知识/ })).toHaveAccessibleName(/\(\d+\)$/)
  }
  if (desktopProject && (retry || previous.hash.startsWith('#/p/cadora/group'))) {
    // The preceding project route loads the shared counts before switching views.
    await desktopTabs.getByRole('tab', { name: nextView }).evaluate(tab => tab.click())
    await expect(page).toHaveURL(url.href)
  } else {
    await page.goto('about:blank')
    await page.goto(url)
  }
  await page.locator(ready).first().waitFor({ state: 'attached', timeout: 10_000 })
  await expect(page.locator('main [aria-busy="true"]:has([data-slot="skeleton"]):visible')).toHaveCount(0)
  const desktopProjectHeader = page.locator('[data-testid="group-bar"][data-page-header="desktop"]')
  if (await desktopProjectHeader.count()) {
    const tabs = desktopProjectHeader.getByRole('tablist', { name: '项目导航' })
    await expect(desktopProjectHeader.getByRole('heading', { level: 1 })).toHaveText(/^cadora/)
    await expect(tabs.getByRole('tab', { name: /^任务看板/ })).toHaveAccessibleName(/\(\d+\)$/)
    await expect(tabs.getByRole('tab', { name: /^项目知识/ })).toHaveAccessibleName(/\(\d+\)$/)
    await expect(desktopProjectHeader.getByText(/^在线智能体/)).toHaveText(/^在线智能体 \d+$/)
  }
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' })
}

async function snapshot(page) {
  // ResizeObserver delivery for the tabs indicator depends on the page being foregrounded.
  await page.bringToFront()
  const bytes = await page.evaluate(async () => {
    await document.fonts.ready
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    // Base UI can retain a measurement from before the mock counts loaded.
    // Resize the observed tab itself, then restore its original inline styles.
    const tabs = [...document.querySelectorAll('[role="tablist"]:has(> [data-ui-tab-indicator]) > [aria-selected="true"]')]
      .filter(tab => tab.getBoundingClientRect().width > 0)
      .map(tab => ({ tab, style: tab.getAttribute('style'), width: tab.getBoundingClientRect().width }))
    if (tabs.length) {
      for (const { tab, width } of tabs) tab.style.minWidth = `${width + 1}px`
      await paint()
      for (const { tab, style } of tabs) {
        if (style === null) tab.removeAttribute('style')
        else tab.setAttribute('style', style)
      }
    }
    await paint()
    const stylesByElement = new Map()
    function computedStyle(element) {
      if (!stylesByElement.has(element)) stylesByElement.set(element, getComputedStyle(element))
      return stylesByElement.get(element)
    }
    const visible = [...document.body.querySelectorAll('*')].filter(element => {
      if (element.closest('header + [data-sub-header-bar]:has([aria-label="项目导航"])')) return false
      if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
      let { left, top, right, bottom } = element.getBoundingClientRect()
      left = Math.max(left, 0)
      top = Math.max(top, 0)
      right = Math.min(right, innerWidth)
      bottom = Math.min(bottom, innerHeight)
      for (let parent = element.parentElement; parent && left < right && top < bottom; parent = parent.parentElement) {
        const style = computedStyle(parent)
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
        const box = parent.getBoundingClientRect()
        if (style.overflowX !== 'visible') {
          left = Math.max(left, box.left)
          right = Math.min(right, box.right)
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, box.top)
          bottom = Math.min(bottom, box.bottom)
        }
      }
      return left < right && top < bottom
    })
    const styles = new Map()
    const elements = visible.map(element => {
      const path = []
      for (let node = element; node !== document.body; node = node.parentElement) {
        path.unshift(node.localName + ':' + Array.prototype.indexOf.call(node.parentElement.children, node))
      }
      const { x, y, width, height } = element.getBoundingClientRect()
      const computed = computedStyle(element)
      const typed = element.computedStyleMap()
      // Base UI also computes a right offset for the indicator. Our underline
      // uses its left offset and width. Compare the actual box and styles below.
      const properties = [...computed].filter(property =>
        property !== '--active-tab-right' || !element.hasAttribute('data-ui-tab-indicator'))
      const style = JSON.stringify(properties.sort().map(property => {
        // The legacy CSSOM sometimes resolves an auto margin to used pixels.
        // Preserve its computed keyword and compare the resulting geometry above.
        const autoMargin = property.startsWith('margin-') && typed.get(property)?.toString() === 'auto'
        return [property, autoMargin ? 'auto' : computed.getPropertyValue(property).replaceAll(location.origin, '')]
      }))
      if (!styles.has(style)) styles.set(style, styles.size)
      return [path.join(' > '), [x, y, width, height], styles.get(style)]
    })
    return new Response(new Blob([JSON.stringify({ elements, styles: [...styles.keys()] })])
      .stream().pipeThrough(new CompressionStream('gzip'))).bytes().then(bytes => bytes.toBase64())
  })
  const { elements, styles } = JSON.parse(gunzipSync(Buffer.from(bytes, 'base64')))
  return new Map(elements.map(([path, box, style]) => [path, { box, style: styles[style] }]))
}

const directory = await mkdtemp(join(tmpdir(), 't670-baseline-'))
let browser
try {
  await buildBaseline(directory)
  browser = await chromium.launch()
  const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  await context.route(`${baselineHost}/**`, route => {
    const { pathname } = new URL(route.request().url())
    const file = join(directory, pathname === '/' ? 'index.html' : pathname === '/api/space/usage' ? 'api/space/usage.json' : pathname)
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
  })
  const baselinePage = await context.newPage()
  const currentPage = await context.newPage()
  const pages = [baselinePage, currentPage]
  await Promise.all(pages.map(page => page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))))
  for (const width of [390, 500, 768, 1024, 1280, 1440]) {
    await Promise.all(pages.map(page => page.setViewportSize({ width, height: 844 })))
    for (const [path, ready] of routes) {
      const openBoth = retry => Promise.all([
        open(baselinePage, new URL(path, baselineHost).href, ready, retry),
        open(currentPage, new URL(path, preview).href, ready, retry),
      ])
      await openBoth()
      let samples = 0
      await expect.poll(async () => {
        if (samples++ === 1) await openBoth(true)
        const expected = await snapshot(baselinePage)
        const actual = await snapshot(currentPage)
        assert.ok(expected.size > 0 && actual.size > 0, path)
        const differences = []
        for (const key of new Set([...expected.keys(), ...actual.keys()])) {
          const before = expected.get(key)
          const after = actual.get(key)
          if (!before || !after) differences.push(`${key}: visibility changed`)
          else {
            if (before.box.some((value, i) => value !== after.box[i])) {
              differences.push(`${key}: geometry ${before.box} → ${after.box}`)
            }
            if (before.style !== after.style) {
              const previous = new Map(JSON.parse(before.style))
              const next = new Map(JSON.parse(after.style))
              const properties = [...new Set([...previous.keys(), ...next.keys()])]
                .filter(property => previous.get(property) !== next.get(property))
              differences.push(`${key}: ${properties.map(property =>
                `${property} ${previous.get(property)} → ${next.get(property)}`).join(', ')}`)
            }
          }
        }
        return differences
      }, { timeout: 30_000 }).toEqual([]).catch(cause => {
        throw new Error(`${width}px ${path} 与基线有差异`, { cause })
      })
    }
    console.log(`T-670 C3 ${width}px: ${routes.length} routes matched the baseline`)
  }
} finally {
  await browser?.close()
  await rm(directory, { recursive: true, force: true })
}
