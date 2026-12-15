// Run after vite build (HTTP mode): node e2e/task-prototype.mjs dist ../artifacts/T-130
import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { projects, tasks, spaces, bots, prototypeHtml } from '../src/mock/data.ts'

const [dist, output] = process.argv.slice(2)
mkdirSync(output, { recursive: true })
for (const theme of ['light', 'dark']) {
  for (const width of [375, 768]) {
    const browser = await chromium.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 944 }, hasTouch: true, colorScheme: theme, serviceWorkers: 'block' })
      await context.addInitScript(t => { if (window === window.top) localStorage.setItem('theme', t) }, theme)
      const task = { ...tasks.find(t => t.id === 'T-91022') }
      const screenshots = ['摘录册列表', '空状态'].flatMap((name, i) => [375, 1280].map(viewport => ({
        name, path: i ? '/#/empty' : '/#/list', viewport, artifactId: 'A-' + i + '-' + viewport,
      })))
      const draft = { id: task.prototypeId, taskId: task.id, version: 2, state: 'draft', branch: 'design/collection', siteUrl: '/preview/index.html', screenshots, note: task.summary }
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
      const image = { id: 'I-1', name: '示例.png', mime: 'image/png', size: png.length, width: 1, height: 1 }
      const old = { id: 'P-8', taskId: task.id, version: 1, state: 'rejected', htmlArtifact: 'A-old', screenshots: [], note: '初版' }
      const segments = { tasks: [task], spaces, inbox: [], spend: { day: 'today', total: 0 } }
      const data = {
        me: { user: 'demo', csrf: 'demo' }, projects, 'projects/mist-tide': projects.find(p => p.id === task.projectId), 'projects/mist-tide/bots': bots,
        'projects/mist-tide/overview': { segments: Object.fromEntries(Object.entries(segments).map(([k, data]) => [k, { data }])) },
        'projects/mist-tide/tasks': [task], 'projects/mist-tide/labels': { presets: [], custom: [] }, 'tasks/T-91022': task,
        'tasks/T-91022/verification': { screenshots: [], checks: [] }, 'prototypes/P-9': draft, 'prototypes/P-8': old,
        'conversations/group:mist-tide/messages': [{ kind: 'prototype', prototypeId: old.id, ...old }],
      }
      await context.route('**/*', route => {
        const url = new URL(route.request().url())
        const path = decodeURIComponent(url.pathname)
        if (path === '/preview/index.html' || path.endsWith('/view')) {
          return route.fulfill({ contentType: 'text/html', body: prototypeHtml.replace('</body>', '<script>if(location.hash==="#/empty")show(false)</script></body>') })
        }
        if (path.startsWith('/api/v1/')) {
          const key = path.slice(8)
          if (key === 'conversations/group:mist-tide/messages' && !url.searchParams.has('before')) {
            return route.fulfill({ headers: { 'X-Next-Before': 'm1' }, json: [{ id: 'm1', kind: 'prototype', taskId: 'T-91023', prototypeId: 'P-10', version: 1 }] })
          }
          if (key === 'conversations/group:mist-tide/images') return route.fulfill({ json: image })
          if (key === 'images/I-1') return route.fulfill({ contentType: image.mime, body: png })
          if (key === 'tasks/T-91022/actions/approve') {
            task.state = 'done'
            draft.state = 'approved'
          }
          if (key === 'tasks/T-91022/feedback' && route.request().postDataJSON().text === '加大字号') {
            const { images } = route.request().postDataJSON()
            expect(images).toEqual([image.id])
            draft.feedback = '加大字号'
            draft.feedbackImages = [image]
            task.state = 'ready'
            draft.state = 'rejected'
          }
          return route.fulfill({ json: data[key] ?? [] })
        }
        return route.fulfill({ path: resolve(dist, path === '/' ? 'index.html' : path.slice(1)) })
      })
      const page = await context.newPage()
      page.on('pageerror', error => console.error(error.message))
      await page.goto('http://app.test/#/p/mist-tide/task/T-91022')
      const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: /原型预览/ }) })
      const frame = panel.locator('iframe')
      await expect(frame.contentFrame().locator('#list')).toBeVisible()
      await expect(panel.getByText('第 1 版')).toBeVisible()
      await panel.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await page.screenshot({ path: resolve(output, theme + '-' + width + '.png') })
      for (const size of [375, 768, 1280]) {
        await panel.getByRole('radio', { name: String(size) }).click()
        await expect.poll(() => frame.evaluate(el => el.clientWidth)).toBe(size)
        expect(await panel.evaluate(el => {
          const rect = el.getBoundingClientRect()
          return el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth &&
            [...el.querySelectorAll('button,a,iframe')].filter(n => n.getClientRects().length).every(n => {
              const box = n.getBoundingClientRect()
              return box.left >= rect.left - 1 && box.right <= rect.right + 1
            })
        })).toBe(true)
      }
      await panel.getByRole('tab', { name: '空状态' }).click()
      await expect(frame.contentFrame().locator('#empty')).toBeVisible()
      await panel.getByText('第 1 版').click()
      await expect(frame).toHaveAttribute('src', '/api/v1/prototypes/P-8/view')
      await expect(panel.getByText('确认通过')).toHaveCount(0)
      await expect(frame.contentFrame().locator('#list')).toBeVisible()
      await expect(panel.getByText('在新窗口打开')).toHaveAttribute('href', '#/proto/P-8?task=T-91022')
      await panel.getByText('第 2 版').click()
      const popup = page.waitForEvent('popup')
      await panel.getByText('在新窗口打开').click()
      const opened = await popup
      await expect(opened).toHaveURL('http://app.test/#/proto/P-9?task=T-91022')
      await opened.close()
      await panel.locator('summary').first().click()
      await expect(page.locator('img[src*="/artifacts/"]')).toHaveCount(4)
      await expect(page.locator('a[href*="/artifacts/"]')).toHaveCount(0)
      if (theme === 'light') {
        await panel.getByText('确认通过').click()
      } else {
        await panel.getByText('提修改意见').click()
        await page.locator('textarea:visible').fill('加大字号')
        const picker = page.getByRole('dialog').locator('input[type=file]')
        const file = { name: image.name, mimeType: image.mime, buffer: png }
        await picker.setInputFiles(Array(5).fill(file))
        await expect(page.getByTestId('attach-notice')).toContainText('最多 4 张')
        await expect(page.getByTestId('attach-tray')).toHaveCount(0)
        await picker.setInputFiles({ name: '备注.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') })
        await expect(page.getByTestId('attach-notice')).toContainText('不是图片')
        await picker.setInputFiles({ ...file, buffer: Buffer.alloc(10 * 1024 * 1024 + 1) })
        await expect(page.getByTestId('attach-notice')).toContainText('10 MB')
        await picker.setInputFiles(file)
        await expect(page.getByTestId('attach-tray').locator('[data-state=done]')).toHaveCount(1)
        await page.screenshot({ path: resolve(output, 'feedback-' + width + '.png') })
        await page.getByRole('button', { name: '发给设计 bot' }).click()
      }
      await expect(panel.getByText('确认通过')).toHaveCount(0)
      await expect(page.getByText(theme === 'light' ? '已完成' : '待开发', { exact: true }).first()).toBeVisible()
      await expect(page).toHaveURL(/#\/p\/mist-tide\/task\/T-91022$/)
      expect(task.state).toBe(theme === 'light' ? 'done' : 'ready')
      if (theme === 'dark') {
        await page.reload()
        const saved = panel.getByTestId('bubble-images')
        await expect(saved).toBeVisible()
        await expect(saved.locator('img')).toHaveAttribute('src', '/api/v1/images/I-1')
        await saved.scrollIntoViewIfNeeded()
        await page.screenshot({ path: resolve(output, 'feedback-saved-' + width + '.png') })
      }
      console.log(theme, width, 'ok')
    } finally {
      await browser.close()
    }
  }
}
