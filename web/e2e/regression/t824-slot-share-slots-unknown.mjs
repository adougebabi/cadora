// cadora: T-824 C1
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || '').replace(/\/$/, '')
assert.ok(base, '用法：node web/e2e/regression/t824-slot-share-slots-unknown.mjs <预览地址>')
const provided = process.env.CADORA_EVIDENCE_DIR ? `${process.env.CADORA_EVIDENCE_DIR}/browser.cjs` : ''
const launchPath = provided && existsSync(provided) ? provided
  : fileURLToPath(new URL('../../../internal/space/browser.cjs', import.meta.url))
const launch = createRequire(import.meta.url)(launchPath)
const browser = await launch()

async function expectUnknown(container, where) {
  const text = await container.innerText()
  assert.match(text, /空间槽位 未知/, `${where}: slots 缺失/null 应显示「空间槽位 未知」；实际内容：${text}`)
  assert.doesNotMatch(text, /空间槽位\s*(?:0|$)/, `${where}: slots 未知不能显示 0 或空白；实际内容：${text}`)
}

async function checkScenario(shape) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  try {
    await page.goto(`${base}/demo.html`)
    if (await page.getByLabel('用户名').count()) {
      await page.getByLabel('用户名').fill('demo')
      await page.getByLabel('密码').fill('cadora-demo')
      await page.getByRole('button', { name: '登录' }).click()
    }
    // The mock fixture reads hash scenarios once during module startup.
    await page.goto('about:blank')
    await page.goto(`${base}/demo.html#/spaces?mock-slot-shares=unknown&mock-slot-count=${shape}`)
    await page.getByRole('button', { name: /并发设置/ }).click({ timeout: 15_000 })
    const spaceSheet = page.getByRole('dialog', { name: '并发设置' })
    await spaceSheet.getByRole('heading', { name: '项目槽位' }).waitFor({ state: 'visible', timeout: 15_000 })
    const spacePanel = spaceSheet.getByRole('region', { name: 'Bot 槽位', exact: true })
      .filter({ has: page.getByRole('button', { name: /^雾汐标本馆/ }) })
    await expectUnknown(spacePanel, `空间页，slots ${shape}`)

    await page.goto('about:blank')
    await page.goto(`${base}/demo.html#/p/mist-tide/group?tab=board&mock-slot-shares=unknown&mock-slot-count=${shape}`)
    const boardPanel = page.getByRole('region', { name: 'Bot 槽位', exact: true })
    await boardPanel.waitFor({ state: 'visible', timeout: 15_000 })
    await boardPanel.getByRole('button', { name: /^Bot 槽位/ }).click()
    const details = page.getByRole('dialog', { name: 'Bot 槽位详情' })
    await details.waitFor({ state: 'visible', timeout: 15_000 })
    const shares = details.getByRole('region', { name: '空间份额', exact: true })
    await expectUnknown(shares, `看板槽位区，slots ${shape}`)
  } catch (error) {
    const visible = await page.locator('body').innerText().catch(() => '(页面正文不可读)')
    console.error(`T-824 场景失败：slots ${shape}；当前 URL：${page.url()}；页面正文：${visible.slice(0, 1800)}`)
    throw error
  } finally {
    await page.close()
  }
}

try {
  await checkScenario('missing')
  await checkScenario('null')
  console.log('ok t824-slot-share-slots-unknown')
} finally {
  await browser.close()
}
