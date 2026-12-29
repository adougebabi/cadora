// cadora: T-842 C1, C2, C3, C4, C5, C6
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { expect as baseExpect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'

const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const launch = require(evidenceDir ? resolve(evidenceDir, 'browser.cjs') : '../../../internal/space/browser.cjs')
const expect = baseExpect.configure({ timeout: 9000 })
const { base, close } = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const sizes = [[375, 812], [768, 1024], [1024, 768], [1280, 900], [1440, 900]]
const settingsPath = '/settings/cadora-issues'
const started = Date.now()
let browser
let page

const section = () => page.locator('section').filter({
  has: page.getByRole('heading', { name: 'Cadora 问题反馈', exact: true }),
})
const button = (name, scope = section()) => scope.getByRole('button', { name, exact: true })
const link = (name, scope = section()) => scope.getByRole('link', { name, exact: true })
const requests = () => page.evaluate(() => window.__cadoraMockRequests.slice())
const clearRequests = () => page.evaluate(() => { window.__cadoraMockRequests.length = 0 })
const countSettingsRequests = async () => (await requests()).filter(path => path === settingsPath).length

async function open(scenario = '') {
  await page?.close()
  page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async code => { window.__copiedDeviceCode = code } },
    })
  })
  await page.goto(`${base}/#/settings${scenario ? `?mock-scenario=${scenario}` : ''}`)
  await expect(section(), `${scenario || '默认场景'}应打开反馈设置`).toBeVisible()
  await expect.poll(countSettingsRequests, '预览应实际查询反馈设置').toBeGreaterThan(0)
}

async function assertLayout(state) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const result = await section().evaluate(el => {
      const main = el.closest('main')
      const root = document.scrollingElement
      const controls = [...el.querySelectorAll('button, a[href]')].filter(control => control.checkVisibility())
      return {
        overflow: Math.max(root.scrollWidth - root.clientWidth, main.scrollWidth - main.clientWidth),
        primary: controls.filter(control => control.dataset.buttonVariant === 'primary').length,
        outside: [...el.querySelectorAll('*')].filter(node => {
          const box = node.getBoundingClientRect()
          return box.width > 0 && (box.left < -1 || box.right > innerWidth + 1)
        }).map(node => node.outerHTML.slice(0, 120)),
        rows: [...el.querySelectorAll('[role="toolbar"]')].map(row =>
          [...row.querySelectorAll('button, a[href]')].map(control => {
            const { top, left, right } = control.getBoundingClientRect()
            return { top, left, right, text: control.textContent.trim(), limit: row.getBoundingClientRect().right }
          })),
        smallControls: controls.filter(control => {
          const box = control.getBoundingClientRect()
          return box.width < 44 || box.height < 44
        }).map(control => control.textContent.trim()),
      }
    })
    const detail = `${width}px ${state} ${JSON.stringify(result)}`
    assert.ok(result.overflow <= 0 && !result.outside.length, `C4 横向溢出 ${detail}`)
    assert.ok(result.primary <= 1, `C4 实心主按钮最多一个 ${detail}`)
    assert.ok(result.rows.every(row => row.every((control, i) =>
      Math.abs(control.top - row[0].top) < 1 && control.right <= control.limit + 1
      && (!i || control.left >= row[i - 1].right))), `C4 同一操作区的控件应在同一行且互不重叠 ${detail}`)
    if (width <= 768) assert.deepEqual(result.smallControls, [], `C4 触控区尺寸 ${detail}`)
    // C5: every actual authorization view is rendered without the removed controls.
    await expect(section().locator('input[type="password"]')).toHaveCount(0)
    await expect(section()).not.toContainText(/个人访问令牌|保存令牌|清除令牌/)
  }
}

