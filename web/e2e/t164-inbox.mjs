// From web/ run pnpm build && node e2e/t164-inbox.mjs ../artifacts/T-164
// Use Go's real Inbox responses before and after the wait action.
import { chromium, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const out = resolve(process.argv[2] ?? '../artifacts/T-164')
await mkdir(out, { recursive: true })
const fixture = join(await mkdtemp(join(tmpdir(), 'T-164-')), 'inbox.json')
execFileSync('go', ['test', '-count=1', '../internal/store', '-run', '^TestBlockedInbox$'], {
  env: { ...process.env, T164_INBOX_FIXTURE: fixture }, stdio: 'inherit',
})
const { tasks, before, after } = JSON.parse(await readFile(fixture, 'utf8'))
const project = { id: 'demo', name: 'Cadora', settings: {} }
const origin = 'http://cadora.test'
const offline = !!process.env.CADORA_SINGLE_PROCESS

for (const width of [375, 390, 768]) {
  const browser = await chromium.launch({ args: offline ? ['--single-process', '--no-zygote', '--disable-gpu'] : [] })
  try {
    const height = width === 390 ? 844 : 1200
    const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    let inbox = before
    await page.route(origin + '/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname)
      if (!path.startsWith('/api/')) return route.fulfill({ path: join('dist', path === '/' ? 'index.html' : path) })
      const key = path.slice('/api/v1'.length)
      if (key === '/inbox/quota:sp:Antigravity/dismiss' && route.request().method() === 'POST') {
        inbox = after
        return route.fulfill({ json: { ok: true } })
      }
      if (key === '/events') return route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' })
      if (key.endsWith('/verification')) return route.fulfill({ json: { checks: [], screenshots: [] } })
      const responses = {
        '/me': { user: 'demo' }, '/projects': [project], '/projects/demo': project,
        '/projects/demo/tasks': tasks, '/inbox': inbox,
        '/projects/demo/overview': { segments: {
          inbox: { data: inbox }, tasks: { data: tasks }, spaces: { data: [] }, spend: { data: {} },
        } },
      }
      return route.fulfill({ json: responses[key] ?? tasks.find(t => key === '/tasks/' + t.id) ?? [] })
    })
    await page.goto(origin + '/#/inbox')
    const card = name => page.locator('article').filter({ hasText: name })
    const link = id => page.getByRole('link', { name: new RegExp(id) })
    const click = locator => offline ? locator.evaluate(el => el.click()) : locator.click()
    // C1, C2, C5 and U-39, C-20
    for (const [engine, ids] of [['Codex', ['T-128']], ['Antigravity', ['T-136', 'T-160']]]) {
      await expect(card(engine)).toHaveCount(1)
      await expect(card(engine).getByRole('link')).toHaveCount(ids.length)
      for (const id of ids) {
        await expect(card(engine)).toContainText(id)
        await expect(link(id)).toContainText('已挂起')
        expect(await link(id).evaluate(el => el.offsetHeight)).toBeGreaterThanOrEqual(44)
      }
    }
    // C3, C4
    await expect(card('T-161')).toContainText('验收脚本执行失败')
    const header = page.locator('main header')
    await expect(header.getByRole('button', { name: '返回' })).toBeVisible()
    await expect(header.locator('svg.lucide-menu')).toHaveCount(0)
    await expect(page.getByPlaceholder(/问收件箱/)).toHaveCount(0)
    const failure = card('T-161')
    await expect(failure.getByText('展开', { exact: true })).toHaveCount(0)
    const details = await failure.getByText('查看详情').boundingBox()
    const retry = await failure.getByText('重试', { exact: true }).boundingBox()
    expect(retry.y).toBe(details.y)
    expect(details.width + retry.width).toBeLessThan(width / 2)
    expect(retry.x + retry.width).toBeGreaterThan(width - 48)
    await click(card('Antigravity').getByText('等它恢复'))
    await expect(page.getByText('等待中', { exact: true })).toBeVisible()
    await page.reload()
    const waiting = page.locator('section').filter({ has: page.getByRole('heading', { name: '等待中' }) })
    await expect(waiting).toContainText('T-136')
    await expect(waiting).toContainText('T-160')
    await expect(waiting).not.toContainText('Codex')
    await expect(page.getByText('等它恢复')).toHaveCount(1)
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const path = join(out, 'inbox-' + width)
    if (offline) {
      await page.emulateMedia({ media: 'screen' })
      await page.pdf({ path: path + '.pdf', width, height, printBackground: true })
    } else await page.screenshot({ path: path + '.png', fullPage: width !== 390 })
    for (const task of tasks) {
      await click(task.id === 'T-161' ? card(task.id).getByText('查看详情') : link(task.id))
      await expect(page).toHaveURL(origin + '/#/p/demo/task/' + task.id)
      await expect(page.locator('h1')).toContainText(task.title)
      await page.goBack()
      await page.reload()
      await expect(waiting).toContainText('T-160')
    }
    await page.route('**/tasks/T-161/actions/retry', route => {
      expect(route.request().method()).toBe('POST')
      inbox = []
      return route.fulfill({ json: { ...tasks.find(t => t.id === 'T-161'), state: 'ready' } })
    })
    await click(card('T-161').getByText('重试', { exact: true }))
    await expect(page.getByTestId('inbox-handled')).toContainText('已重试')
    await expect(page.getByText('都处理完了')).toBeVisible()
    expect(errors).toEqual([])
    console.log(width, 'passed')
  } finally {
    await browser.close()
  }
}
