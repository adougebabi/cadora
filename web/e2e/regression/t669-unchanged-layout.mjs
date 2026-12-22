// cadora: T-669 C3
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const baseline = '3430ea4c3351569817d4ed994144ff87cd6888b0'
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const preview = new URL(process.argv[2])
const localBaseline = 'http://t669-baseline.test'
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
  ['/#/p/cadora/knowledge', 'main h2'],
]

function tokenValues(file) {
  const tokens = new Map()
  for (const [, name, value] of readFileSync(file, 'utf8').matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) {
    const values = tokens.get(name) ?? []
    values.push(value.trim())
    tokens.set(name, values)
  }
  return tokens
}

function buildBaseline(directory) {
  const archive = join(directory, 'web.tar')
  execFileSync('git', ['archive', '--output', archive, baseline, 'web'], { cwd: repo, stdio: 'inherit' })
  execFileSync('tar', ['-xf', archive, '-C', directory], { stdio: 'inherit' })
  const web = join(directory, 'web')
  const tokensFile = 'web/src/styles/tokens.css'
  const currentTokens = tokenValues(join(repo, tokensFile))
  for (const [name, values] of tokenValues(join(directory, tokensFile))) {
    assert.deepEqual(currentTokens.get(name), values, `已有 token ${name} 的取值`)
  }
  const modules = join(repo, 'web', 'node_modules')
  symlinkSync(modules, join(web, 'node_modules'), 'dir')
  execFileSync(process.execPath, [join(modules, 'vite/bin/vite.js'), 'build'], {
    cwd: web,
    env: { ...process.env, VITE_DATA: 'mock' },
    stdio: 'inherit',
  })
  return join(web, 'dist')
}

async function open(page, url, ready) {
  await page.goto('about:blank')
  await page.goto(url)
  await expect(page.locator(ready).first()).toBeVisible()
  await page.addStyleTag({
    content: '*, *::before, *::after { animation: none !important; transition: none !important; }',
  })
  await page.evaluate(() => document.fonts.ready)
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
      const style = Object.fromEntries([...computed].map(property => [
        property,
        computed.getPropertyValue(property).replaceAll(location.origin, ''),
      ]))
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
    for (const property of Object.keys(a.style)) {
      if (a.style[property] !== b.style[property]) {
        differences.push(`${path} ${property} ${a.style[property]} → ${b.style[property]}`)
      }
    }
  }
  assert.equal(differences.length, 0, `${label}\n${differences.slice(0, 20).join('\n')}`)
}

const directory = mkdtempSync(join(tmpdir(), 't669-baseline-'))
let browser
try {
  const dist = buildBaseline(directory)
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
        return route.fulfill({ path: join(dist, file) })
      })
      const oldPage = await context.newPage()
      const newPage = await context.newPage()
      for (const [path, ready] of [...unaffected, ...(desktopWidths.includes(width) ? projectViews : [])]) {
        await Promise.all([
          open(oldPage, new URL(path, localBaseline).href, ready),
          open(newPage, new URL(path, preview).href, ready),
        ])
        await expect(async () => {
          const [before, after] = await Promise.all([visibleLayout(oldPage), visibleLayout(newPage)])
          compare(before, after, `${width}px ${path}`)
        }).toPass({ timeout: 2500 })
      }
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  rmSync(directory, { recursive: true, force: true })
}
