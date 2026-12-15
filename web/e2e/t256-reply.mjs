// T256_PAGES=/tmp/t256pages.json go test ./internal/api -run TestPMReplyIntegrity -count=1
// After vite build, from web/: node e2e/t256-reply.mjs ../artifacts/T-256
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'

const pages = JSON.parse(readFileSync(process.env.T256_PAGES || '/tmp/t256pages.json', 'utf8'))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
for (const width of [375, 768, 1440]) {
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [] })
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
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
    const project = { id: 'demo', name: 'Cadora' }
    let messages
    await page.route('http://demo.test/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname)
      if (!path.startsWith('/api/')) return route.fulfill({ path: join('dist', path === '/' ? 'index.html' : path) })
      const json = path.endsWith('/me') ? { user: 'demo', csrf: '' }
        : path.endsWith('/projects') ? [project] : path.endsWith('/projects/demo') ? project
        : path.endsWith('/overview') ? { segments: { tasks: { data: [] }, spaces: { data: [] }, inbox: { data: [] }, spend: { data: {} } } }
        : path.endsWith('/conversations') ? [{ id: 'pm:demo', projectId: 'demo', kind: 'pm', title: 'Cadora' }]
        : path.endsWith('/conversations/pm:demo/messages') ? messages : []
      return route.fulfill({ json })
    })

    for (const key of ['length', 'eof', 'stop']) {
      messages = pages[key]
      await page.goto('about:blank')
      await page.goto('http://demo.test/#/p/demo/pm')
      const log = page.getByRole('log')
      const reply = log.locator(`[data-message-id="${messages[2].id}"]`)
      await expect(reply).toContainText(messages[2].text)
      await page.reload()
      await expect(reply).toContainText(messages[2].text)
      if (key === 'stop') {
        await expect(reply.getByRole('button', { name: '展开详情' })).toHaveCount(0)
        const detail = reply.getByText('最后一段核对完毕', { exact: false }).last()
        await expect(detail).toBeVisible()
        expect(await detail.textContent()).toBe(messages[2].detail)
        await detail.evaluate(el => el.scrollIntoView({ block: 'end' }))
        await expect.poll(() => detail.evaluate(el => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const last = Array.from(range.getClientRects()).at(-1)
          return !!last && el.contains(document.elementFromPoint(last.left + 1, last.top + last.height / 2))
        })).toBe(true)
      } else {
        await expect(reply.getByRole('status')).toContainText(key === 'length' ? '长度上限' : '可能不完整')
        await expect(log).not.toContainText('处理完了')
      }
      if (out) await page.screenshot({ path: join(out, key + '-' + width + '.png') })
    }
  } finally {
    await browser.close()
  }
}
