// cadora: T-669 C3
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium, expect } from '@playwright/test'
import { build } from 'vite'

const baseline = '3430ea4c3351569817d4ed994144ff87cd6888b0'
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const preview = new URL(process.argv[2])
const localBaseline = 'http://t669-baseline.test'
const readGit = promisify(execFile)
const mobileWidths = [390, 500, 768]
const desktopWidths = [1024, 1280, 1440]
const unaffected = [
  ['/', 'main header h1'],
  ['/#/inbox', '.inbox-filters'],
  ['/#/settings', '[role="tabpanel"]'],
  ['/#/spaces', '[aria-label="空间概况"]'],
  ['/#/p/cadora/pm', '[data-message-id]'],
  ['/#/p/cadora/settings', '[role="tabpanel"]'],
  ['/#/p/mist-tide/task/T-91021', 'main header h1'],
  ['/#/projects/new', '[data-testid="new-project-bar"]'],
  ['/#/p/cadora/setup', '[data-testid="setup-bar"]'],
  ['/#/proto/P-9?task=T-91022', '[data-testid="proto-bar"]'],
]
const projectViews = [
  ['/#/p/cadora/group', '[data-message-id]'],
  ['/#/p/cadora/group?tab=board', '.board-card-list'],
  ['/#/p/cadora/knowledge', 'main article'],
]

function tokenValues(css) {
  const tokens = new Map()
  for (const [, name, value] of css.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) {
    const values = tokens.get(name) ?? []
    values.push(value.trim())
    tokens.set(name, values)
  }
  return tokens
}

async function original(path) {
  const { stdout } = await readGit('git', ['show', `${baseline}:${path}`], { cwd: repo })
  return stdout
}

async function buildBaseline(directory) {
  const tokensFile = 'web/src/styles/tokens.css'
  const currentTokens = tokenValues(readFileSync(join(repo, tokensFile), 'utf8'))
  for (const [name, values] of tokenValues(await original(tokensFile))) {
    assert.deepEqual(currentTokens.get(name), values, `已有 token ${name} 的取值`)
  }
  // Replay the pre-task header and project view in the integrated application.
  // Both builds share the same dev features, mock fixtures and route definitions.
  const files = [
    'web/src/components/layout/mobile-page-header.tsx',
    'web/src/pages/group.tsx',
    tokensFile,
  ]
  const sources = new Map(await Promise.all(files.map(async file => [join(repo, file), await original(file)])))
  const web = join(repo, 'web')
  const stylesheet = join(web, 'src/index.css')
  // Baseline-only utility removed from the working tree by T-669.
  sources.set(stylesheet, `${readFileSync(stylesheet, 'utf8')}\n@source inline("-ms-3");`)
  const cwd = process.cwd()
  try {
    process.chdir(web)
    process.env.VITE_DATA = 'mock'
    await build({
      root: web,
      configFile: join(web, 'vite.config.ts'),
      build: { outDir: directory, reportCompressedSize: false },
      plugins: [{ name: 't669-before', enforce: 'pre', load: id => sources.get(id) }],
    })
  } finally {
    process.chdir(cwd)
  }
}

async function open(page, url, ready) {
  await page.goto('about:blank')
  await page.goto(url)
  await expect(page.locator(ready).first()).toBeVisible()
  await page.addStyleTag({
    content: '*, *::before, *::after { animation: none !important; transition: none !important; }',
  })
  await page.evaluate(async () => {
    // Let measurements driven by ResizeObserver settle with the loaded fonts.
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

async function visibleLayout(page) {
  return page.evaluate(() => {
    function elementPath(element) {
      const path = []
      for (let node = element; node && node !== document.body; node = node.parentElement) {
        const index = Array.prototype.indexOf.call(node.parentElement.children, node) + 1
        path.unshift(`${node.localName}:nth-child(${index})`)
      }
      return path.join(' > ')
    }

    return Object.fromEntries([...document.body.querySelectorAll('*')].flatMap(element => {
      const { x, y, width, height, right, bottom } = element.getBoundingClientRect()
      if (!width || !height || right <= 0 || bottom <= 0 || x >= innerWidth || y >= innerHeight ||
          !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return []
      const computed = getComputedStyle(element)
      const style = [...computed].map(property =>
        `${property}: ${computed.getPropertyValue(property).replaceAll(location.origin, '')}`,
      ).join('\n')
      return [[elementPath(element), { box: [x, y, width, height], style }]]
    }))
  })
}

function compare(before, after, label) {
  const differences = []
  const paths = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const path of paths) {
    const a = before[path]
    const b = after[path]
    if (!a || !b) {
      differences.push(`${path} ${a ? '在当前预览中不可见' : '在基线预览中不可见'}`)
      continue
    }
    if (a.box.some((value, index) => value !== b.box[index])) {
      differences.push(`${path} [x,y,w,h] ${a.box} → ${b.box}`)
    }
    if (a.style !== b.style) {
      const oldProperties = a.style.split('\n')
      const newProperties = b.style.split('\n')
      oldProperties.forEach((property, index) => {
        if (property !== newProperties[index]) differences.push(`${path} ${property} → ${newProperties[index]}`)
      })
    }
  }
  return differences.slice(0, 20).map(difference => `${label} ${difference}`)
}

const directory = mkdtempSync(join(tmpdir(), 't669-baseline-'))
let browser
try {
  await buildBaseline(directory)
  browser = await chromium.launch()
  for (const width of [...mobileWidths, ...desktopWidths]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      hasTouch: mobileWidths.includes(width),
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    try {
      await context.route(`${localBaseline}/**`, route => {
        const path = new URL(route.request().url()).pathname
        const file = path === '/' ? 'index.html' : path === '/api/space/usage' ? 'api/space/usage.json' : path.slice(1)
        const target = join(directory, file)
        return existsSync(target) ? route.fulfill({ path: target }) : route.fulfill({ status: 404 })
      })
      const oldPage = await context.newPage()
      const newPage = await context.newPage()
      for (const page of [oldPage, newPage]) {
        await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
      }
      for (const [path, ready] of [...unaffected, ...(desktopWidths.includes(width) ? projectViews : [])]) {
        await Promise.all([
          open(oldPage, new URL(path, localBaseline).href, ready),
          open(newPage, new URL(path, preview).href, ready),
        ])
        await expect.poll(async () => {
          const [before, after] = await Promise.all([visibleLayout(oldPage), visibleLayout(newPage)])
          return compare(before, after, `${width}px ${path}`)
        }, { timeout: 10000, message: `${width}px ${path} 与改动前的布局不同` }).toEqual([])
      }
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  rmSync(directory, { recursive: true, force: true })
}
