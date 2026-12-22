// cadora: T-695 C6
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium, expect } from '@playwright/test'

const base = new URL(process.argv[2]).href.replace(/\/$/, '')
const repo = fileURLToPath(new URL('../../../', import.meta.url))
// This is the dev revision used for the integrated T-695 acceptance baseline.
const baseline = '08faf5bda26f442c1d013c461e560c77d0301135'
const baselineOrigin = 'http://t695-baseline.test'
const run = promisify(execFile)
const widths = [375, 390, 768, 1024, 1280, 1440]
const pages = [
  ['收件箱', '/#/inbox', 'main article, [data-testid="inbox-empty"]'],
  ['群聊', '/#/p/cadora/group', '#group-chat-scroll [data-message-id]'],
  ['任务详情', '/#/p/mist-tide/task/T-91021', 'main header h1'],
]

async function buildBaseline(directory) {
  const archive = join(directory, 'baseline.tar')
  await run('git', ['archive', '--output', archive, baseline, 'web'], { cwd: repo })
  await run('tar', ['-xf', archive, '-C', directory])
  const web = join(directory, 'web')
  await symlink(join(repo, 'web/node_modules'), join(web, 'node_modules'), 'dir')
  await run(process.execPath, [join(web, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: web,
    env: { ...process.env, VITE_DATA: 'mock' },
  })
  return join(web, 'dist')
}

async function open(page, url, ready) {
  await page.goto('about:blank')
  await page.goto(url, { timeout: 15_000 })
  await expect(page.locator(ready).first()).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('main [data-slot="skeleton"]:visible')).toHaveCount(0)
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

async function snapshot() {
  document.getAnimations().forEach(animation => animation.cancel())
  const elements = [...document.querySelectorAll('html, body, body *')].filter(element => {
    const { width, height } = element.getBoundingClientRect()
    return width > 0 && height > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  })
  const inView = await new Promise(resolve => {
    const intersecting = new Set()
    if (!elements.length) {
      resolve(intersecting)
      return
    }
    const pending = new Set(elements)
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

  const styles = new Map()
  const visible = []
  for (const element of elements) {
    if (!inView.has(element) || !element.isConnected) continue
    const path = []
    for (let node = element; node.parentElement; node = node.parentElement) {
      const position = Array.prototype.indexOf.call(node.parentElement.children, node) + 1
      path.unshift(`${node.localName}:nth-child(${position})`)
    }
    const { x, y, width, height } = element.getBoundingClientRect()
    const computed = getComputedStyle(element)
    const style = JSON.stringify([...computed].filter(property =>
      !property.startsWith('--') &&
      !/^(cursor$|pointer-events$|touch-action$|user-select$|scroll-(margin|padding)(-|$))/.test(property),
    ).sort().map(property => [property, computed.getPropertyValue(property).replaceAll(location.origin, '')]))
    if (!styles.has(style)) styles.set(style, styles.size)
    visible.push({ element: ['html', ...path].join(' > '), box: { x, y, width, height }, style: styles.get(style) })
  }
  return { visible, styles: [...styles.keys()] }
}

function compare(original, current) {
  const previous = new Map(original.visible.map(element => [element.element, element]))
  const next = new Map(current.visible.map(element => [element.element, element]))
  const differences = []
  for (const path of new Set([...previous.keys(), ...next.keys()])) {
    const before = previous.get(path)
    const after = next.get(path)
    if (!before || !after) {
      const box = value => value ? JSON.stringify(value.box) : '不可见'
      differences.push(`${path} · 可见区域 ${box(before)} → ${box(after)}`)
      continue
    }
    for (const [coordinate, value] of Object.entries(before.box)) {
      if (after.box[coordinate] !== value) {
        differences.push(`${path} · ${coordinate} ${value} → ${after.box[coordinate]}`)
      }
    }
    const beforeStyle = original.styles[before.style]
    const afterStyle = current.styles[after.style]
    if (beforeStyle === afterStyle) continue
    const previousProperties = new Map(JSON.parse(beforeStyle))
    const nextProperties = new Map(JSON.parse(afterStyle))
    for (const property of new Set([...previousProperties.keys(), ...nextProperties.keys()])) {
      const previousValue = previousProperties.get(property)
      const nextValue = nextProperties.get(property)
      if (previousValue !== nextValue) {
        differences.push(`${path} · ${property} ${previousValue ?? '缺失'} → ${nextValue ?? '缺失'}`)
      }
    }
  }
  return differences
}

async function comparePage(before, after) {
  let differences
  try {
    await expect.poll(async () => {
      differences = undefined
      const [original, current] = await Promise.all([before.evaluate(snapshot), after.evaluate(snapshot)])
      if (!original.visible.length || !current.visible.length) throw new Error('未取得可见元素')
      differences = compare(original, current)
      return differences.length
    }, { timeout: 5_000 }).toBe(0)
  } catch (error) {
    // Keep the measured differences after the last render settles.
    if (!differences?.length) throw error
  }
  return differences
}

const directory = await mkdtemp(join(tmpdir(), 't695-baseline-'))
const differences = []
const incomplete = []
let browser
try {
  const dist = await buildBaseline(directory)
  browser = await chromium.launch()
  for (const width of widths) {
    const options = { viewport: { width, height: 844 }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block' }
    const before = await browser.newPage(options)
    const after = await browser.newPage(options)
    try {
      await before.route(`${baselineOrigin}/**`, route => {
        const { pathname } = new URL(route.request().url())
        const asset = pathname === '/api/space/usage' ? 'api/space/usage.json' : pathname.slice(1)
        const file = join(dist, asset || 'index.html')
        return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
      })
      for (const page of [before, after]) await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
      for (const [name, path, ready] of pages) {
        const label = `${width}px ${name} ${path}`
        try {
          const results = await Promise.allSettled([
            open(before, baselineOrigin + path, ready),
            open(after, base + path, ready),
          ])
          for (const [index, result] of results.entries()) {
            if (result.status === 'rejected') {
              throw new Error(`${index === 0 ? '基线' : '当前预览'}未就绪：${result.reason.message}`)
            }
          }
          const changes = await comparePage(before, after)
          if (changes.length) differences.push({ label, changes })
        } catch (error) {
          incomplete.push({ label, error })
        }
      }
    } finally {
      await Promise.all([before.close(), after.close()])
    }
  }

  for (const { label, changes } of differences) {
    console.error(`${label}\n  ${changes.join('\n  ')}`)
  }
  for (const { label, error } of incomplete) console.error(`${label} 未完成\n  ${error.message}`)
  console.log(`T-695 C6 · 基线 ${baseline} · ${widths.length * pages.length} 组 · ${differences.length} 组可见差异 · ${incomplete.length} 组未完成`)
  if (incomplete.length) process.exitCode = 2
  else if (differences.length) process.exitCode = 1
} finally {
  await browser?.close()
  await rm(directory, { recursive: true, force: true })
}
