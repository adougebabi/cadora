// vite build && node e2e/t106-actions.mjs ../artifacts/T-106
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as seed from '../src/mock/data.ts'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ args: ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] })
try {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() {
        super()
        window.stream = this
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() {}
    }
  })
  page.on('pageerror', e => console.error(e.message))
  const button = name => page.getByRole('button', { name, exact: true })
  const go = path => page.evaluate(p => { location.hash = '/p/cc/' + p }, path)
  const rows = page.locator('[data-message-id]')
  const line = text => rows.filter({ hasText: text })
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 900 })
    const tasks = structuredClone(seed.tasks.filter(t => t.projectId === 'cc'))
    const conversationId = 'group:cc'
    const history = [
      { id: 'start', conversationId, author: 'pm', kind: 'text', at: Date.now(), text: '我把收藏功能的原型放在这里了，请看看。' },
      { id: 'design', conversationId, author: 'bot:cc-design-1', kind: 'prototype', at: Date.now(), taskId: 'T-22', version: 2, state: 'draft', prototypeId: 'P-9', note: '我把收藏入口移到了长按菜单里。' },
    ]
    const calls = []
    let published = false
    await page.unrouteAll()
    await page.route('http://cadora.test/**', async route => {
      const req = route.request()
      const path = decodeURIComponent(new URL(req.url()).pathname)
      if (!path.startsWith('/api/v1/')) return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
      const key = path.slice(8)
      const json = data => route.fulfill({ json: data })
      if (key.endsWith('/verification')) return json({ checks: [], screenshots: [] })
      const task = tasks.find(t => t.id === key.split('/')[1])
      if (task && (req.method() === 'PATCH' || key.includes('/actions/'))) {
        const action = req.method() === 'PATCH' ? 'assign' : key.split('/').at(-1)
        calls.push(action)
        if (task.id === 'T-18') return route.fulfill({ status: 409, json: { error: { message: '任务状态已变更，请刷新后重试' } } })
        const phrase = { approve: '我看过了，通过', retry: '任务重试吧', assign: '改派给你来做吧', pause: '先暂停一下', resume: '继续做吧' }[action]
        if (action === 'pause') task.state = 'paused'
        if (action === 'resume') task.state = 'ready'
        if (action === 'approve') {
          history[1].state = 'approved'
          task.state = 'done'
        }
        history.push({ id: action, conversationId, at: Date.now(), author: 'user', taskId: task.id,
          text: task.id + ' ' + phrase, kind: action === 'assign' ? 'text' : 'event', to: req.postDataJSON()?.botId })
        return json(task)
      }
      if (task && key === 'tasks/' + task.id) return json(task)
      if (key === 'conversations/group:cc/messages') return json(published ? history : history.slice(0, 2))
      const segments = { tasks, spaces: seed.spaces, inbox: [], spend: {} }
      return json(({
        me: { user: 'Alex', csrf: '' }, projects: seed.projects, 'projects/cc': seed.projects[0],
        'projects/cc/overview': { segments: Object.fromEntries(Object.entries(segments).map(([k, data]) => [k, { data }])) },
        'projects/cc/tasks': tasks, bots: seed.bots, 'projects/cc/bots': seed.bots.filter(b => b.projectId === 'cc'),
        spaces: seed.spaces, conversations: [{ id: conversationId, kind: 'group', projectId: 'cc', title: 'companion-chat', unread: 0 }],
      })[key] ?? [])
    })
    await page.goto('http://cadora.test/#/p/cc/group')
    // C1, C4: click repeatedly before React disables the button.
    await line('长按菜单').getByRole('button', { name: /通过/ }).evaluate(el => { el.click(); el.click(); el.click() })
    await expect(line('我看过了，通过')).toHaveCount(1)
    await go('task/T-19')
    await button('暂停运行').evaluate(el => el.click())
    await button('恢复运行').evaluate(el => el.click())
    await expect(button('暂停运行')).toBeEnabled()
    await button('重新指派').evaluate(el => el.click())
    await page.locator('#assignee-T-19').evaluate(el => { el.value = 'cc-dev-1'; el.dispatchEvent(new Event('change', { bubbles: true })) })
    await expect(page.locator('#assignee-T-19')).toHaveCount(0)
    await button('更多操作').evaluate(el => el.click())
    await page.getByText('重试', { exact: true }).last().evaluate(el => el.click())
    await expect.poll(() => calls.length).toBe(5)
    await go('group')
    const phrases = ['我看过了，通过', '先暂停一下', '继续做吧', '改派给你来做吧', '任务重试吧']
    async function check() {
      for (const phrase of phrases) {
        const row = line(phrase)
        await expect(row).toHaveCount(1)
        await expect(row.locator('[data-slot=message-bubble] button').filter({ hasText: /^T-/ })).toHaveCount(1)
        expect(await row.evaluate(el => Math.abs(el.getBoundingClientRect().right - el.querySelector('[data-slot=message-bubble]').getBoundingClientRect().right))).toBeLessThan(1)
      }
      await expect(line('改派给你来做吧')).toContainText('@码头')
    }
    await check()
    expect(calls).toEqual(['approve', 'pause', 'resume', 'assign', 'retry'])
    // C2, C3: history catches up while a different action fails.
    published = true
    await go('task/T-18')
    await button('暂停运行').evaluate(el => el.click())
    await expect.poll(() => calls.length).toBe(6)
    await go('group')
    await expect(page.locator('[data-send-status="failed"]')).toHaveCount(1)
    await page.evaluate(() => window.stream.dispatchEvent(new MessageEvent('change', { data: '["messages"]' })))
    await expect(page.locator('[data-message-id="approve"]')).toBeVisible()
    const failed = page.locator('[data-send-status="failed"]')
    await expect(failed).toHaveCount(1)
    await expect(failed.getByRole('alert')).toContainText('任务状态已变更')
    await expect(failed.getByRole('button', { name: /重试/ })).toHaveCount(0)
    await expect(line('先暂停一下')).toHaveCount(2)
    await expect(rows).toHaveCount(8)
    await expect(page.locator('[role=log]')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    expect(await page.locator('html, [role=log], [data-message-id]').evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10000 })
    await failed.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await expect(failed.getByRole('alert')).toBeInViewport({ ratio: 1 })
    if (out) await page.screenshot({ path: join(out, 'actions-' + width + '.png') })
    await page.reload()
    await check()
    await expect(rows).toHaveCount(7)
    console.log(width, 'C1–C4 passed (U-34, U-40, C-20)')
  }
} finally {
  await browser.close()
}
