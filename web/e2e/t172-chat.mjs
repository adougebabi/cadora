// From web/ after a real-client build: node e2e/t172-chat.mjs ../artifacts/T-172
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const db = new DatabaseSync(':memory:')
db.exec('CREATE TABLE messages(seq INTEGER PRIMARY KEY, id TEXT, conversation_id TEXT, author TEXT, kind TEXT, body TEXT)')
const dispatch = { live: true, taskId: 'T-172', title: '调查群聊加载问题', note: '发起调查：群聊加载失败' }
db.prepare("INSERT INTO messages VALUES(1,'test-dispatch','group:cadora','pm','dispatch',?)").run(JSON.stringify(dispatch))
const sql = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8')
const audit = db.prepare(sql('scripts/t172-audit.sql'))
expect(audit.all()).toEqual([{ id: 'test-dispatch', kind: 'dispatch', missing: 'to' }])
const repair = db.prepare(sql('internal/store/schema_v37.sql'))
expect(repair.run().changes).toBe(1)
expect(repair.run().changes).toBe(0)
expect(audit.all()).toEqual([])
const repaired = JSON.parse(db.prepare('SELECT body FROM messages').get().body)
db.close()

for (const width of [375, 768, 1440]) {
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [] })
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    const caught = []
    page.on('console', msg => { if (msg.text().includes('[chat-message]')) caught.push(msg.text()) })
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
    const project = { id: 'cadora', name: 'Cadora' }
    const history = Array.from({ length: 25 }, (_, i) => ({ kind: 'text', text: '我已检查第 ' + (i + 1) + ' 条记录。' }))
    let messages
    await page.route('http://cadora.test/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname)
      if (!path.startsWith('/api/')) return route.fulfill({ path: join('dist', path === '/' ? 'index.html' : path) })
      const json = path.endsWith('/me') ? { user: 'demo', csrf: '' }
        : path.endsWith('/projects') ? [project] : path.endsWith('/projects/cadora') ? project
        : path.endsWith('/overview') ? { segments: { tasks: { data: [] }, spaces: { data: [] }, inbox: { data: [] }, spend: { data: {} } } }
        : path.endsWith('/conversations') ? [{ id: 'group:cadora', projectId: 'cadora', kind: 'group', title: 'Cadora' }]
        : path.endsWith('/conversations/group:cadora/messages') ? messages : []
      return route.fulfill({ json })
    })
    for (const suffix of ['', '?tab=chat']) {
      messages = [...history, { kind: 'dispatch', ...(suffix ? repaired : dispatch) },
        { kind: 'text', author: 'user', text: '我这边还能输入吗？' },
        { kind: 'decision', question: '缺少选项' },
        { kind: 'text', text: '我可以继续查看历史消息。' },
        { text: '缺类型' }, { kind: 'event' }, { kind: 'text' },
      ].map((m, i) => ({ id: 'm' + i, conversationId: 'group:cadora', author: 'pm', at: Date.now() - (35-i)*60000, ...m }))
      await page.goto('http://cadora.test/#/p/cadora/group' + suffix)
      if (suffix) await page.reload()
      const log = page.getByRole('log')
      await expect(log.locator('[data-message-id]')).toHaveCount(messages.length)
      await expect(log).toContainText('未指派')
      await expect(log).toContainText('我可以继续查看历史消息')
      await expect(log.getByText('这条消息无法显示')).toHaveCount(4)
      expect(caught.some(s => s.includes('m27'))).toBe(true)
      await expect(page.getByTestId('content-error')).toHaveCount(0)
      const input = page.getByTestId('composer-frame').locator('textarea').first()
      await expect(input).toBeEditable()
      await input.evaluate(el => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, '我可以继续输入。')
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await expect(input).toHaveValue('我可以继续输入。')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.waitForTimeout(900)
      // Refetch the same IDs with corrected payloads. The failed boundary must recover.
      const restore = (index, text) => { messages[index] = { ...messages[index], kind: 'text', text } }
      restore(29, '我已检查过消息类型。')
      restore(30, '我也核对了历史记录。')
      restore(31, '我会继续排查。')
      const update = () => page.evaluate(() => window.stream.dispatchEvent(new MessageEvent('change', { data: '["messages"]' })))
      await update()
      await expect(log.getByText('这条消息无法显示')).toHaveCount(1)
      await expect(page.getByTestId('degraded-notice')).toHaveCount(0)
      if (out && suffix && width <= 768) await page.screenshot({ path: join(out, 'group-' + width + '.png') })
      restore(27, '我已恢复这条消息。')
      await update()
      await expect(log.getByText('这条消息无法显示')).toHaveCount(0)
      await expect(log).toContainText('我已恢复这条消息。')
      await expect(input).toHaveValue('我可以继续输入。')
      await log.locator('[data-message-id=m0]').evaluate(el => el.scrollIntoView())
      await expect(log.locator('[data-message-id=m0]')).toBeInViewport()
      console.log('ok', width, suffix)
    }
  } finally {
    await browser.close()
  }
}
