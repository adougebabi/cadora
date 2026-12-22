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
const baseline = '08faf5bda26f442c1d013c461e560c77d0301135'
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
  // Use the integrated dev parent so the board, shared CSS and mock data belong to the same version.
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

async function open(page, origin, path, ready = 'main') {
  await page.goto('about:blank')
  await page.goto(origin + path)
  await expect(page.locator(ready).first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('main [data-slot="skeleton"]:visible')).toHaveCount(0)
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

async function snapshot(root, relative) {
  document.getAnimations().forEach(animation => animation.cancel())
  const elements = [root, ...root.querySelectorAll('*')].filter(element => {
    const { width, height } = element.getBoundingClientRect()
    return width > 0 && height > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  })
  // The observer accounts for clipping by scroll containers as well as the viewport.
  const inView = relative || await new Promise(resolve => {
    const intersecting = new Set()
    const pending = new Set(elements)
    if (!pending.size) { resolve(intersecting); return }
    const observer = new IntersectionObserver(entries => {
      for (const { target, intersectionRect } of entries) {
        if (intersectionRect.width > 0 && intersectionRect.height > 0) intersecting.add(target)
        pending.delete(target)
      }
      if (!pending.size) {
        observer.disconnect()
        resolve(intersecting)
      }
    })
    for (const element of elements) observer.observe(element)
  })
  const offset = relative ? root.getBoundingClientRect() : { x: 0, y: 0 }
  const styles = new Map()
  const visible = []

  function pathOf(element) {
    const path = []
    for (let node = element; node !== root; node = node.parentElement) {
      const index = Array.prototype.indexOf.call(node.parentElement.children, node)
      path.unshift(`${node.localName}[${index}]`)
    }
    return [root.localName, ...path].join(' > ')
  }

  for (const element of elements) {
    if (!relative && !inView.has(element)) continue
    const rect = element.getBoundingClientRect()

    const computed = getComputedStyle(element)
    const style = JSON.stringify([...computed].sort().map(property => [
      property, computed.getPropertyValue(property).replaceAll(location.origin, ''),
    ]))
    if (!styles.has(style)) styles.set(style, styles.size)
    visible.push({
      element: pathOf(element),
      box: [rect.x - offset.x, rect.y - offset.y, rect.width, rect.height],
      style: styles.get(style),
      ...(relative ? { text: element.textContent } : {}),
    })
  }
  return { visible, styles: [...styles.keys()] }
}

async function compare(before, after, relative, label) {
  await expect.poll(async () => {
    const [original, current] = await Promise.all([
      before.evaluate(snapshot, relative),
      after.evaluate(snapshot, relative),
    ])
    assert.ok(original.visible.length, `${label} 基线没有可见元素`)
    const oldElements = new Map(original.visible.map(element => [element.element, element]))
    const newElements = new Map(current.visible.map(element => [element.element, element]))
    const differences = []
    for (const path of new Set([...oldElements.keys(), ...newElements.keys()])) {
      const old = oldElements.get(path)
      const next = newElements.get(path)
      if (!old || !next) {
        differences.push(`${path}: ${old ? '改动后不可见' : '改动后可见'}`)
        continue
      }
      if (old.box.some((value, index) => value !== next.box[index])) {
        differences.push(`${path}: 几何 [${old.box}] → [${next.box}]`)
      }
      if (old.text !== next.text) differences.push(`${path}: 槽位文字 ${old.text} → ${next.text}`)
      const oldStyle = original.styles[old.style]
      const newStyle = current.styles[next.style]
      if (oldStyle !== newStyle) {
        const oldProperties = new Map(JSON.parse(oldStyle))
        for (const [property, value] of JSON.parse(newStyle)) {
          if (oldProperties.get(property) !== value) {
            differences.push(`${path}: ${property} ${oldProperties.get(property)} → ${value}`)
          }
          oldProperties.delete(property)
        }
        for (const [property, value] of oldProperties) differences.push(`${path}: ${property} ${value} → 缺失`)
      }
      if (differences.length >= 8) break
    }
    return differences.slice(0, 8)
  }, { message: label, timeout: 10_000 }).toEqual([])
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
      for (const page of [before, after]) await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
      for (const [path, ready] of unaffected) {
        await Promise.all([open(before, baselineOrigin, path, ready), open(after, base, path, ready)])
        await compare(before.locator('body'), after.locator('body'), false, `${width}px ${path}`)
      }
      for (const [path, name] of [[board, 'Bot 槽位详情'], ['/#/spaces', '雾汐标本馆 · Bot 槽位']]) {
        const namePrefix = path === board ? /^Bot 槽位/ : /^雾汐标本馆/
        const pages = [before, after]
        await Promise.all([open(before, baselineOrigin, path), open(after, base, path)])
        const summaries = pages.map(page => page.getByRole('region', { name: 'Bot 槽位', exact: true })
          .filter({ has: page.getByRole('button', { name: namePrefix }) }))
        const triggers = summaries.map(panel => panel.getByRole('button', { name: namePrefix }))
        await Promise.all(triggers.map(trigger => expect(trigger).toContainText(/运行中 \d+/)))
        await compare(...summaries, path !== board, `${width}px ${path} Bot 槽位摘要`)

        const details = pages.map(page => page.getByRole('dialog', { name, exact: true }))
        await Promise.all(triggers.map(async (trigger, index) => {
          await trigger.click()
          await expect(details[index].getByText('页帆 Bot', { exact: true })).toBeVisible()
        }))
        await compare(...details.map(detail => detail.getByRole('list')), true, `${width}px ${path} Bot 槽位明细`)
      }
    } finally {
      await Promise.all([before.close(), after.close()])
    }
  }
  console.log('ok t695-unchanged-layout')
} finally {
  await browser?.close()
  await rm(directory, { recursive: true, force: true })
}
