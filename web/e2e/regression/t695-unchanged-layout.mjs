// cadora: T-695 C6
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium, expect } from '@playwright/test'
import { build } from 'vite'

const base = process.argv[2].replace(/\/$/, '')
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const baseline = '435e1c917e9b257079224ea0bfc7ead6a700ed24'
const baselineOrigin = 'http://t695-baseline.test'
const readGit = promisify(execFile)
const board = '/#/p/mist-tide/group?tab=board'
const unaffected = [
  ['/', 'main header h1'],
  ['/#/inbox', 'main article, [data-testid="inbox-empty"]'],
  ['/#/p/cadora/group', '[data-message-id]'],
  ['/#/p/cadora/pm', '[data-message-id]'],
  ['/#/p/mist-tide/task/T-91021', 'main header h1'],
  ['/#/p/cadora/knowledge', 'main article'],
  ['/#/p/cadora/settings', '[role="tabpanel"]'],
  ['/#/settings', '[role="tabpanel"]'],
]

async function buildBaseline(directory) {
  // Replay the pre-task sources within the same mock app and dependency versions.
  const files = [
    'web/src/components/space/bot-slots.tsx',
    'web/src/components/task/index.tsx',
    'web/src/index.css',
    'web/src/mock/data.ts',
    'web/src/pages/group.tsx',
    'web/src/pages/space.tsx',
  ]
  const originals = new Map(await Promise.all(files.map(async file => {
    const { stdout } = await readGit('git', ['show', `${baseline}:${file}`], { cwd: repo })
    return [join(repo, file), stdout]
  })))
  const web = join(repo, 'web')
  const cwd = process.cwd()
  try {
    process.chdir(web)
    process.env.VITE_DATA = 'mock'
    await build({
      root: web,
      configFile: join(web, 'vite.config.ts'),
      build: { outDir: directory, reportCompressedSize: false },
      plugins: [{ name: 't695-baseline', enforce: 'pre', load: id => originals.get(id) }],
    })
  } finally {
    process.chdir(cwd)
  }
}

async function open(page, origin, path, ready) {
  await page.goto('about:blank')
  await page.goto(origin + path)
  await expect(page.locator(ready).first()).toBeVisible({ timeout: 15_000 })
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

function snapshot(root, relative) {
  const elements = relative ? [root, ...root.querySelectorAll('*')] : [...root.querySelectorAll('*')]
  const offset = relative ? root.getBoundingClientRect() : { x: 0, y: 0 }
  const styles = new Map()
  const visible = []
  for (const [index, element] of elements.entries()) {
    const rect = element.getBoundingClientRect()
    if (!rect.width || !rect.height || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    if (!relative && (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight)) continue

    const computed = getComputedStyle(element)
    const style = JSON.stringify([...computed].sort().map(property => [
      property, computed.getPropertyValue(property).replaceAll(location.origin, ''),
    ]))
    if (!styles.has(style)) styles.set(style, styles.size)
    visible.push({
      element: `${element.tagName}[${index}]`,
      box: [rect.x - offset.x, rect.y - offset.y, rect.width, rect.height],
      style: styles.get(style),
      ...(relative ? { text: element.textContent } : {}),
    })
  }
  return { visible, styles: [...styles.keys()] }
}

async function compare(before, after, selector, relative, label) {
  let difference
  try {
    await expect.poll(async () => {
      const [original, current] = await Promise.all([
        before.locator(selector).evaluate(snapshot, relative),
        after.locator(selector).evaluate(snapshot, relative),
      ])
      try {
        assert.ok(original.visible.length)
        assert.deepEqual(current.visible, original.visible)
        assert.deepEqual(current.styles, original.styles)
        return true
      } catch (error) {
        difference = error
        return false
      }
    }, { timeout: 10_000 }).toBe(true)
  } catch (error) {
    throw new Error(label, { cause: difference ?? error })
  }
}

const directory = await mkdtemp(join(tmpdir(), 't695-baseline-'))
let browser
try {
  await buildBaseline(directory)
  browser = await chromium.launch()
  for (const width of [375, 390, 768, 1024, 1280, 1440]) {
    const options = { viewport: { width, height: 844 }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block' }
    const before = await browser.newPage(options)
    const after = await browser.newPage(options)
    try {
      await before.route(`${baselineOrigin}/**`, route => {
        const path = new URL(route.request().url()).pathname
        const file = join(directory, path === '/' ? 'index.html' : path === '/api/space/usage' ? 'api/space/usage.json' : path.slice(1))
        return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
      })
      for (const page of [before, after]) {
        await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
        await page.addInitScript(() => localStorage.setItem('cadora:bot-slots:mist-tide', 'true'))
      }
      for (const [path, ready] of unaffected) {
        await Promise.all([open(before, baselineOrigin, path, ready), open(after, base, path, ready)])
        await compare(before, after, 'body', false, `${width}px ${path}`)
      }
      // The board had bot rows on desktop. On mobile compare the unchanged per-project rows on /spaces.
      const path = width >= 1024 ? board : '/#/spaces'
      const selector = 'section:has(> h3 > button[aria-expanded="true"]) > ul:has-text("页帆 Bot")'
      await Promise.all([open(before, baselineOrigin, path, selector), open(after, base, path, selector)])
      await compare(before, after, selector, true, `${width}px ${path} Bot 槽位`)
    } finally {
      await Promise.all([before.close(), after.close()])
    }
  }
  console.log('ok t695-unchanged-layout')
} finally {
  await browser?.close()
  await rm(directory, { recursive: true, force: true })
}
