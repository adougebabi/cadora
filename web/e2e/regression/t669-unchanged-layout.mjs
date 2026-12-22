// cadora: T-669 C3
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { chromium, expect } from '@playwright/test'
import { build } from 'vite'

const baseline = '3430ea4c3351569817d4ed994144ff87cd6888b0'
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const preview = new URL(process.argv[2])
const localBaseline = 'http://t669-baseline.test'
const readGit = promisify(execFile)
const pageTimeout = 45_000
const suiteTimeout = 540_000
const mobileWidths = [390, 500, 768]
const desktopWidths = [1024, 1280, 1440]
const unaffected = [
  ['/', 'main header h1'],
  ['/#/inbox', 'main article, [data-testid="inbox-empty"]'],
  ['/#/settings', '[role="tabpanel"]'],
  ['/#/spaces', 'main dl'],
  ['/#/p/cadora/pm', '[data-message-id]'],
  ['/#/p/cadora/settings', '[role="tabpanel"]'],
  ['/#/p/mist-tide/task/T-91021', 'main header h1'],
  ['/#/projects/new', '[data-testid="new-project-bar"]'],
  ['/#/p/cadora/setup', '[data-testid="setup-bar"]'],
  ['/#/proto/P-9?task=T-91022', '[data-testid="proto-bar"]'],
]
const projectViews = [
  ['/#/p/cadora/group', '[data-message-id]'],
  ['/#/p/cadora/group?tab=board', '[data-testid="kanban-board"]'],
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
  const scanDirectory = join(directory, 'sources')
  mkdirSync(scanDirectory)
  // Tailwind scans the original component files as well as the working tree.
  for (const [path, contents] of sources) {
    if (path.endsWith('.tsx')) writeFileSync(join(scanDirectory, basename(path)), contents)
  }
  const web = join(repo, 'web')
  const stylesheet = join(web, 'src/index.css')
  sources.set(stylesheet, `${readFileSync(stylesheet, 'utf8')}\n@source ${JSON.stringify(scanDirectory)};`)
  const dist = join(directory, 'dist')
  const cwd = process.cwd()
  try {
    process.chdir(web)
    process.env.VITE_DATA = 'mock'
    await build({
      root: web,
      configFile: join(web, 'vite.config.ts'),
      build: { outDir: dist, reportCompressedSize: false },
      plugins: [{ name: 't669-before', enforce: 'pre', load: id => sources.get(id) }],
    })
  } finally {
    process.chdir(cwd)
  }
  return dist
}

async function open(page, url, ready) {
  await page.goto('about:blank')
  await page.goto(url)
  await expect(page.locator(ready).first()).toBeVisible()
  await expect(page.locator('main [aria-busy="true"]:has([data-slot="skeleton"]):visible')).toHaveCount(0)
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
  const snapshot = await page.evaluate(async () => {
    function elementPath(element) {
      const path = []
      for (let node = element; node && node !== document.body; node = node.parentElement) {
        const index = Array.prototype.indexOf.call(node.parentElement.children, node) + 1
        path.unshift(`${node.localName}:nth-child(${index})`)
      }
      return path.join(' > ')
    }

    const candidates = [...document.body.querySelectorAll('*')].filter(element => {
      const { x, y, width, height, right, bottom } = element.getBoundingClientRect()
      return width > 0 && height > 0 && right > 0 && bottom > 0 && x < innerWidth && y < innerHeight &&
        element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    })
    // IntersectionObserver also accounts for clipping by scroll containers.
    const visible = await new Promise(resolve => {
      if (!candidates.length) {
        resolve(new Set())
        return
      }
      const pending = new Set(candidates)
      const intersecting = new Set()
      const observer = new IntersectionObserver(entries => {
        for (const { target, intersectionRect } of entries) {
          pending.delete(target)
          if (intersectionRect.width > 0 && intersectionRect.height > 0) intersecting.add(target)
        }
        if (pending.size === 0) {
          observer.disconnect()
          resolve(intersecting)
        }
      })
      for (const element of candidates) observer.observe(element)
    })

    const elements = []
    const styles = new Map()
    const origin = location.origin
    for (const element of candidates) {
      if (!visible.has(element) || !element.isConnected) continue
      const { x, y, width, height } = element.getBoundingClientRect()
      const computed = getComputedStyle(element)
      // CSSOM returns an empty cssText for computed styles. Read each value in
      // the renderer and canonicalize by name before interning identical styles.
      const declarations = []
      for (const property of [...computed].sort()) {
        const value = computed.getPropertyValue(property).trim()
        declarations.push([property, value.includes(origin) ? value.replaceAll(origin, '') : value])
      }
      const style = JSON.stringify(declarations)
      if (!styles.has(style)) styles.set(style, styles.size)
      elements.push([elementPath(element), { box: { x, y, width, height }, style: styles.get(style) }])
    }

    // Transfer one lossless payload. Keep the complete values for diagnostics.
    const stream = new Blob([JSON.stringify({ elements, styles: [...styles.keys()] })])
      .stream().pipeThrough(new CompressionStream('gzip'))
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
    }
    return btoa(binary)
  })
  const { elements, styles } = JSON.parse(gunzipSync(Buffer.from(snapshot, 'base64')))
  return Object.fromEntries(elements.map(([path, { box, style }]) => [path, { box, style: styles[style] }]))
}

