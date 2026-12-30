import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 9000 })
const base = previewUrl()
let browser
let page

const open = async path => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  await page.goto(`${base}/demo.html`)
  if (await page.getByLabel('用户名').count()) {
    await page.getByLabel('用户名').fill('demo')
    await page.getByLabel('密码').fill('cadora-demo')
    await page.getByRole('button', { name: '登录' }).click()
  }
  await page.goto('about:blank')
  await page.goto(`${base}/demo.html#${path}`)
}

try {
  browser = await launchBrowser()

  await open('/settings?mock-scenario=auth-unavailable')
  const section = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Cadora 问题反馈', exact: true }),
  })
  await expect(section, '未配置 GitHub App 时应显示通用设置').toBeVisible()
  await expect(section, 'C1 应说明 Client ID 来自 GitHub Developer Settings').toContainText('GitHub Developer Settings（GitHub Apps）')
  await expect(section, 'C1 应说明使用公开 Client ID').toContainText('公开 Client ID')
  await expect(section, 'C1 应说明必须开启 Device Flow').toContainText('启用 Device Flow')
  await expect(section, 'C1 应说明 Docker Compose 部署目录的 .env 文件').toContainText('Docker Compose 部署时，在部署目录的 .env 文件')
  await expect(section, 'C1 应显示部署变量名').toContainText('CADORA_GITHUB_APP_CLIENT_ID')
  const repo = section.getByRole('link', { name: 'adougebabi/cadora', exact: true })
  await expect(repo, 'C2 通用设置仓库入口应指向 adougebabi/cadora').toHaveAttribute('href', 'https://github.com/adougebabi/cadora')

  await page.goto(`${base}/demo.html#/p/mist-tide/settings?tab=feedback&mock-scenario=issue-unconfigured`)
  const feedback = page.getByRole('heading', { name: '问题反馈', exact: true })
  await expect(feedback).toBeVisible()
  const manual = page.getByRole('main').locator('a, button').filter({ hasText: '去 GitHub 手动提交' }).first()
  await expect(manual, 'C2 项目反馈手动入口应指向 adougebabi/cadora').toHaveAttribute('href', /^https:\/\/github\.com\/adougebabi\/cadora\/issues\/new(?:\?|$)/)
  console.log('T-862 C1–C2 通过')
} catch (error) {
  const diagnostics = await page?.locator('body').innerText({ timeout: 1000 }).catch(() => '(页面文本不可读取)')
  console.error(`页面 ${page?.url()}\n${diagnostics?.slice(0, 3000)}`)
  throw error
} finally {
  await browser?.close()
}
