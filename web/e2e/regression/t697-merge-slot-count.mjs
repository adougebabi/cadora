// cadora: T-697 C1
// cadora: T-697 C2
// cadora: T-697 C3
// cadora: T-697 C4
// Bot 槽位标题只数非合并运行；合并运行只算在合并槽位那一项。场景由 mock 的 hash 参数 t697-slots 注入
// （web/src/mock/t697-slots-fixture.ts），不拦截接口。C4：其余页面与改动前基线（dev 合并基点）逐项相等。
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium, expect } from '@playwright/test'

const base = new URL(process.argv[2]).href.replace(/\/$/, '')
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const evidence = process.env.CADORA_EVIDENCE_DIR || tmpdir()
const run = promisify(execFile)
// dev 上 T-697 改动之前的合并基点（已含 T-695 的合并槽位），作为 C4 的基线。
const baseline = '1c63d0290e90c450bf320910cf7f4678f3f91775'
const require = createRequire(import.meta.url)

async function launchBrowser() {
  const launch = require(join(repo, 'internal/space/browser.cjs'))
  try {
    return await launch()
  } catch (error) {
    // 空间之外（没有 browser.json）启动器找不到 Playwright 时，退回 web 自带的同版本 Chromium。
    console.log(`browser.cjs 未能启动（${error.message}），改用 @playwright/test 的 chromium`)
    return chromium.launch()
  }
}

// 每个场景：普通运行数（标题应显示）与琥珀演示节点那一行合并槽位的占用、排队；排队数与默认数据（1/1、排队 2）不同，
// 用来确认场景已生效，再断言标题。
const scenarios = {
  mixed: { title: 2, usage: '1/1', queued: 3 },
  'merge-only': { title: 0, usage: '1/1', queued: 1 },
  'ordinary-only': { title: 2, usage: '0/1', queued: 0 },
}

async function describe(page) {
  return page.evaluate(() => [...document.querySelectorAll('[aria-label*="槽位"]')]
    .map(e => `${e.getAttribute('aria-label')}: ${e.textContent.replace(/\s+/g, ' ').trim()}`).join('\n  '))
}

async function openScenario(page, name, width) {
  const want = scenarios[name]
  const started = Date.now()
  await page.goto(`${base}/#/p/mist-tide/group?tab=board&t697-slots=${name}`)
  const merge = page.getByRole('group', { name: '合并槽位', exact: true })
  const amber = merge.locator(':scope > div').filter({ hasText: '琥珀演示节点' })
  try {
    await expect(amber).toContainText(`占用 ${want.usage}`, { timeout: 15_000 })
    await expect(amber).toContainText(`排队合并 ${want.queued}`, { timeout: 5_000 })
  } catch (error) {
    throw new Error(`${width}px ${name}：等了 ${Date.now() - started}ms 场景仍未生效（在等合并槽位「琥珀演示节点 占用 ${want.usage} · 排队合并 ${want.queued}」）。页面上的槽位元素：\n  ${await describe(page)}\n${error.message}`)
  }
  // 两端的槽位区都是「Bot 槽位」区块，标题按钮里写「运行中 N · 排队 M」。
  const summary = page.getByRole('region', { name: 'Bot 槽位', exact: true }).getByRole('button', { name: /Bot 槽位/ })
  const text = () => summary.textContent({ timeout: 5_000 })
  try {
    await expect.poll(async () => (await text())?.match(/运行中 (\S+)/)?.[1], { timeout: 5_000 }).toBe(String(want.title))
  } catch (error) {
    throw new Error(`${width}px ${name}：Bot 槽位标题应为「运行中 ${want.title}」，实际「${await text()}」\n${error.message}`)
  }
  return { merge, summary }
}

const failures = []
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    for (const name of Object.keys(scenarios)) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 }, hasTouch: width < 768 })
      try {
        const { merge, summary } = await openScenario(page, name, width)
        if (name === 'mixed') {
          const boxes = await Promise.all([summary.boundingBox(), merge.boundingBox()])
          const x = Math.min(...boxes.map(b => b.x))
          const y = Math.min(...boxes.map(b => b.y))
          const right = Math.max(...boxes.map(b => b.x + b.width))
          const bottom = Math.max(...boxes.map(b => b.y + b.height))
          await page.screenshot({ path: join(evidence, `t697-slots-mixed-${width}.png`), clip: { x: Math.max(0, x - 8), y: Math.max(0, y - 8), width: right - x + 16, height: bottom - y + 16 } })
        }
        console.log(`ok ${width}px ${name}`)
      } catch (error) {
        failures.push(error.message)
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}

