// After building web, run node e2e/t99-decision.mjs ../artifacts/T-99
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { projects, bots } from '../src/mock/data.ts'

const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const project = projects.find(p => p.id === 'cadora')
const team = bots.filter(b => b.projectId === project.id)
const conversationId = 'pm:cadora'
const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [] })
try {
  for (const width of [375, 768, 1440]) for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 375, serviceWorkers: 'block' })
    await page.addInitScript(t => {
      localStorage.setItem('theme', t)
      window.EventSource = class extends EventTarget {
        constructor() { super(); setTimeout(() => this.dispatchEvent(new Event('open')), 0) }
        close() {}
      }
    }, theme)
    const card = {
      id: 'm1', conversationId, kind: 'decision', author: 'pm', at: Date.now(), taskId: 'T-90',
      decisionId: 'D-9', question: '要不要提前 T-90？',
      options: [
        { id: 'o1', label: '提前到队首', detail: '当前任务完成后，优先处理 T-90。', recommended: true },
        { id: 'o2', label: '保持原顺序', detail: '按现有排期继续开发。' },
        { id: 'o3', label: '先评估影响' },
      ],
    }
    const messages = [card]
    const data = {
      me: { user: 'demo', csrf: 'demo' }, projects: [project], 'projects/cadora': project,
      bots: team, 'projects/cadora/bots': team, 'conversations/pm:cadora/messages': messages,
      'projects/cadora/overview': { segments: {
        tasks: { data: [] }, spaces: { data: [] }, inbox: { data: [] }, spend: { data: { cost: 0, runs: 0, minutes: 0 } },
      } },
      conversations: [{ id: 'group:cadora', kind: 'group', projectId: project.id, title: project.name, unread: 0 }, { id: conversationId, kind: 'pm', projectId: project.id, at: Date.now(), title: project.name, preview: card.question, unread: 0 }],
    }
    const requests = []
    const gate = Promise.withResolvers()
    await page.route('http://cadora.test/**', async route => {
      const req = route.request()
      const path = decodeURIComponent(new URL(req.url()).pathname)
      if (path === '/api/v1/decisions/D-9/choose') {
        requests.push(req.postDataJSON())
        if (requests.length === 1) {
          await gate.promise
          return route.fulfill({ status: 503, json: { error: { message: '暂时无法提交' } } })
        }
        card.chosen = req.postDataJSON().option
        messages.push({ id: 'm2', conversationId, kind: 'text', author: 'user', at: Date.now(), text: '我选「保持原顺序」' })
        return route.fulfill({ json: { choice: card.chosen } })
      }
      if (path.startsWith('/api/')) return route.fulfill({ json: data[path.slice(8)] ?? [] })
      return route.fulfill({ path: fileURLToPath(new URL('../dist' + (path === '/' ? '/index.html' : path), import.meta.url)) })
    })
    await page.goto('http://cadora.test/#/p/cadora/pm')
    const frame = page.locator('[role=log] [data-message-id=m1] article')
    const rows = frame.locator('button:not([aria-expanded])').filter({ hasText: /提前到队首|保持原顺序|先评估影响/ })
    // C1, C2, C6 · C-20, C-12, U-39, U-71
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toContainText('推荐')
    await expect(frame).toHaveClass(/rounded-2xl/)
    await expect(frame).toHaveCSS('border-top-width', '1px')
    expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'dark')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
    for (const row of await rows.all()) {
      await expect(row).toHaveCSS('border-top-width', '0px')
      await expect(row).toHaveCSS('cursor', 'pointer')
      const box = await row.boundingBox()
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.width).toBeGreaterThanOrEqual((await frame.boundingBox()).width - 15)
    }
    const capture = async state => {
      if (out) await page.screenshot({ path: `${out}/${theme}-${width}-${state}.png`, animations: 'disabled' })
    }
    await expect(page.getByText('控制面暂时连不上，数据已保留')).toHaveCount(0)
    await capture('open')
    // C3–C5 · C-01, U-34, U-70, A-09
    const target = rows.nth(1)
    await target.click({ position: { x: (await target.boundingBox()).width - 5, y: 22 } })
    await expect(target).toHaveAttribute('aria-busy', 'true')
    for (const row of await rows.all()) await expect(row).toBeDisabled()
    await rows.first().evaluate(el => el.click())
    gate.resolve()
    await expect(frame.getByRole('alert')).toContainText('保持原顺序')
    await capture('error')
    // withActionEcho deduplicates clicks for 500 ms after the request settles.
    await page.waitForTimeout(550)
    await frame.getByRole('button', { name: '重试发送' }).click()
    await expect(page.getByText('我选「保持原顺序」', { exact: true })).toHaveCount(1)
    // T-192 · freshly chosen in PM, then loaded from history in group chat.
    const summary = frame.getByRole('button', { name: '已选择：保持原顺序', exact: true })
    for (const channel of ['pm', 'group']) {
      if (channel === 'group') {
        data['conversations/group:cadora/messages'] = [{ ...card, conversationId: 'group:cadora' }]
        await page.goto('http://cadora.test/#/p/cadora/group')
        await page.reload()
      }
      await expect(summary).toHaveAttribute('aria-expanded', 'false')
      await expect(frame).toHaveText('已选择：保持原顺序')
      expect((await frame.boundingBox()).height).toBeLessThanOrEqual(46)
      await capture(channel + '-chosen')
      await summary.click()
      await expect(summary).toHaveAttribute('aria-expanded', 'true')
      await expect(frame).toContainText(card.question)
      await expect(rows).toHaveCount(3)
      await expect(rows.first()).toContainText(card.options[0].detail)
      await expect(rows.first()).toContainText('推荐')
      await expect(target).toHaveAttribute('aria-pressed', 'true')
      await expect(target).toContainText('已选择')
      await expect(frame.getByRole('alert')).toHaveCount(0)
      for (const row of await rows.all()) {
        await expect(row).toBeDisabled()
        await row.evaluate(el => el.click())
      }
      await capture(channel + '-expanded')
      await summary.click()
      await expect(frame).toHaveText('已选择：保持原顺序')
    }
    expect(requests).toEqual([{ option: 'o2' }, { option: 'o2' }])
    await page.close()
    console.log(width, theme, 'passed')
  }
} finally {
  await browser.close()
}
