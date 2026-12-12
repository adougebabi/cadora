// Build with VITE_DATA=mock, then run node web/e2e/t59-framework.mjs <screenshot-dir>.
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
const press = (locator, key) => usePdfCapture
  ? locator.evaluate((element, name) => element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })), key)
  : locator.press(key === ' ' ? 'Space' : key)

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
    const scratch = await mkdtemp(join(tmpdir(), 'framework-capture-'))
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
    const content = await page.evaluate(() => {
      const visible = (element) => element.getClientRects().length > 0
      const measured = document.querySelectorAll('.framework-main, .framework-nav-sheet, .framework-side-scroll, .framework-board-scroll, .framework-chat-log, .framework-compose')
      return {
        width: innerWidth,
        document: document.documentElement.scrollWidth,
        overflowing: [...measured].filter((element) => visible(element) && element.scrollWidth > element.clientWidth + 1)
          .map((element) => element.className),
      }
    })
    expect(content.document).toBeLessThanOrEqual(content.width)
    expect(content.overflowing).toEqual([])
  }
  try {
    await page.goto(`${origin}/#/t-59`)
    const heading = page.getByRole('heading', { name: 'Cadora · 研发项目组' })
    const board = page.getByRole('tab', { name: '任务看板 (3)' })
    const chat = page.getByRole('tab', { name: '群聊' })
    const nav = page.getByRole('complementary', { name: '项目导航' })
    const navButton = page.getByRole('button', { name: '打开项目导航' })
    await expect(board).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('暂无待合并任务')).toBeAttached()
    await expect(page.getByText('已达 11 次运行上限 · 需介入')).toBeVisible()
    await expect(page.getByRole('progressbar', { name: '当前运行进度' })).toHaveAttribute('aria-valuenow', '75')

    for (const theme of ['dark', 'light']) {
      if (theme === 'light') {
        await click(page.getByRole('button', { name: '切换到浅色模式' }))
        await expect(page.locator('html')).not.toHaveClass(/dark/)
      } else {
        await expect(page.locator('html')).toHaveClass(/dark/)
      }
      await noOverflow()
      await shot(theme, 'board')
      if (mobile && out) {
        await page.locator('.framework-board-scroll').evaluate((element) => { element.scrollTop = element.scrollHeight })
        await shot(theme, 'board-lower')
        await page.locator('.framework-board-scroll').evaluate((element) => { element.scrollTop = 0 })
      }
      if (mobile) await click(navButton)
      await expect(nav.getByRole('searchbox')).toBeVisible()
      await expect(nav.getByText('8 项待处理')).toBeVisible()
      await expect(nav.getByText('1 阻塞')).toHaveCount(2)
      await expect(nav.getByText('2 运行中')).toBeVisible()
      await expect(nav.getByText('Alex (编排管理员)')).toBeVisible()
      if (mobile) {
        await noOverflow()
        await expect(page.locator('.framework-nav-sheet')).not.toHaveAttribute('data-starting-style', '')
        await shot(theme, 'navigation')
        await click(nav.getByRole('button', { name: '关闭项目导航' }))
        await expect(nav).toHaveCount(0)
      }
      const before = await heading.boundingBox()
      await click(chat)
      await expect(chat).toHaveAttribute('aria-selected', 'true')
      expect(await heading.boundingBox()).toEqual(before)
      await expect(page.getByText('派工说明 · 验收标准 4 条 (T-49)')).toBeVisible()
      await expect(page.getByText('QA Bot | 验收智能体')).toBeAttached()
      await expect(page.getByText('exit status 1', { exact: false }).last()).toBeAttached()
      await noOverflow()
      if (mobile) {
        const rows = await page.locator('.framework-shortcuts button').evaluateAll((buttons) => new Set(buttons.map((button) => button.offsetTop)).size)
        expect(rows).toBeGreaterThan(1)
      }
      await shot(theme, 'chat')
      if (mobile && out) {
        await page.getByRole('log').evaluate((element) => { element.scrollTop = element.scrollHeight })
        await shot(theme, 'chat-lower')
        await page.getByRole('log').evaluate((element) => { element.scrollTop = 0 })
      }
      await click(board)
    }

    await click(page.getByRole('button', { name: '需人工介入 (1)' }))
    await expect(page.getByText('任务卡片与详情显示标签并筛选')).toHaveCount(0)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: '需人工介入 (1)' })).toHaveAttribute('aria-pressed', 'true')
    await click(page.getByRole('button', { name: '全部 (2)' }))
    await fill(page.getByRole('searchbox', { name: '筛选任务、负责人或标签' }), 'T-48')
    await expect(page.getByText('任务详情加跳过设计')).toHaveCount(0)
    await click(page.getByRole('button', { name: '查看 Trace', exact: true }))
    await expect(page.getByRole('dialog')).toContainText('已完成 3/4 个运行步骤')
    if (usePdfCapture) {
      await page.getByRole('dialog').evaluate((element) => {
        const target = element.contains(document.activeElement) ? document.activeElement : element
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
    } else {
      await page.keyboard.press('Escape')
    }
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await click(page.getByRole('button', { name: '新建任务' }))
    await fill(page.getByRole('textbox', { name: '任务标题' }), '校对移动端导航')
    await click(page.getByRole('dialog').getByRole('button', { name: '新建任务' }))
    await expect(page.getByText('校对移动端导航')).toBeVisible()
    const handle = page.getByRole('button', { name: /排序 T-51/ })
    await press(handle, ' ')
    await press(handle, 'ArrowUp')
    await press(handle, ' ')
    await expect(page.getByRole('region', { name: '待办', exact: true }).getByRole('listitem').first()).toContainText('T-51')
    await click(page.getByRole('button', { name: '再给 2 次机会' }))
    await expect(page.getByText('已增加 2 次运行机会')).toBeVisible()

    await click(chat)
    await click(page.getByText('派工说明 · 验收标准 4 条 (T-49)'))
    await expect(page.getByText('已有任务的队列状态保持一致')).toBeVisible()
    await click(page.getByRole('button', { name: 'T-48 运行中' }))
    await expect(page.getByText('第 2 次运行，已完成 75%，正在验证任务标签筛选')).toBeVisible()
    await click(page.getByRole('button', { name: '指派 Codex Bot' }))
    const editor = page.getByRole('textbox', { name: /说点什么/ })
    await expect(editor).toHaveValue('@Codex Bot ')
    await fill(editor, '请完成标签筛选检查')
    await press(editor, 'Enter')
    await expect(page.getByRole('log')).toContainText('请完成标签筛选检查')
    expect(failures).toEqual([])
    process.stdout.write(`${width}px passed\n`)
  } finally {
    await browser.close()
  }
}

for (const [width, height] of [[375, 900], [768, 1024], [1280, 900]]) await checkWidth(width, height)
