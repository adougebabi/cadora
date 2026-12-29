// cadora: T-833 C1
// 收件箱点开待拍板的决策卡：详情面板内有标题、问题正文（含问题所指的复盘原文）、全部选项及说明、推荐标记、
// 当前选择和后续动作；页面不横向溢出；选完后重新打开能看到我的选择。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const launch = require(evidenceDir ? evidenceDir + '/browser.cjs' : '../../../internal/space/browser.cjs')

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const cards = [
  {
    url: '/?inbox=investigation-proposal#/inbox', card: 'T-91015', heading: '调整展签批量套用流程',
    body: ['旧模板的展签会多出空白说明行'],
    options: [
      { label: '建任务', detail: '按这个建议建任务，交给开发 bot' },
      { label: '先不做', detail: '记在调查报告里，不建任务', recommended: true },
    ],
    choose: '先不做',
  },
  {
    url: '/#/inbox', card: '「T-745」反复出问题', heading: '「T-745」反复出问题',
    body: [
      'T-745 连续两次在详情加载完成前被判失败',
      '两次验收都读到了尚未渲染的详情',
      '先等问题正文和全部选项出现，再开始截图和测量', // the write-up the question refers to
      '如果第三次仍失败，停止派工',
    ],
    options: [
      { label: '先别派了', detail: '暂停本轮派工，保留分支和两次失败记录' },
      { label: '按新做法继续', detail: '沿用现有分支再派一次', recommended: true },
    ],
    choose: '按新做法继续',
  },
]

async function checkContent(page, detail, { heading, body, options }, name) {
  await detail.getByRole('heading', { name: heading }).waitFor({ timeout: 15000 })
  await detail.and(page.locator('[aria-busy="true"]')).waitFor({ state: 'detached', timeout: 15000 })
  const optionList = detail.getByRole('list', { name: '决策选项' })
  assert.equal(await optionList.getByRole('listitem').count(), options.length, `${name}：完整选项数量`)
  for (const option of options) {
    const row = optionList.getByRole('listitem').filter({ hasText: option.detail })
    assert.equal(await row.count(), 1, `${name}：选项「${option.label}」的说明`)
    assert.ok((await row.innerText()).includes(option.label), `${name}：说明和选项「${option.label}」在同一行`)
    assert.equal(await row.getByText('推荐', { exact: true }).count(), option.recommended ? 1 : 0, `${name}：推荐标记只在推荐项上`)
  }
  for (const text of body) {
    const line = detail.getByText(text)
    assert.equal(await line.count(), 1, `${name}：问题正文应有且只有一处「${text}」`)
    await line.scrollIntoViewIfNeeded()
    assert.ok(await line.isVisible(), `${name}：「${text}」可见`)
  }
  const overflow = await page.evaluate(() => {
    const pane = document.querySelector('.inbox-decision-reading')
    return [document.scrollingElement, pane].map(el => el.scrollWidth - el.clientWidth)
  })
  assert.ok(overflow.every(extra => extra <= 0), `${name}：页面和详情区都没有横向溢出（${overflow}）`)
}

const browser = await launch()
try {
  await Promise.all([[1280, 800], [375, 812]].map(async ([width, height]) => {
    for (const scene of cards) {
      const name = `${width} ${scene.card}`
      const context = await browser.newContext({ viewport: { width, height } })
      const page = await context.newPage()
      await page.goto(base + scene.url)
      const card = page.locator('.inbox-card').filter({ hasText: scene.card }).first()
      await card.waitFor({ timeout: 15000 })
      await card.locator('.inbox-card-select').click()
      const detail = page.locator('.inbox-detail')
      await checkContent(page, detail, scene, `${name} 待拍板`)
      assert.match(await detail.innerText(), /当前选择\s*尚未选择/, `${name}：还没选时写明尚未选择`)
      assert.ok(await detail.getByText('确认后由 PM 安排执行').isVisible(), `${name}：后续动作说明一直可见`)

      await detail.getByRole('button', { name: scene.choose, exact: true }).click()
      const chosen = detail.getByRole('listitem').filter({ hasText: scene.options.find(option => option.label === scene.choose).detail })
      await chosen.getByText('已选择', { exact: true }).waitFor({ timeout: 15000 })
      await checkContent(page, detail, scene, `${name} 已选择`)
      assert.ok((await detail.innerText()).replace(/\s+/g, '').includes(`当前选择${scene.choose}`), `${name}：显示我的选择`)
      assert.ok(await detail.getByText('由 PM 按决策结果跟进').isVisible(), `${name}：选完后的后续动作说明`)

      if (width < 1280) await page.getByRole('button', { name: '返回收件箱' }).click()
      await page.getByRole('tab', { name: /^已处理/ }).click()
      await page.getByRole('button', { name: new RegExp(scene.heading) }).click()
      await checkContent(page, detail, scene, `${name} 从历史重新打开`)
      assert.ok((await detail.innerText()).replace(/\s+/g, '').includes(`当前选择${scene.choose}`), `${name}：历史详情显示我的选择`)
      await context.close()
    }
  }))
  console.log('ok t833-inbox-decision-detail')
} finally {
  await browser.close()
}