// ---- C4：收件箱、群聊、PM 私聊、任务详情在六档宽度下与基线逐项相等 ----
const widths = [375, 390, 768, 1024, 1280, 1440]
const pages = [
  ['收件箱', '/#/inbox', 'main article, [data-testid="inbox-empty"]'],
  ['群聊', '/#/p/cadora/group', '#group-chat-scroll [data-message-id]'],
  ['PM 私聊', '/#/p/cadora/pm', '[data-message-id]'],
  ['任务详情', '/#/p/mist-tide/task/T-91021', 'main header h1'],
]

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function startBaseline(directory) {
  const archive = join(directory, 'baseline.tar')
  await run('git', ['archive', '--output', archive, baseline, 'web'], { cwd: repo })
  await run('tar', ['-xf', archive, '-C', directory])
  const web = join(directory, 'web')
  await symlink(join(repo, 'web/node_modules'), join(web, 'node_modules'), 'dir')
  const vite = join(web, 'node_modules/vite/bin/vite.js')
  await run(process.execPath, [vite, 'build'], { cwd: web, env: { ...process.env, VITE_DATA: 'mock' }, maxBuffer: 64 << 20 })
  const port = await freePort()
  const server = spawn(process.execPath, [vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'ignore' })
  const origin = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 30_000
  for (;;) {
    try {
      if ((await fetch(origin)).ok) break
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error(`基线预览 ${origin} 30 秒内没有就绪`)
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  return { origin, server }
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

function snapshot() {
  document.getAnimations().forEach(animation => animation.cancel())
  const styles = new Map()
  const visible = []
  for (const element of document.querySelectorAll('html, body, body *')) {
    const { x, y, width, height } = element.getBoundingClientRect()
    if (!(width > 0 && height > 0) || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    if (x + width <= 0 || y + height <= 0 || x >= innerWidth || y >= innerHeight) continue
    const path = []
    for (let node = element; node.parentElement; node = node.parentElement) {
      path.unshift(`${node.localName}:nth-child(${Array.prototype.indexOf.call(node.parentElement.children, node) + 1})`)
    }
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
  const previous = new Map(original.visible.map(e => [e.element, e]))
  const next = new Map(current.visible.map(e => [e.element, e]))
  const differences = []
  for (const path of new Set([...previous.keys(), ...next.keys()])) {
    const before = previous.get(path)
    const after = next.get(path)
    if (!before || !after) {
      differences.push(`${path} · 可见区域 ${before ? JSON.stringify(before.box) : '不可见'} → ${after ? JSON.stringify(after.box) : '不可见'}`)
      continue
    }
    for (const [key, value] of Object.entries(before.box)) {
      if (after.box[key] !== value) differences.push(`${path} · ${key} ${value} → ${after.box[key]}`)
    }
    const beforeStyle = original.styles[before.style]
    const afterStyle = current.styles[after.style]
    if (beforeStyle === afterStyle) continue
    const a = new Map(JSON.parse(beforeStyle))
    const b = new Map(JSON.parse(afterStyle))
    for (const property of new Set([...a.keys(), ...b.keys()])) {
      if (a.get(property) !== b.get(property)) differences.push(`${path} · ${property} ${a.get(property) ?? '缺失'} → ${b.get(property) ?? '缺失'}`)
    }
  }
  return differences
}

async function comparePage(before, after) {
  // Keep the last fully measured result: a poll cut off mid-measurement must not hide it.
  let measured
  try {
    await expect.poll(async () => {
      const [original, current] = await Promise.all([before.evaluate(snapshot), after.evaluate(snapshot)])
      if (!original.visible.length || !current.visible.length) throw new Error('未取得可见元素')
      measured = compare(original, current)
      return measured.length
    }, { timeout: 60_000, intervals: [500, 2_000] }).toBe(0)
  } catch (error) {
    if (!measured?.length) throw error
  }
  return measured
}

const directory = await mkdtemp(join(tmpdir(), 't697-baseline-'))
let baselineServer
let guardBrowser
try {
  const { origin, server } = await startBaseline(directory)
  baselineServer = server
  guardBrowser = await launchBrowser()
  for (const width of widths) {
    const options = { viewport: { width, height: 844 }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block' }
    const before = await guardBrowser.newPage(options)
    const after = await guardBrowser.newPage(options)
    try {
      for (const page of [before, after]) await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
      for (const [name, path, ready] of pages) {
        const label = `C4 ${width}px ${name} ${path}`
        try {
          const results = await Promise.allSettled([open(before, origin + path, ready), open(after, base + path, ready)])
          for (const [index, result] of results.entries()) {
            if (result.status === 'rejected') throw new Error(`${index === 0 ? '基线' : '当前预览'}未就绪（等 ${ready}）：${result.reason.message}`)
          }
          const changes = await comparePage(before, after)
          if (changes.length) failures.push(`${label} 与基线 ${baseline.slice(0, 8)} 有 ${changes.length} 处差异\n  ${changes.slice(0, 40).join('\n  ')}`)
          else console.log(`ok ${label}`)
        } catch (error) {
          failures.push(`${label} 未完成：${error.message}`)
        }
      }
    } finally {
      await Promise.all([before.close(), after.close()])
    }
  }
} catch (error) {
  failures.push(`C4 基线比较未完成：${error.message}`)
} finally {
  await guardBrowser?.close()
  baselineServer?.kill()
  await rm(directory, { recursive: true, force: true })
}

if (failures.length) {
  console.error(failures.join('\n\n'))
  process.exit(1)
}
console.log('ok t697-merge-slot-count')
