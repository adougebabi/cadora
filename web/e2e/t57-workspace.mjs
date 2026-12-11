// Run against the mock preview: node e2e/t57-workspace.mjs <baseURL> <screenshotsDir>
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const [baseURL, output] = process.argv.slice(2)
const base = new URL('/', baseURL).href
await mkdir(output, { recursive: true })
const browser = await chromium.launch()
const errors = []

try {
  for (const width of [375, 768, 1280]) {
    for (const theme of ['dark', 'light']) {
      const context = await browser.newContext({ viewport: { width, height: width === 375 ? 1060 : width === 768 ? 1000 : 940 }, colorScheme: theme, hasTouch: width === 375, reducedMotion: 'reduce' })
      await context.route('**/api/**', async (route) => {
        errors.push('Unexpected live request: ' + route.request().url())
        await route.abort()
      })
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(error.message))
      const shot = (name) => page.screenshot({ path: join(output, `${name}-${width}-${theme}.png`), animations: 'disabled' })
      const noOverflow = async () => {
        const overflows = await page.locator('html, main').evaluateAll((elements) => elements.some((element) => element.scrollWidth > element.clientWidth + 1))
        assert(!overflows, `Page overflows horizontally at ${width}px in ${theme} mode`)
      }

      const topbar = page.getByTestId('workspace-topbar')
      const board = page.getByTestId('kanban-board')
      await page.goto(base)
      await board.waitFor()
      const topbarBounds = await topbar.boundingBox()
      assert.deepEqual(await board.locator(':scope > section').evaluateAll((lanes) => lanes.map((lane) => lane.dataset.lane)), ['todo', 'design', 'doing', 'merge'])
      if (width === 1280) assert(await board.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
      await page.getByText('Mac 的运行名额已满').waitFor()
      await noOverflow()
      await board.getByRole('progressbar', { name: '运行进度' }).first().waitFor()
      await shot('board')

      const stages = page.getByRole('group', { name: '按任务阶段筛选' })
      await stages.getByRole('button', { name: /^进行中/ }).click()
      assert.equal(await board.locator('[data-drag-handle]').count(), 0)
      await board.getByRole('progressbar', { name: '运行进度' }).first().waitFor()
      await board.getByText('Trace', { exact: true }).first().click()
      await board.getByText('已补充请求超时和错误映射').waitFor()
      if (width !== 1280) await shot('running')
      await stages.getByRole('button', { name: /^全部/ }).click()

      if (width === 1280) {
        const grip = board.locator('section[data-lane=todo] [data-drag-handle]').nth(1)
        const id = await grip.getAttribute('data-task-id')
        await grip.focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Space')
        await page.waitForFunction((taskId) => document.querySelector('[data-lane-list=todo] > li')?.dataset.taskId === taskId, id)
      }

      await page.getByRole('tab', { name: '群聊' }).click()
      const log = page.getByRole('log')
      await log.getByText('已核对 7 / 9 项检查').waitFor()
      await log.locator('pre').filter({ hasText: '✓ timeout fallback (3.0 s)' }).waitFor()
      assert.deepEqual(await topbar.boundingBox(), topbarBounds)
      await noOverflow()
      await shot('chat')

      const messages = page.getByRole('group', { name: '筛选群聊消息' })
      await messages.getByRole('button', { name: '派工', exact: true }).click()
      const dispatch = log.locator('li[data-message-id=g18]')
      await dispatch.getByRole('button', { name: '展开', exact: true }).click()
      await dispatch.getByRole('button', { name: '收起', exact: true }).click()
      await messages.getByRole('button', { name: '验收', exact: true }).click()
      await log.getByText('已核对 7 / 9 项检查').waitFor()
      assert.equal(await log.locator('pre').count(), 0)
      await messages.getByRole('button', { name: '全部消息' }).click()

      const shortcuts = page.getByRole('group', { name: '快捷消息' })
      if (width === 375) assert(await shortcuts.getByRole('button').evaluateAll((buttons) => new Set(buttons.map((button) => button.offsetTop)).size > 1))
      await shortcuts.getByRole('button', { name: '询问进度' }).click()
      const text = '请更新正在进行的任务进度和阻塞项'
      assert.equal(await page.getByRole('textbox', { name: '说点什么，默认发给 PM' }).inputValue(), text)
      await page.getByRole('button', { name: '发送', exact: true }).click()
      await log.getByText(text).waitFor()

      await page.getByRole('tab', { name: '任务看板' }).click()
      await board.waitFor()
      assert.deepEqual(await topbar.boundingBox(), topbarBounds)
      if (width < 1024) await page.getByRole('button', { name: '打开工作区导航' }).click()
      const nav = page.getByRole('navigation', { name: '工作区导航' })
      await nav.getByRole('link', { name: /公共收件箱.*待处理/ }).waitFor()
      await nav.getByRole('heading', { name: '智能体' }).waitFor()
      await nav.getByRole('link', { name: /^小澄 PM/ }).waitFor()
      await nav.getByText('5 条未读').waitFor()
      await nav.getByText('个人设置').waitFor()
      await noOverflow()
      if (width < 1024) await shot('navigation')
      const search = nav.getByRole('searchbox')
      await search.fill('不存在的项目')
      await nav.getByText('没有匹配的项目或智能体').waitFor()
      await search.clear()
      await nav.getByText('ael', { exact: true }).waitFor()
      if (width < 1024) await page.getByRole('button', { name: '关闭工作区导航' }).click()

      await page.getByRole('button', { name: theme === 'dark' ? '切换浅色模式' : '切换暗色模式' }).click()
      await page.waitForFunction((dark) => document.documentElement.classList.contains('dark') === dark, theme === 'light')
      await page.goto(base + `#/p/ael/group?tab=board&lane=merge&theme=${theme}`)
      await board.getByRole('heading', { name: '合并没有任务' }).waitFor()
      await noOverflow()
      if (width !== 1280) await shot('empty')
      await context.close()
    }
  }
  assert.deepEqual(errors, [])
  console.log('T-57 workspace checks passed at 375px, 768px, and 1280px in dark and light modes')
} finally {
  await browser.close()
}
