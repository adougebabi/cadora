// Build with VITE_DATA=mock, then run node web/e2e/project-group.mjs <screenshot-dir>.
import { chromium, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const usePdfCapture = process.env.CADORA_PDF_CAPTURE === '1'
const click = (locator) => usePdfCapture ? locator.evaluate((element) => element.click()) : locator.click()
const fill = (locator, value) => usePdfCapture ? locator.evaluate((element, text) => {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}, value) : locator.fill(value)

async function checkWidth(width, height) {
  const mobile = width === 375
  const browser = await chromium.launch({
    args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote'] : [],
  })
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6500)
  if (usePdfCapture) {
    // The PDF fallback also runs without compositor frames in restricted environments.
    await page.addInitScript(() => {
      window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 16)
      window.cancelAnimationFrame = window.clearTimeout.bind(window)
    })
  }
  const failures = []
  page.on('pageerror', (error) => failures.push(error.message))
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith('/api/')) {
      failures.push(pathname)
      await route.abort()
      return
    }
    await route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
  })
  const shot = async (theme, view) => {
    if (!out) return
    await page.evaluate(() => document.activeElement?.blur())
    const target = join(out, `${theme}-${width}-${view}`)
    if (!usePdfCapture) {
      await page.screenshot({ path: `${target}.png`, animations: 'disabled' })
      return
    }
    const scratch = await mkdtemp(join(tmpdir(), 'group-capture-'))
    try {
      const path = join(scratch, 'view.pdf')
      await page.emulateMedia({ media: 'screen' })
      const style = await page.addStyleTag({ content: '* { print-color-adjust: exact; -webkit-print-color-adjust: exact; }' })
      await page.pdf({ path, width: `${width}px`, height: `${height}px`, printBackground: true, pageRanges: '1' })
      await style.evaluate((element) => element.remove())
      execFileSync('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', '-r96', '-dFIXEDMEDIA', `-g${width}x${height}`, `-sOutputFile=${target}.png`, path])
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
  const noOverflow = async () => {
    const overflow = await page.evaluate(() => Array.from(document.querySelectorAll('html,main,section,aside,article,form,pre,[role=tabpanel],li[data-task-id],[role=log]')).filter(e => e.scrollWidth > e.clientWidth + 1).map(e => [e.tagName,e.className,e.clientWidth,e.scrollWidth]))
    expect(overflow).toEqual([])
  }
  try {
    await page.addInitScript(() => localStorage.setItem('theme','dark'))
    await page.goto(width >= 1024 ? origin + '/' : origin + '/#/p/cadora/group?tab=board')
    const button = name => page.getByRole('button', { name, exact: true })
    const checkToolbar = async () => {
      const attach = await button('添加附件').boundingBox()
      const send = await button('发送').boundingBox()
      expect(attach.y + attach.height / 2).toBeCloseTo(send.y + send.height / 2)
      expect(send.x + send.width).toBeLessThanOrEqual(width)
      if (mobile) expect(Math.min(attach.height, send.height)).toBeGreaterThanOrEqual(44)
      expect(await page.getByTestId('composer-frame').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    if (usePdfCapture) await page.addStyleTag({ content: "*, *::after, *::before { animation: none !important; transition: none !important; }" })
    const board = page.getByTestId('kanban-board')
    for (const theme of ['dark','light']) {
      if (theme === 'light') await click(button('切换主题'))
      await expect(board).toContainText('再给 2 次机会')
      await expect(board.locator('section')).toHaveCount(4)
      await expect(board).toContainText('75%')
      await expect(board).toContainText('检查通过')
      await page.waitForTimeout(350)
      await noOverflow()
      await shot(theme,'board')
      if (mobile) {
        await board.evaluate(el => el.closest('[role=tabpanel]').scrollTop = el.scrollHeight)
        await shot(theme,'board-progress')
        await board.evaluate(el => el.closest('[role=tabpanel]').scrollTop = 0)
      }
      const header = await page.locator('h1').first().boundingBox()
      await click(page.getByRole('tab',{name:'群聊'}))
      await expect(page.getByRole('log')).toContainText('TestQueueSkipDesign')
      await expect(page.getByRole('log')).toContainText('自动验收')
      await page.waitForTimeout(400)
      expect(await page.locator('h1').first().boundingBox()).toEqual(header)
      await noOverflow()
      await shot(theme,'chat')
      // T-71 C1–C5 (C-20, C-12, U-39). The dispatch has a count only, like the API.
      const row = page.locator('[data-message-id="cad-dispatch"]')
      const card = row.locator('article')
      const start = page.locator('[data-message-id="cad-start"]')
      await expect(page.locator('[data-message-id="cad-g1"] .bot-avatar')).toHaveCount(1)
      await expect(row.locator('.bot-avatar')).toHaveCount(1) // Only the assignee inside the card.
      await expect(card).toContainText('T-48 派发任务: 任务卡片与详情显示标签并筛选')
      await expect(card).toContainText('运行中')
      await expect(card.locator('.bot-avatar')).toHaveCount(1)
      await expect(page.locator('[data-message-id="cad-g3"] article')).toContainText('阻塞')
      await expect(card).toHaveCSS('border-top-width', '1px')
      await expect(card.locator('p').first()).toHaveCSS('font-size', '15px')
      await expect(card).toContainText(/指派至:\s*Codex Bot/)
      await expect(start.locator('[data-slot=message-bubble]')).toContainText('T-48 开始开发: Codex Bot (Codex @ oracle-vps)')
      await row.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
      await page.waitForTimeout(150)
      expect((await start.locator('[data-slot=message-bubble]').boundingBox()).x).toBe((await card.boundingBox()).x)
      await shot(theme,'dispatch')
      const brief = card.getByRole('button', { name: /派工说明：验收标准 1 条/ })
      expect((await brief.boundingBox()).height).toBeGreaterThanOrEqual(44)
      for (const expanded of [true, false]) {
        await click(brief)
        await expect(brief).toHaveAttribute('aria-expanded', String(expanded))
        await expect(card.getByText('点击标签时只显示匹配的任务')).toBeVisible({ visible: expanded })
        expect(await brief.locator('svg').last().evaluate(el => el.classList.contains('rotate-90'))).toBe(expanded)
      }
      await click(page.getByRole('button',{name:/派工说明.*T-49/}))
      await expect(page.getByRole('log')).toContainText('已有任务的队列状态保持一致')
      await click(button('T-48 运行中'))
      await expect(start).toBeVisible()
      await expect(page.getByRole('log')).not.toContainText('TestQueueSkipDesign')
      await click(button('全部消息'))
      // T-68 C1/C4 (U-43, U-39, A-01): only attachment and send share the bottom row.
      const frame = page.getByTestId('composer-frame')
      await expect(frame.getByRole('button')).toHaveCount(2)
      await checkToolbar()
      expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'dark')
      if (width < 1024) {
        await click(page.getByRole('link',{name:'项目导航',exact:true}))
        await expect(page.locator('aside')).toContainText('8 项待处理')
        await page.waitForTimeout(220)
        await noOverflow()
        await shot(theme,'navigation')
        await click(page.locator('a[href*="cadora/group"]').first())
      }
      await click(page.getByRole('tab',{name:/任务看板/}))
    }
    await click(button('运行中 (1)'))
    await expect(board.locator('li[data-task-id]')).toHaveCount(1)
    await click(button('全部 (2)'))
    await fill(page.locator('#board-search'),'T-49')
    await expect(board.locator('li[data-task-id]')).toHaveCount(1)
    await fill(page.locator('#board-search'),'')
    await click(button('查看 Trace'))
    await expect(page.getByRole('dialog')).toContainText('验证筛选结果')
    const dialogBox = await page.getByRole('dialog').boundingBox()
    expect(dialogBox.x).toBeGreaterThanOrEqual(0)
    expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(width)
    expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(height)
    await click(page.getByRole('dialog').getByRole('button', { name: width < 1024 ? '关闭' : 'Close' }))
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await click(button('再给 2 次机会'))
    await expect(board).not.toContainText('再给 2 次机会')
    await click(button('新建任务'))
    await expect(page.getByRole('dialog')).toContainText('新建任务')
    // T-68 C2/C3 (C-17): use a fresh chat so mock sends do not affect board counts.
    await page.goto(origin + '/#/p/cc/group')
    const input = page.getByTestId('composer-frame').locator('textarea')
    await fill(input, '@')
    await expect(page.getByRole('list', { name: '选择要 @ 的 bot' })).toHaveCount(0)
    await expect(input).toHaveValue('@')
    await click(button('发送'))
    await expect(page.getByRole('log').getByText('@', { exact: true })).toBeVisible()
    await expect(input).toHaveValue('')
    const png = await input.evaluate(async el => {
      const canvas = document.createElement('canvas')
      const blob = await new Promise(resolve => canvas.toBlob(resolve))
      const data = new DataTransfer()
      data.items.add(new File([blob], 'paste.png', { type: blob.type }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      return canvas.toDataURL().split(',')[1]
    })
    await expect(page.getByTestId('attach-tray').locator('li')).toHaveCount(1)
    const chooser = page.waitForEvent('filechooser')
    await click(button('添加附件'))
    await (await chooser).setFiles({ name: 'picked.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await expect(page.getByTestId('attach-count')).toHaveText('2 / 4 张')
    await checkToolbar()
    await click(button('发送'))
    await expect(page.getByTestId('bubble-images').last().locator('img')).toHaveCount(2)
    expect(failures).toEqual([])
    console.log(width, 'passed')
  } catch (error) {
    console.log(failures, (await page.locator('body').innerText()).slice(0,900))
    throw error
  } finally {
    await browser.close()
  }
}
for (const [width, height] of [[1440,960],[375,980],[768,1024],[1280,900]]) await checkWidth(width,height)
