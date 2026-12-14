// After building web, run node e2e/t260-pm-cards.mjs ../artifacts/T-260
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
  for (const width of [375, 390, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 1340 }, hasTouch: width <= 390, serviceWorkers: 'block' })
    await page.addInitScript(t => {
      localStorage.setItem('theme', t)
      window.EventSource = class extends EventTarget {
        constructor() { super(); setTimeout(() => this.dispatchEvent(new Event('open')), 0) }
        close() {}
      }
    }, 'light')
    const card = {
      id: 'm1', conversationId, kind: 'decision', author: 'pm', at: Date.now(), taskId: 'T-90',
      decisionId: 'D-9', question: '要不要提前 T-90？',
      options: [
        { id: 'o1', label: '提前到队首', detail: '当前任务完成后，优先处理 T-90。', recommended: true },
        { id: 'o2', label: '保持原顺序', detail: '按现有排期继续开发。' },
        { id: 'o3', label: '先评估影响' },
      ],
    }
    card.situation = '当前任务完成后可以调整排期。'
    const draft = {
      id: 'draft', conversationId, author: 'pm', kind: 'text', at: Date.now(), draftState: 'open',
      text: '旧版草案正文', summary: '我把提交记录拆成两项，分别处理接口和页面。',
      tasks: [
        { side: '后端', title: '提供提交记录接口', botName: 'Codex Bot', criteria: ['返回分支名'] },
        { side: '前端', title: '展示提交列表', botName: 'Claude Bot', criteria: ['显示短 SHA', '支持手机'] },
      ],
      decisionId: 'D-8', question: '按这个草案建 2 个任务吗？',
      options: [{ id: 'build', label: '按这个建', recommended: true }, { id: 'edit', label: '我再改改' }],
    }
    const confirmation = { ...draft, id: 'confirm', kind: 'decision', draftId: draft.id, tasks: undefined }
    const result = { chosen: 'build', chosenLabel: '按这个建', resolved: true, options: [],
      taskIds: ['T-88', 'T-89'], botNames: ['Codex Bot', 'Claude Bot'] }
    const messages = [draft, confirmation, card, { ...confirmation, ...result, id: 'done', draftId: 'previous', decisionId: 'D-7' }]
    const data = {
      me: { user: 'demo', csrf: 'demo' }, projects: [project], 'projects/cadora': project,
      bots: team, 'projects/cadora/bots': team, 'conversations/pm:cadora/messages': messages,
      'projects/cadora/overview': { segments: {
        tasks: { data: [] }, spaces: { data: [] }, inbox: { data: [] }, spend: { data: { cost: 0, runs: 0, minutes: 0 } },
      } },
      conversations: [{ id: 'group:cadora', kind: 'group', projectId: project.id, title: project.name, unread: 0 }, { id: conversationId, kind: 'pm', projectId: project.id, at: Date.now(), title: project.name, preview: card.question, unread: 0 }],
    }
    const requests = []
    await page.route('http://cadora.test/**', async route => {
      const req = route.request()
      const path = decodeURIComponent(new URL(req.url()).pathname)
      if (path.endsWith('/choose')) {
        requests.push([req.method(), path, req.postDataJSON()])
        if (path.includes('/D-8/')) {
          Object.assign(draft, result, { draftState: 'created' })
          Object.assign(confirmation, result)
        } else {
          Object.assign(card, { chosen: 'o2', chosenLabel: '保持原顺序', options: [], taskIds: ['T-90'], botNames: ['Codex Bot'] })
        }
        return route.fulfill({ json: { choice: req.postDataJSON().option } })
      }
      if (path.startsWith('/api/')) return route.fulfill({ json: data[path.slice(8)] ?? [] })
      return route.fulfill({ path: fileURLToPath(new URL('../dist' + (path === '/' ? '/index.html' : path), import.meta.url)) })
    })
    await page.goto('http://cadora.test/#/p/cadora/pm')
    const log = page.getByRole('log')
    await expect(log.locator('article')).toHaveCount(3)
    await expect(log.getByText('后端：提供提交记录接口')).toBeVisible()
    await expect(log.getByText('前端：展示提交列表')).toBeVisible()
    await expect(log.getByText(card.situation)).toBeVisible()
    const details = log.getByRole('button', { name: /验收标准明细（3 条）/ })
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    await details.click()
    await expect(log.getByText('返回分支名')).toBeVisible()
    await details.click()
    for (const frame of await log.locator('article').all()) {
      await expect(frame).toHaveCSS('border-top-width', '1px')
      expect(await frame.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true)
    }
    if (out) await page.screenshot({ path: `${out}/pm-${width}.png`, animations: 'disabled' })
    await log.getByText('查看已建任务').click()
    await expect(log.getByText('T-89 · Claude Bot')).toBeVisible()
    for (const [label, id, option] of [['按这个建', 'D-8', 'build'], ['保持原顺序', 'D-9', 'o2']]) {
      const button = log.getByRole('button', { name: new RegExp(label) })
      const box = await button.boundingBox()
      expect(box.width).toBeGreaterThan(width * 0.65)
      await button.click({ position: { x: box.width - 8, y: 15 } })
      await expect(button).toHaveCount(0)
      expect(requests.at(-1)).toEqual(['POST', `/api/v1/decisions/${id}/choose`, { option }])
    }
    await page.reload()
    await expect(log.getByText('已选择：按这个建')).toHaveCount(2)
    await expect(log.getByText('已选择：保持原顺序')).toBeVisible()
    await expect(log.getByText('草案已执行')).toHaveCount(2)
    await page.close()
  }
} finally {
  await browser.close()
}
