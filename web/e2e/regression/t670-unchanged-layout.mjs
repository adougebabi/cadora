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
// Replay only the files changed by T-670 from the integrated dev parent.
const baseline = '21cdbe42ea3a79e1929ac307d4bad35d9b1152e4'
const git = promisify(execFile)
const date = new Date('2026-12-22T12:00:00Z')
const projectRoutes = new Set(['/#/p/cadora/group', '/#/p/cadora/group?tab=board', '/#/p/cadora/knowledge'])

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

// Both builds get the same in-repository mock seed and the same frozen clock.
// Capture the read responses before any mock simulation or route can mutate them.
const fixedReads = `
const fixedTasks = new Map(db.projects.map(project => [
  project.id, structuredClone(db.tasks.filter(task => task.projectId === project.id).map(withGate)),
]))
const fixedMessages = new Map()
for (const message of structuredClone(db.messages)) {
  if (!fixedMessages.has(message.conversationId)) fixedMessages.set(message.conversationId, [])
  fixedMessages.get(message.conversationId).push(message)
}
for (const messages of fixedMessages.values()) messages.sort((a, b) => a.at - b.at)
const fixedKnowledge = structuredClone(db.knowledge)
const fixedBots = new Map(db.projects.map(project => [
  project.id, structuredClone(db.bots.filter(bot => bot.projectId === project.id).map(withMockBinding)),
]))
api.tasks = async id => structuredClone(fixedTasks.get(id) ?? [])
api.messages = async id => structuredClone(fixedMessages.get(id) ?? [])
api.knowledge = async id => structuredClone(fixedKnowledge[id] ?? null)
api.subscribe = (_, onLive) => { onLive?.(true); return () => {} }
export function seedLayoutQueries(client) {
  for (const project of db.projects) {
    client.setQueryData(['project', project.id], structuredClone(project))
    client.setQueryData(['bots', project.id], structuredClone(fixedBots.get(project.id)))
    client.setQueryData(['tasks', project.id], structuredClone(fixedTasks.get(project.id)))
    client.setQueryData(['knowledge', project.id], structuredClone(fixedKnowledge[project.id] ?? null))
  }
  for (const [id, messages] of fixedMessages) client.setQueryData(['messages', id], structuredClone(messages))
}
`

async function buildVariants(directory) {
  const files = ['src/components/layout/group-bar.tsx', 'src/pages/group.tsx']
  const sources = new Map(await Promise.all(files.map(async file => {
    const { stdout } = await git('git', ['show', `${baseline}:web/${file}`], { cwd: web })
    return [file, stdout]
  })))
  const cwd = process.cwd()
  process.chdir(web)
  process.env.VITE_DATA = 'mock'
  try {
    for (const variant of ['baseline', 'current']) {
      await build({
        logLevel: 'error',
        build: { outDir: join(directory, variant), reportCompressedSize: false },
        plugins: [{
          name: 't670-fixed-layout-fixtures',
          enforce: 'pre',
          load: id => variant === 'baseline' ? sources.get(relative(web, id)) : undefined,
          transform(code, id) {
            const file = relative(web, id)
            if (file === 'src/mock/api.ts') {
              const respond = 'await wait(250)\n  return structuredClone(value)'
              assert.ok(code.includes(respond), 'Expected the mock read adapter')
              return code.replace(respond, 'return structuredClone(value)') + fixedReads
            }
            if (file === 'src/main.tsx') {
              const start = 'installChunkRecovery(() =>'
              assert.ok(code.includes(start), 'Expected the query client before startup')
              return "import { seedLayoutQueries } from '@/mock/api'\n" +
                code.replace(start, 'seedLayoutQueries(queryClient)\n' +
                  'Object.defineProperty(window, "t670Fetching", { value: () => queryClient.isFetching() })\n\n' + start)
            }
          },
        }],
      })
    }
  } finally {
    process.chdir(cwd)
  }
}

