// cadora: T-928 C1, C2, C3, C4, C6, U1
// cadora-routes: /p/cadora/settings, /p/cadora/setup
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

// The mock concludes after 6 s (a real server after 50 s); the page's own guard comes 4 s later.
const expect = baseExpect.configure({ timeout: 15000 })
const base = previewUrl()
let page

async function settings(browser, scenario, width) {
  const p = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  await p.goto(`${base}/#/p/cadora/settings?tab=repository&space-check=${scenario}`)
  return p
}

async function openSpace(p) {
  await p.locator('[data-directory-row][aria-haspopup=dialog]').filter({ hasText: /检查/ }).first().click()
  const dialog = p.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

async function start(p) {
  const dialog = await openSpace(p)
  await dialog.getByRole('button', { name: '重新检查', exact: true }).click()
  await expect(dialog, 'C3 进行中应有状态').toContainText('检查中…')
  await expect(dialog, 'C3 应显示已等待的秒数').toContainText(/已等待 [1-9]\d* 秒，最多 6 秒给出结论/)
  return dialog
}

async function noOverflow(p, width) {
  assert.ok(await p.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth), `C6 ${width}px 横向溢出`)
}

async function recover(browser, width) {
  const p = page = await settings(browser, 'recover', width)
  let dialog = await start(p)
  await expect(dialog, 'C2 超时应有原因').toContainText('节点无响应：6 秒内没有领取检查')
  await expect(dialog, 'C1 有结论后不再检查中').not.toContainText('检查中')
  await noOverflow(p, width)
  const retry = dialog.getByRole('button', { name: '重试', exact: true })
  await expect(retry, 'C2 应可重试').toBeEnabled()
  const { height } = await retry.boundingBox()
  assert.ok(height >= (width <= 768 ? 44 : 32), `C6 ${width}px 重试按钮高 ${height}px，不够点按`)
  if (process.env.CADORA_EVIDENCE_DIR) await p.screenshot({ path: `${process.env.CADORA_EVIDENCE_DIR}/t928-timeout-${width}.png` })
  await p.keyboard.press('Escape')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  dialog = await openSpace(p)
  await expect(dialog, 'C4 重新打开仍是同一结论').toContainText('检查未完成')
  await expect(dialog, 'C4 重新打开不回到检查中').not.toContainText('检查中')
  await dialog.getByRole('button', { name: '重试', exact: true }).click()
  await expect(dialog, 'C2 重试后重新进入检查').toContainText('检查中…')
  await expect(dialog, 'U1 重试后得到通过结论').toContainText('项检查已通过')
  await p.close()
}

async function lost(browser) {
  const p = await settings(browser, 'lost', 1280)
  const dialog = await start(p)
  await expect(dialog, 'C1 读不到结果时页面自己结束等待').toContainText('没拿到检查结果')
  await expect(dialog.getByRole('button', { name: '重试', exact: true })).toBeEnabled()
  await p.close()
}

async function setup(browser, width) {
  const p = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  await p.goto(`${base}/#/p/cadora/setup?space-check=timeout`)
  await p.getByRole('button', { name: '重新检查', exact: true }).first().click()
  await expect(p.getByText(/已等待 \d+ 秒/).first(), 'C3 接入页也显示等待').toBeVisible()
  await expect(p.getByText('节点无响应：6 秒内没有领取检查').first(), 'C2 接入页也给出原因').toBeVisible()
  await expect(p.getByRole('button', { name: '重试', exact: true }).first()).toBeEnabled()
  await noOverflow(p, width)
  await p.close()
}

const browser = await launchBrowser()
try {
  await Promise.all([recover(browser, 1280), recover(browser, 375), lost(browser), setup(browser, 1280), setup(browser, 375)])
  console.log('T-928 C1–C4、C6、U1 通过')
} catch (error) {
  console.error((await page?.locator('body').innerText({ timeout: 1000 }).catch(() => ''))?.slice(0, 2000))
  throw error
} finally {
  await browser.close()
}
