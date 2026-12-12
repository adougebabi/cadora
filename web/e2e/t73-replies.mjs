// Run after a production build: node e2e/t73-replies.mjs ../artifacts/T-73
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { projects, bots, tasks } from '../src/mock/data.ts'

const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const project = projects.find(p => p.id === 'cadora')
const team = bots.filter(b => b.projectId === project.id).concat({ ...bots.find(b => b.role === 'design'), id: 'designer', projectId: project.id, name: '设计-1' })
const taskId = 'T-69'
const criteria = ['收件箱卡片复用 ChatCard 规范', '外框、圆角、内边距与 PM 卡片一致', '适配 375px 和 1280px', '构建与类型检查通过'].map((text, i) => ({ id: 'C' + (i+1), text, status: 'pass' }))
const files = ['src/pages/inbox.tsx', 'src/components/chat/card.tsx', 'src/components/common/index.tsx', 'e2e/t69-inbox.mjs'].map((path, i) => ({ path, added: [42,84,6,10][i], deleted: [18,12,2,6][i] }))
const messages = [
  { kind: 'prototype', author: 'bot:designer', version: 2, state: 'approved', prototypeId: 'P-9', note: '收件箱卡片已复用聊天卡片样式，统一外框、圆角、内边距、标题和操作按钮位置。已适配浅色与暗色主题。', site: true, branch: 'cadora/T-69-design', commitSha: '30af9fb89', commitUrl: 'https://example.org/commit/30af9fb89', screenshots: [375,1280].map(viewport => ({ name: 'inbox-card', viewport, artifactId: String(viewport) })) },
  { kind: 'event', author: 'system', text: 'T-69 开始开发：Codex Bot（Codex @ oracle-vps）', handoff: '设计交付 → 开发接力: Codex Bot' },
  { kind: 'result', author: 'bot:cad-dev', phase: 'result', outcome: 'info', headline: '已提交 4 个文件', detail: '收件箱改用 ChatCard，统一标题、状态和按钮布局。', commit: { branch: 'cadora/T-69', sha: '7e95601', files, count: 4, url: 'https://example.org/compare/base...7e95601' } },
  { kind: 'event', author: 'system', text: 'T-69 开始验收：QA Bot @ oracle-vps', handoff: '开发提交 → 自动化验收: QA Bot @ oracle-vps' },
  { kind: 'result', author: 'bot:cad-qa', phase: 'result', outcome: 'pass', headline: '3 项检查全部通过', acceptance: { runId: 'R-73', criteria, checks: [{id:'unit', status:'pass', summary:'12/12',criteria:['C1','C2','C3']},{id:'coverage', status:'pass', summary:'94.2%'},{id:'build', status:'pass',criteria:['C4']}] } },
].map((m,i) => ({...m, taskId, conversationId:'group:cadora', id:'reply-'+i, at: Date.now()-(4-i)*300000 }))
const data = {
  conversations: [{id:'group:cadora', kind:'group', projectId:project.id, title:project.name, at:Date.now(), unread:0, pending:0, preview:'验收通过'}],
  me: {user:'demo', csrf:'demo'}, projects:[project], 'projects/cadora':project, bots:team, 'projects/cadora/bots':team,
  'projects/cadora/tasks': [{...tasks.find(t => t.id==='T-48'), id:taskId, criteria, title:'收件箱卡片样式复用'}],
  'conversations/group:cadora/messages':messages, 'runs/R-73/log':{lines:['12 tests passed']},
}
data['projects/cadora/overview'] = { segments: { tasks:{data:data['projects/cadora/tasks']}, spaces:{data:[]}, inbox:{data:[]}, spend:{data:{cost:0,runs:0,minutes:0}} } }
const browser = await chromium.launch()
try {
  for (const width of [375,768,1280]) for (const theme of ['light','dark']) {
    const page = await browser.newPage({viewport:{width,height:width===375?1990:1540}, hasTouch:width===375, serviceWorkers:'block'})
    await page.addInitScript(t => {
      localStorage.setItem('theme',t)
      window.EventSource = class extends EventTarget {
        constructor() { super(); setTimeout(() => this.dispatchEvent(new Event('open')), 0) }
        close() {}
      }
    },theme)
    await page.route('http://cadora.test/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname)
      if (path.startsWith('/api/v1/artifacts/')) {
        const size = path.endsWith('375') ? 375 : 1280
        return route.fulfill({path:fileURLToPath(new URL(`../../docs/screenshots/t-60/${theme}-${size}-chat.png`,import.meta.url))})
      }
      if (path.startsWith('/api/')) return route.fulfill({json:data[path.slice(8)] ?? []})
      return route.fulfill({path:fileURLToPath(new URL('../dist'+(path==='/'?'/index.html':path),import.meta.url))})
    })
    await page.goto('http://cadora.test/#/p/cadora/group')
    const cards = page.locator('[role=log] article')
    await expect(cards).toHaveCount(3)
    // C1–C5, C-20 / C-12 / U-16 / U-34 / U-39
    expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme==='dark')
    await expect(cards.nth(0)).toContainText('已通过 · 第 2 版')
    await expect(cards.nth(0)).toContainText('打开可预览（Figma 标注）')
    await expect(cards.nth(0)).toContainText('cadora/T-69-design')
    await expect(cards.nth(1)).toContainText('7e95601')
    const shots = cards.nth(0).locator('img')
    await expect(shots).toHaveCount(2)
    await expect.poll(() => shots.evaluateAll(imgs => imgs.every(i => i.naturalWidth > 0))).toBe(true)
    expect((await shots.first().boundingBox()).y === (await shots.last().boundingBox()).y).toBe(width!==375)
    await expect(cards.nth(1)).toContainText('+142')
    await expect(cards.nth(1)).toContainText('还有 2 个文件已修改')
    await expect(cards.nth(2)).toContainText('全部通过 (4/4)')
    await expect(cards.nth(2)).toContainText('94.2%')
    await expect(cards.nth(2).locator('li')).toHaveCount(4)
    await expect(page.locator('[data-message-id="reply-1"] time')).toBeVisible()
    await expect(page.getByText(/开发提交 → 自动化验收/)).toBeVisible()
    expect(await cards.evaluateAll(nodes => nodes.every(n => n.scrollWidth <= n.clientWidth && n.getBoundingClientRect().right <= innerWidth))).toBe(true)
    if (out) await page.screenshot({path:`${out}/${theme}-${width}.png`})
    await shots.first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByText(/展开文件列表/).click()
    await expect(cards.nth(1)).toContainText('e2e/t69-inbox.mjs')
    await page.getByText(/收起文件列表/).click()
    await expect(page.getByText('查看 Diff 差异')).toHaveAttribute('href',messages[2].commit.url)
    await page.getByText('查看完整验收报告').click()
    await expect(page.getByRole('dialog')).toContainText('unit')
    await page.keyboard.press('Escape')
    await page.getByText('运行日志 Trace').click()
    await expect(page.getByRole('dialog')).toContainText('12 tests passed')
    await page.close()
    console.log(theme,width,'OK')
  }
} finally { await browser.close() }