async function open(page, variant, path, ready) {
  await page.goto(new URL(path, `http://${variant}.t670.test`).href, { waitUntil: 'domcontentloaded' })
  await page.locator(ready).first().waitFor({ state: 'attached' })
  await expect.poll(() => page.evaluate(() => window.t670Fetching())).toBe(0)
  await expect(page.locator('main [aria-busy="true"]:has([data-slot="skeleton"]):visible')).toHaveCount(0)
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' })
}

async function snapshot(page, projectView) {
  const bytes = await page.evaluate(async project => {
    await document.fonts.ready
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await paint()
    const stylesByElement = new Map()
    function computedStyle(element) {
      if (!stylesByElement.has(element)) stylesByElement.set(element, getComputedStyle(element))
      return stylesByElement.get(element)
    }
    const navigationBar = 'header + [data-sub-header-bar]:has([aria-label="项目导航"])'
    const visible = [...document.body.querySelectorAll('*')].filter(element => {
      if (project && element.closest(navigationBar)) return false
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
        const siblings = [...node.parentElement.children].filter(sibling => !project || !sibling.matches(navigationBar))
        path.unshift(`${node.localName}:${siblings.indexOf(node)}`)
      }
      const { x, y, width, height } = element.getBoundingClientRect()
      const computed = computedStyle(element)
      const typed = element.computedStyleMap()
      // Custom properties are inputs. Their effects are captured in the resolved CSS properties.
      const properties = [...computed].filter(property => !property.startsWith('--')).sort()
      const style = JSON.stringify(properties.map(property => {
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
  }, projectView)
  const { elements, styles } = JSON.parse(gunzipSync(Buffer.from(bytes, 'base64')))
  return new Map(elements.map(([path, box, style]) => [path, { box, style: styles[style] }]))
}
function compare(before, after, projectView) {
  const differences = []
  const coordinates = projectView ? [0, 2] : [0, 1, 2, 3]
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const expected = before.get(key)
    const actual = after.get(key)
    if (!expected || !actual) {
      differences.push(`${key}: visibility ${!!expected} → ${!!actual}`)
      continue
    }
    if (coordinates.some(coordinate => expected.box[coordinate] !== actual.box[coordinate])) {
      differences.push(`${key}: geometry ${expected.box} → ${actual.box}`)
    }
    if (expected.style !== actual.style) {
      const previous = new Map(JSON.parse(expected.style))
      const next = new Map(JSON.parse(actual.style))
      const properties = [...new Set([...previous.keys(), ...next.keys()])]
        .filter(property => previous.get(property) !== next.get(property))
      differences.push(`${key}: ${properties.map(property =>
        `${property} ${previous.get(property)} → ${next.get(property)}`).join(', ')}`)
    }
  }
  return differences
}

const directory = await mkdtemp(join(tmpdir(), 't670-layout-'))
let browser
try {
  await buildVariants(directory)
  browser = await chromium.launch()
  const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  await context.route(/^http:\/\/(baseline|current)\.t670\.test\//, route => {
    const { hostname, pathname } = new URL(route.request().url())
    const file = join(directory, hostname.split('.')[0],
      pathname === '/' ? 'index.html' : pathname === '/api/space/usage' ? 'api/space/usage.json' : pathname)
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
  })
  const page = await context.newPage()
  await page.clock.setFixedTime(date)
  for (const width of [390, 500, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    for (const [path, ready] of routes) {
      const projectView = projectRoutes.has(path)
      await open(page, 'baseline', path, ready)
      const before = await snapshot(page, projectView)
      assert.ok(before.size > 0, `${width}px ${path}: baseline must render visible elements`)
      await open(page, 'current', path, ready)
      await expect.poll(async () => compare(before, await snapshot(page, projectView), projectView),
        { timeout: 10_000 }).toEqual([]).catch(cause => {
        throw new Error(`${width}px ${path} 与固定数据基线有差异`, { cause })
      })
    }
    console.log(`T-670 C3 ${width}px: ${routes.length} routes matched the fixed-data baseline`)
  }
} finally {
  await browser?.close()
  await rm(directory, { recursive: true, force: true })
}