function compare(before, after) {
  const differences = []
  const paths = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const path of paths) {
    const a = before[path]
    const b = after[path]
    if (!a || !b) {
      const beforeBox = a ? JSON.stringify(a.box) : '不可见'
      const afterBox = b ? JSON.stringify(b.box) : '不可见'
      differences.push(`${path}\n  几何 ${beforeBox} → ${afterBox}`)
      continue
    }
    const changes = []
    for (const [coordinate, value] of Object.entries(a.box)) {
      if (value !== b.box[coordinate]) changes.push(`几何 ${coordinate} ${value} → ${b.box[coordinate]}`)
    }
    if (a.style !== b.style) {
      const oldStyle = new Map(JSON.parse(a.style))
      const newStyle = new Map(JSON.parse(b.style))
      const properties = new Set([...oldStyle.keys(), ...newStyle.keys()])
      for (const property of [...properties].sort()) {
        const beforeValue = oldStyle.get(property)
        const afterValue = newStyle.get(property)
        if (beforeValue !== afterValue) {
          changes.push(`${property} ${beforeValue ?? '未定义'} → ${afterValue ?? '未定义'}`)
        }
      }
    }
    if (changes.length) differences.push(`${path}\n  ${changes.join('\n  ')}`)
  }
  return differences
}

await test('T-669 C3 layout matches the pre-task baseline', { timeout: suiteTimeout }, async ({ signal }) => {
  const directory = mkdtempSync(join(tmpdir(), 't669-baseline-'))
  let browser
  try {
    const dist = await buildBaseline(directory)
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
          const target = join(dist, file)
          return existsSync(target) ? route.fulfill({ path: target }) : route.fulfill({ status: 404 })
        })
        const oldPage = await context.newPage()
        const newPage = await context.newPage()
        for (const page of [oldPage, newPage]) {
          await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
        }
        for (const [path, ready] of [...unaffected, ...(desktopWidths.includes(width) ? projectViews : [])]) {
          signal.throwIfAborted()
          const label = `${width}px ${path}`
          try {
            await Promise.all([
              open(oldPage, new URL(path, localBaseline).href, ready),
              open(newPage, new URL(path, preview).href, ready),
            ])
          } catch (cause) {
            throw new Error(`${label} 未完成页面就绪检查（${ready}）`, { cause })
          }
          let differences
          let sampledElements = 0
          try {
            await expect.poll(async () => {
              const [before, after] = await Promise.all([visibleLayout(oldPage), visibleLayout(newPage)])
              sampledElements = Math.max(Object.keys(before).length, Object.keys(after).length)
              assert.ok(sampledElements > 0, '必须采集到可见元素')
              differences = compare(before, after)
              return differences.length
            }, { timeout: pageTimeout, intervals: [250, 500, 1_000] }).toBe(0)
          } catch (cause) {
            if (differences?.length) {
              assert.fail(`${label} 有 ${differences.length} 个元素与基线不同\n${differences.join('\n')}`)
            }
            throw new Error(`${label} 未完成几何和计算样式比对，最近采集 ${sampledElements} 个元素（就绪选择器 ${ready}）`, { cause })
          }
        }
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
