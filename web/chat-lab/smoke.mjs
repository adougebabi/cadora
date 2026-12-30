import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { presets } from './catalog.ts'

const base = 'http://127.0.0.1:5186/chat-lab/'
const b = await chromium.launch()
try {
  const page = await b.newPage({ viewport: { width: 1440, height: 930 } })
  const issues = []
  page.on('pageerror', (e) => issues.push(String(e).slice(0, 180)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') issues.push(msg.text().slice(0, 180))
  })
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (/^https?:$/.test(u.protocol) && (u.origin !== new URL(base).origin || u.pathname.startsWith('/api/')))
      issues.push('网络请求 ' + u.pathname)
  })
  const open = async (q) => {
    await page.goto(base + '?' + q)
    const frame = page.frameLocator('iframe').last()
    await frame.locator('[role=log]').waitFor({ timeout: 25000 })
    return frame
  }
  if (!process.env.SCENES_ONLY) {
    const assertRail = async (rail) => {
      const { top, bottom, ratio, dotOffset } = await rail.evaluate((el) => {
        const viewport = el.closest('#group-chat-scroll').getBoundingClientRect()
        const line = el.querySelector('.gt-track').getBoundingClientRect()
        const dots = el.querySelectorAll('.gt-point')
        const first = dots[0].getBoundingClientRect()
        const last = dots[dots.length - 1].getBoundingClientRect()
        const fits = el.querySelector('.gt-rail').scrollHeight <= el.clientHeight
        return {
          top: line.top - viewport.top,
          bottom: viewport.bottom - line.bottom,
          ratio: line.height / viewport.height,
          dotOffset: fits ? first.top - line.top - (line.bottom - last.bottom) : 0,
        }
      })
      assert.ok(Math.abs(top - bottom) <= 1, '轨道不居中 ' + [top, bottom])
      assert.ok(ratio >= 0.349 && ratio <= 0.401, '轨道比例超出范围 ' + ratio)
      assert.ok(Math.abs(dotOffset) <= 1, '首尾节点上下留白不对称')
    }
    const review = await open('scene=review&device=390&pair=1&at=1798500000000')
    const timeline = review.getByRole('navigation', { name: /群聊时间轴/ })
    const count = async (n) =>
      review.getByRole('navigation', { name: '群聊时间轴，' + n + ' 项待处理' }).waitFor({ timeout: 8000 })
    await count(4)
    const originalFrame = page.frameLocator('iframe').first()
    await originalFrame.locator('[role=log]').waitFor()
    assert.equal(await originalFrame.locator('.group-timeline').count(), 0)
    assert.equal(await page.locator('aside .timeline').count(), 0)
    const reply = timeline.getByRole('button', { name: /答复问题/ })
    const opacity = () => timeline.evaluate((el) => getComputedStyle(el).opacity)
    assert.equal(await opacity(), '0')
    const geometry = () =>
      review
        .locator('[role=log]')
        .evaluate((el) => [el.clientWidth, el.scrollHeight, el.getBoundingClientRect().left])
    const before = await geometry()
    // The empty portion of the left gutter above the track must also reveal it.
    await review.locator('#group-chat-scroll').hover({ position: { x: 6, y: 42 } })
    const waitOpacity = async (value) =>
      timeline.evaluate(async (el, v) => {
        for (let i = 0; i < 90; i++) {
          if (getComputedStyle(el).opacity === v) return
          await new Promise((resolve) => requestAnimationFrame(resolve))
        }
        throw Error('时间轴未切换至 ' + v)
      }, value)
    await waitOpacity('1')
    await reply.hover()
    await timeline.getByRole('tooltip').waitFor()
    await assertRail(timeline)
    assert.deepEqual(before, await geometry())
    await page.mouse.move(25, 40)
    await waitOpacity('0')
    await reply.click()
    const target = review.locator('[data-message-id="cad-plan-ready"]')
    const y = await target.evaluate((el) => el.getBoundingClientRect().top)
    assert.ok(y > 50 && y < 200, '长卡片标题应在视口上部，实际 ' + y)
    assert.equal(await timeline.locator('[data-pending=false]').count(), 2)
    const point = timeline.getByRole('button', { name: /待决策/ })
    await point.focus()
    await point.press('Enter')
    await review
      .locator('[data-decision-card="D-49-group"]')
      .getByRole('button', { name: /暂停排查/ })
      .click()
    await count(3)
    assert.equal(await timeline.locator('[data-pending=false]').count(), 3)
    await page.getByLabel('筛选任务').selectOption('T-60')
    await review.locator('[data-thread-chip]').first().waitFor()
    await count(1)
    assert.equal(await timeline.locator('button').count(), 1)
    await assertRail(timeline)
    const desktop = await open('scene=field&device=1440')
    const old = desktop.locator('[data-anchor-id="lab-field-21"]')
    await old.click()
    await assertRail(desktop.locator('.group-timeline'))
    const compact = await desktop.locator('[data-message-id="lab-field-21"] .chat-archive').evaluate((el) => {
      const row = el.closest('[data-message-id]')
      const keys = el.getAnimations().flatMap((a) => a.effect.getKeyframes())
      return {
        narrow: el.offsetWidth < row.offsetWidth,
        tinted: keys.some((k) => k.backgroundColor),
        framed: keys.some((k) => k.boxShadow || k.outline) || row.getAnimations().length > 0,
      }
    })
    assert.deepEqual(compact, { narrow: true, tinted: true, framed: false })
    await open('scene=closed')
    assert.equal(await review.locator('.group-timeline').count(), 0)
    await open('scene=waiting')
    await count(2)
    assert.equal(await timeline.getByRole('button', { name: /T-833/ }).count(), 0)
    await open('scene=cards&chat=pm&dark=1')
    assert.equal(await review.locator('.group-timeline').count(), 0)
    console.log('通过：群聊内时间轴、原版隔离、已处理状态、任务筛选、键盘定位和 PM 隔离')
    const phone = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    await phone.goto(base + 'frame.html?mode=rules&scene=review#/p/cadora/group')
    const rail = phone.locator('.group-timeline')
    await rail.waitFor()
    assert.equal(await phone.locator('[data-quote-toolbar]:visible').count(), 0)
    assert.equal(await rail.evaluate((el) => getComputedStyle(el).opacity), '0')
    await phone.getByRole('button', { name: '更多', exact: true }).tap()
    await phone.getByText('消息时间轴', { exact: true }).tap()
    await phone.locator('.group-timeline[data-open]').waitFor()
    await assertRail(rail)
    await rail.getByRole('button', { name: /答复问题/ }).tap()
    assert.equal(await rail.getAttribute('data-open'), null)
    await phone.close()
    const talk = await open('scene=talk&mode=rules&device=1100&seed=810')
    const bubble = talk.locator('.quote-bot-lane [data-quote-source]').last()
    const actions = bubble.locator('[data-quote-toolbar]')
    await bubble.hover()
    const placement = await actions.evaluate((bar) => {
      const content = bar.parentElement.querySelector('[data-quote-content]').getBoundingClientRect()
      const rect = bar.getBoundingClientRect()
      return {
        below: Math.abs(rect.top - content.bottom) <= 1 && Math.abs(rect.left - content.left) <= 1,
        compact: rect.width === 100 && rect.height === 32,
        iconSize: bar.querySelector('svg').getBoundingClientRect().width,
        background: getComputedStyle(bar).backgroundColor,
        buttons: [...bar.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')),
      }
    })
    assert.deepEqual(placement, {
      below: true,
      compact: true,
      iconSize: 15,
      background: 'rgba(0, 0, 0, 0)',
      buttons: ['引用', '复制', '转任务'],
    })
    await actions.getByRole('button', { name: '引用' }).click({ timeout: 5000 })
    await talk.getByTestId('composer-quote').waitFor({ timeout: 5000 })
    console.log('通过：桌面引用工具条、引用到输入框、触屏隐藏')
    const rules = await open('scene=closed&pair=1&device=390')
    const original = page.frameLocator('iframe').first()
    await original.locator('[role=log]').waitFor()
    assert.equal(await rules.locator('.chat-brief').count(), 2)
    assert.equal(await original.locator('.chat-brief').count(), 0)
    assert.equal(await rules.locator('.chat-processes details[data-status-process]').count(), 2)
    const report = rules.getByRole('button', { name: '打开完整验收报告' }).first()
    await report.click()
    await rules.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    await page.getByLabel('筛选任务').selectOption('T-810')
    await rules.locator('[data-thread-chip]').first().waitFor({ timeout: 8000 })
    assert.equal(await rules.locator('[role=log]').getByText('T-841', { exact: true }).count(), 0)
    await rules.locator('[role=log]').waitFor()
    assert.equal(await rules.locator('.chat-processes details[data-status-process]').count(), 0)
    await page.getByRole('button', { name: '实验设置' }).click()
    await page.getByLabel('验收简述').uncheck()
    await rules.locator('[data-acceptance=failed]').first().waitFor()
    assert.equal(await rules.locator('.chat-brief').count(), 0)
    await page.getByRole('button', { name: '数据', exact: true }).click()
    await page.locator('dialog[open] details').first().waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '对齐消息' }).click()
    await page.getByRole('button', { name: '仅排版', exact: true }).click()
    await page.frameLocator('iframe').last().locator('[data-acceptance=failed]').first().waitFor()
    assert.equal(await page.frameLocator('iframe').last().locator('.chat-processes').count(), 0)
    const field = await open('scene=field&device=320&dark=1')
    await field.locator('[data-dispatch=auto-wait]').waitFor()
    await field.locator('.gt-point[data-pending=true]').first().waitFor()
    assert.equal(await field.locator('html.dark').count(), 1)
    const lastReport = field.locator('.chat-brief').last()
    assert.match(await lastReport.innerText(), /1 项检查出错/)
    assert.doesNotMatch(await lastReport.innerText(), /项未通过|locator.waitFor/)
    await lastReport.getByRole('button', { name: '打开完整验收报告' }).click()
    await field.getByRole('dialog').waitFor()
    assert.match(await field.getByRole('dialog').innerText(), /locator.waitFor|git rev-parse/)
    await page.keyboard.press('Escape')
    const widthError = await field.locator('[role=log]').evaluate((el) => el.scrollWidth - el.clientWidth)
    if (widthError > 2) issues.push('320px 长图模拟横溢 ' + widthError)
    const press = await open('scene=dispatch&chat=pm&device=390')
    await press.getByText('暂无可显示的派工记录').waitFor()
    console.log('通过：对照、验收报告、筛选、独立开关、数据检查')
  }
  const cases = []
  if (!process.env.UI_ONLY)
    for (const [i, [scene]] of presets.entries()) {
      for (const chat of ['group', 'pm']) {
        const q = new URLSearchParams({
          scene,
          chat,
          mode: 'rules',
          dark: i % 2 ? '1' : '0',
          at: '1798500000000',
        })
        if (!['stress', 'history', 'mixed'].includes(scene)) q.set('n', '24')
        const width = chat === 'pm' ? 390 : i % 2 ? 1360 : 1100
        await page.setViewportSize({ width, height: 844 })
        const before = issues.length
        try {
          await page.goto(base + 'frame.html?' + q + '#/p/cadora/' + chat)
          if (scene === 'empty') await page.locator('[data-chat-layout]').first().waitFor()
          else await page.locator('[role=log]').waitFor({ timeout: 25000 })
          await page.evaluate(async () => {
            await document.fonts.ready
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          })
          const info = await page.evaluate(() => {
            const log = document.querySelector('[role=log]')
            return [
              log?.querySelectorAll(':scope>li').length || 0,
              log ? log.scrollWidth - log.clientWidth : 0,
              document.body.innerText.includes('这条消息无法显示'),
            ]
          })
          if (info[2] || info[1] > 2 || (scene !== 'empty' && !info[0]))
            issues.push('检查内容 ' + info.join('/'))
          if (scene === 'stress') console.log('压力样本', chat, info)
        } catch (err) {
          issues.push(String(err).slice(0, 145))
        }
        if (issues.length > before) console.log(scene, chat, issues.slice(before, before + 2))
        cases.push(q)
      }
    }
  console.log(cases.length + ' 组页面，错误 ' + issues.length)
  assert.deepEqual(issues.slice(0, 5), [])
} finally {
  await b.close()
}
