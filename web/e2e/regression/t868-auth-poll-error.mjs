// cadora: T-868 C1, C2, C3
// cadora-routes: /settings, /p/mist-tide/settings
import assert from 'node:assert/strict'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 15000 })
const base = previewUrl()
const hint = /未收到有效的 GitHub 授权响应.*仍在自动重试/
const pages = [
  ['/settings?', 'Cadora 问题反馈', '已连接 GitHub'],
  ['/p/mist-tide/settings?tab=feedback&', '问题反馈', ''], // connected: the connection card is gone
]
let browser
let page

async function open([path, heading], scenario) {
  await page?.close()
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  await page.goto(`${base}/#${path}mock-scenario=${scenario}`)
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) })
  await expect(section.locator('code').first(), `${path} 应显示设备码`).toHaveText('R7KD-4Q9M')
  return section
}

try {
  browser = await launchBrowser()
  for (const target of pages) {
    const [path, , connected] = target
    let section = await open(target, 'auth-poll-error')
    const message = section.getByRole('status').filter({ hasText: hint })
    const cancel = section.getByRole('button', { name: '取消连接', exact: true })
    await expect(message, `C1 ${path} 应提示响应异常且仍在重试`).toBeVisible()
    await expect(section, 'C1 会话不应结束').toContainText('等待 GitHub 授权')
    await expect(cancel, 'C1 应保留取消按钮').toBeEnabled()
    for (const width of [375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const box = await message.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= width, `C1 ${path} ${width}px 提示超出视口`)
      assert.ok(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth), `C1 ${path} ${width}px 横向溢出`)
    }
    await cancel.click()
    await expect(message, 'C1 取消后提示应随会话消失').toHaveCount(0)
    await expect(section.getByText('R7KD-4Q9M')).toHaveCount(0)

    section = await open(target, 'auth-poll-recovers')
    const recovering = section.getByRole('status').filter({ hasText: hint })
    await expect(recovering, `C2 ${path} 恢复前应有提示`).toBeVisible()
    await expect(recovering, 'C2 恢复正常等待后提示应消失').toHaveCount(0)
    await expect(section.getByText('R7KD-4Q9M'), 'C2 提示消失后仍应在等待授权').toBeVisible()
    await expect(section, 'C2 提示消失后仍应在等待授权').toContainText('等待 GitHub 授权')
    if (connected) await expect(section, `C3 ${path} 授权成功后应显示已连接`).toContainText(connected)
    await expect(section.getByText('等待 GitHub 授权'), `C3 ${path} 授权成功后应结束等待`).toHaveCount(0)
    await expect(section, `C3 ${path} 授权成功后不应提示未连接或失败`).not.toContainText(/还没有连接 GitHub|未连接 GitHub|授权未完成/)
  }
  console.log('T-868 C1–C3 通过')
} catch (error) {
  const text = await page?.locator('body').innerText({ timeout: 1000 }).catch(() => '(页面文本不可读取)')
  console.error(`页面 ${page?.url()}\n${text?.slice(0, 3000)}`)
  throw error
} finally {
  await browser?.close()
}