try {
  browser = await launch()

  await open()
  await expect(section(), 'C1 默认应有 GitHub 账号连接入口').toContainText('连接 GitHub 账号')
  for (const text of ['只申请目标仓库的 Issues 权限', 'Issue 作者是连接的 GitHub 账号', '本机所有项目共用这一个账号', '手动提交']) {
    await expect(section()).toContainText(text)
  }
  await assertLayout('未连接')
  await clearRequests()
  await button('连接 GitHub 账号').click()
  assert.ok((await requests()).includes('POST /settings/cadora-issues/github/connect'), 'C1 应发起设备码授权')
  const device = section().locator('code')
  await expect(device, 'C1 应显示 8 位设备码').toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  const code = await device.textContent()
  const verification = link('打开 GitHub 授权页').or(button('打开 GitHub 授权页'))
  await expect(verification).toHaveAttribute('href', 'https://github.com/login/device')
  await expect(verification).toHaveAttribute('target', '_blank')
  const countdown = section().getByRole('timer')
  await expect(countdown).toHaveText(/剩余时间 \d+:\d{2}/)
  const time = await countdown.textContent()
  await button('复制设备码').click()
  await expect.poll(() => page.evaluate(() => window.__copiedDeviceCode)).toBe(code)
  await expect(countdown, 'C1 等待期间剩余时间应递减').not.toHaveText(time)
  await expect(section(), 'C1 无需刷新即可显示已连接账号').toContainText('cadora-demo')
  await expect(section().locator('time')).toHaveAttribute('datetime', /^\d{4}-/)
  await expect(device).toHaveCount(0)
  await assertLayout('已连接')
  await clearRequests()
  // Observe a full fallback interval once the state is connected.
  await page.waitForTimeout(3250)
  assert.equal(await countSettingsRequests(), 0, 'C1 离开等待状态应停止轮询')

  const disconnect = button('断开连接')
  await disconnect.click()
  const confirmation = page.getByRole('alertdialog')
  await expect(confirmation).toContainText('反馈立即改为手动提交')
  await expect(confirmation).toContainText('本机保存的授权会删除')
  await expect(link('在 GitHub 上撤销授权', confirmation)).toHaveAttribute('href', 'https://github.com/settings/apps/authorizations')
  await button('断开连接', confirmation).click()
  await expect(confirmation).toHaveCount(0)
  await expect(section()).toContainText('未连接 GitHub')
  await expect(section()).toContainText('手动提交')
  await expect(button('连接 GitHub 账号')).toBeEnabled()
  assert.ok((await requests()).includes('DELETE /settings/cadora-issues/github'), 'C3 应断开已保存的连接')
  await page.evaluate(() => { location.hash = '#/p/mist-tide/settings?tab=feedback' })
  await expect(page.getByRole('main'), 'C3 项目反馈也应回到手动模式').toContainText('还没有连接 GitHub')

  await open('auth-pending')
  await expect(section()).toContainText('等待 GitHub 授权')
  await assertLayout('等待中')
  await clearRequests()
  await expect.poll(countSettingsRequests, {
    timeout: 5000, intervals: [100, 250], message: 'C1 无推送的等待状态仍应查询反馈设置',
  }).toBeGreaterThan(0)
  await button('取消连接').click()
  await expect(button('连接 GitHub 账号')).toBeEnabled()
  assert.ok((await requests()).includes('DELETE /settings/cadora-issues/github/connect'), 'C1 应取消待授权会话')

  await open('auth-denied')
  await expect(section()).toContainText('GitHub 授权已被拒绝')
  await assertLayout('授权被拒绝')
  await button('连接 GitHub 账号').click()
  await expect(section()).toContainText('等待 GitHub 授权')
  await expect(section(), 'C2 授权被拒绝后应在原处出现具体原因').toContainText('GitHub 授权已被拒绝')
  await expect(button('连接 GitHub 账号')).toBeEnabled()

  await open('auth-expired')
  await expect(section()).toContainText('等待 GitHub 授权')
  await expect(section(), 'C2 应通过轮询发现设备码过期').toContainText('设备码已过期')
  await expect(button('连接 GitHub 账号')).toBeEnabled()

  await open('auth-reauth')
  await expect(section()).toContainText('授权已失效')
  await expect(section()).toContainText('GitHub 授权已过期')
  await assertLayout('授权失效')
  await button('重新连接 GitHub').click()
  await expect(section()).toContainText('等待 GitHub 授权')

  await open('auth-unavailable')
  await expect(section()).toContainText('此版本未配置 GitHub App')
  await expect(section()).toContainText('手动提交')
  await expect(section().getByRole('button', { name: /连接 GitHub/ })).toHaveCount(0)
  await assertLayout('未配置 App')

  await open('issue-failed')
  await button('测试连接').click()
  const failure = section().getByRole('status')
  await expect(failure, 'C6 测试连接失败应在反馈设置里显示具体原因').toContainText('GitHub 拒绝访问目标仓库。')
  assert.match(await failure.textContent(), /目标仓库。\n请检查 GitHub App 是否可以访问 adougebabi\/cadora。\n确认仓库权限后，再测试连接。/)
  assert.equal(await failure.locator('span').evaluate(el => getComputedStyle(el).whiteSpace), 'pre-wrap', 'C6 多行原因应保留换行')
  // The mock push channel exercises the production topic invalidator.
  await expect.poll(() => page.evaluate(() => typeof window.__cadoraMockEmitTopics)).toBe('function')
  await clearRequests()
  await page.evaluate(() => window.__cadoraMockEmitTopics(['issues']))
  await expect.poll(countSettingsRequests, 'C6 issues 通知应请求反馈设置').toBe(1)
  assert.deepEqual(await requests(), ['query:cadoraIssueSettings', settingsPath], 'C6 issues 通知只应请求反馈设置')
  console.log('T-842 C1–C6 通过')
} catch (error) {
  const diagnostics = await page?.locator('body').innerText({ timeout: 1000 }).catch(() => '(页面文本不可读取)')
  const actualRequests = await requests().catch(() => [])
  console.error(`已运行 ${Date.now() - started}ms，页面 ${page?.url()}，mock 请求 ${JSON.stringify(actualRequests)}\n${diagnostics?.slice(0, 3000)}`)
  throw error
} finally {
  try {
    await browser?.close()
  } finally {
    close()
  }
}
