import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
const browser = await chromium.launch()
const base = 'http://127.0.0.1:5186/chat-lab/frame.html?mode=rules&seed=810&at=1798500000000'
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 140)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 120))
  })
  page.on('request', (r) => {
    if (
      /^https?:/.test(r.url()) &&
      (!r.url().startsWith('http://127.0.0.1:5186/') || r.url().includes('/api/'))
    )
      errors.push(r.url())
  })
  const open = async (scene, chat = 'group', width = 390, extra = '') => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(base + '&scene=' + scene + '&chat=' + chat + extra + '#/p/cadora/' + chat)
    await page.locator('[role=log]').waitFor()
    await page.evaluate(() => window.dispatchEvent(new Event('chat-release-follow')))
  }
  const msg = (id) => page.locator('[data-message-id="' + id + '"]').last()
  for (const chat of ['group', 'pm']) {
    await open('plans', chat)
    const plan = msg('cad-plan-ready')
    const pick = plan.getByRole('radio', { name: /保留摘录/ })
    await pick.click()
    assert.equal(await pick.getAttribute('aria-checked'), 'true')
    await plan.getByRole('button', { name: '预览答复' }).click()
    const preview = plan.locator('[data-plan-answer=preview]')
    assert.match(await preview.innerText(), /已答 2 \/ 2/)
    assert.match(await preview.innerText(), /保留摘录/)
    await preview.getByRole('button', { name: '返回修改' }).click()
    await plan.locator('[data-plan-answer=asking]').waitFor()
    await msg('cad-pm-plan-old').locator('.lc-archive').waitFor()
    await open('cards', chat)
    const quick = msg('lab-simple')
    await quick.locator('.lc-quick').waitFor()
    await quick.getByRole('button', { name: '一起检查' }).click()
    await quick
      .getByText(/已选择|一起检查/)
      .first()
      .waitFor()
    await quick.locator('.lc-quick').waitFor({ state: 'detached' })
    await open('dispatch', chat)
    const assignment = msg('lab-edge-5')
    assert.equal(await assignment.locator('.lc-assignment').count(), 2)
    // The message can arrive before the member directory. Wait for the resolved name.
    await assignment.locator('.lc-owner').first().getByText(/折纸/).waitFor()
    await assignment.getByRole('button', { name: '分工与依赖' }).click()
    await assignment.locator('.iris-dispatch-details').waitFor()
    await assignment.getByRole('button', { name: '收起详情' }).click()
    await open('dev', chat)
    const stopped = msg('cad-stopped')
    assert.equal(await stopped.locator('pre').count(), 0)
    await stopped.getByRole('button', { name: '看日志' }).click()
    assert.match(await stopped.locator('pre').innerText(), /TS2339/)
    await stopped.getByRole('button', { name: '收起日志' }).click()
    console.log('通过', chat, '答复、预览、历史方案、快捷回复、派工、日志')
  }
  await open('media', 'group', 320, '&dark=1')
  const proto = msg('group:cadora-design')
  await proto.locator('.lc-shots button[aria-expanded=false]').click()
  assert.ok((await proto.locator('img').count()) >= 10)
  await open('verify', 'group', 1360)
  const merge = msg('cad-merge-confirmation')
  assert.match(await merge.locator('.lc-merge').innerText(), /3 项未验证/)
  await merge.getByRole('button', { name: /查看完整报告/ }).click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await open('field', 'group', 1360, '&cards=0')
  assert.equal(await page.locator('[data-chat-choice],.lc-assignment').count(), 0)
  console.log('通过：缩略图展开、未验证合并报告、切回原卡片')
  await open('review', 'group', 390)
  await msg('cad-plan-ready').locator('[data-plan-answer]').waitFor()
  const author = msg('cad-plan-ready').locator('[data-slot="message-head"] > span:first-child')
  assert.ok(
    await author.evaluate((el) => el.clientHeight < 30 && el.scrollWidth <= el.clientWidth + 1),
    '方案师名称应完整且单行',
  )
  for (const width of [1360, 390, 320]) {
    await open('pm-reading', 'pm', width, width === 320 ? '&dark=1' : '')
    const report = msg('lab-pm-reading-11')
    await report.locator('.pm-source-report').waitFor()
    await report.locator('[data-slot=message-head]').getByText(/浮标/).waitFor()
    assert.equal(await report.locator('[data-slot=message-avatar]').count(), 1)
    assert.match(await report.locator('[data-slot=message-head]').innerText(), /浮标/)
    const background = async (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor)
    const pm = msg('lab-pm-reading-6')
    assert.equal(await background(pm.locator('[data-slot=message-bubble]')), 'rgba(0, 0, 0, 0)')
    assert.notEqual(
      await background(msg('lab-pm-reading-5').locator('[data-slot=message-bubble]')),
      'rgba(0, 0, 0, 0)',
    )
    assert.equal(await pm.locator('time:visible').count(), 1)
    assert.equal(await report.getByLabel('证据摘要').count(), 0)
    await report.getByRole('button', { name: '查看完整报告' }).click()
    await page.getByRole('dialog').getByText('复用缓存后对比启动耗时').waitFor()
    await page.keyboard.press('Escape')
    const alerts = page.locator('[data-core-card=anomaly]')
    assert.equal(await alerts.count(), 2)
    await alerts
      .last()
      .getByText(/相同提醒共 2 次/)
      .waitFor()
    await alerts.last().getByRole('button', { name: '查看详情' }).click()
    await page
      .getByRole('dialog')
      .getByText(/两项任务都依赖/)
      .waitFor()
    await page.keyboard.press('Escape')
    await alerts.last().getByRole('button', { name: '我知道了' }).click()
    await alerts
      .last()
      .getByText(/已知悉/)
      .waitFor()
  }
  await open('pm-reading', 'group')
  await msg('lab-pm-reading-11').getByLabel('证据摘要').waitFor()
  assert.equal(await page.locator('[data-pm-row]').count(), 0)
  console.log('通过：PM 无气泡回复、成员署名、报告、告警与群聊隔离')
  for (const width of [320, 390, 768, 1360]) {
    const linkStyles = []
    for (const channel of ['pm', 'group']) {
      await open('pm-turns', channel, width, width === 320 ? '&dark=1' : '')
      const followup = msg('lab-export-choice')
      await followup.locator('[data-decision-card]').waitFor()
      assert.equal(await followup.getAttribute('data-decision-followup'), 'true')
      assert.equal(await followup.locator('[data-slot=message-head]').count(), 0)
      const card = followup.locator('[data-decision-card]')
      const row = msg('lab-pm-density-5')
      const link = row.locator('[data-task-chip="T-96105"]')
      await card.getByRole('button', { name: /先合并配置/ }).waitFor()
      await page.evaluate(() => document.fonts.ready)
      await page.mouse.move(0, 0)
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-slot=message-bubble] button[data-task-chip]')
        return el && getComputedStyle(el).textDecorationLine === 'underline'
      })
      linkStyles.push(
        await link.evaluate((el) => {
          const css = getComputedStyle(el)
          return [css.color, css.textDecorationLine, css.textUnderlineOffset]
        }),
      )
      assert.equal(await card.locator('[data-chat-choice]').count(), 3)
      if (width <= 768) {
        assert.ok(
          await card
            .locator('[data-chat-choice]')
            .evaluateAll((items) => items.every((item) => item.getBoundingClientRect().height >= 44)),
        )
      } else {
        await row.locator('[data-quote-content]').hover()
        const toolbar = row.locator('[data-quote-toolbar]')
        await toolbar.getByRole('button', { name: '引用', exact: true }).hover()
        const box = await toolbar.boundingBox()
        assert.ok(box.y + box.height <= (await card.boundingBox()).y + 1, '引用工具条不能盖住决策卡')
      }
      if (width === 390 || width === 1360) {
        await card.getByRole('button', { name: /先合并配置/ }).click()
        await card
          .getByText(/已选择/)
          .first()
          .waitFor()
        await link.waitFor({ state: 'visible' })
      }
    }
    assert.deepEqual(linkStyles[0], linkStyles[1], width + 'px 下跨会话任务编号样式应一致')
  }
  console.log('通过：跨端任务链接、触控高度、悬浮工具条和模拟决策')
  for (const width of [320, 390, 768]) {
    await open('edge', 'pm', width)
    const long = msg('lab-markdown').locator('[data-slot=message-bubble]')
    await long.waitFor()
    assert.ok(
      await long.evaluate(
        (el) => el.getBoundingClientRect().width <= el.closest('.quote-bot-lane').clientWidth + 1,
      ),
      width + 'px 长路径和代码块不得撑宽消息',
    )
  }
  const cases = ['media', 'dispatch', 'plans', 'cards', 'verify', 'status', 'dev', 'review']
  for (const scene of cases)
    for (const chat of ['group', 'pm']) {
      await open(scene, chat, 320, '&dark=1')
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      })
      const spill = await page.locator('[role=log]').evaluate((l) => l.scrollWidth - l.clientWidth)
      if (spill > 2) errors.push([scene, chat, '横向溢出', spill])
    }
  console.log('320px 深色', cases.length * 2, '组')
  assert.deepEqual(errors.slice(0, 8), [])
} finally {
  await browser.close()
}
