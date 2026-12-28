import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const browserHelper = evidenceDir ? resolve(evidenceDir, 'browser.cjs') : resolve(dirname(fileURLToPath(import.meta.url)), '../../../internal/space/browser.cjs')
const launch = require(browserHelper)
const base = process.argv[2] || 'http://localhost:4173'
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
await page.goto(`${base}/#/settings?section=general`)
await page.getByRole('heading', { name: 'Cadora 问题反馈' }).waitFor()
const input = page.getByLabel('个人访问令牌')
await input.fill('ghp_regression_token_1234')
await page.getByRole('button', { name: '保存令牌' }).click()
await page.getByText('末四位 1234').waitFor()
await page.getByRole('button', { name: '清除令牌' }).click()
await page.getByRole('alertdialog').getByRole('button', { name: '清除令牌' }).click()
await page.getByText('令牌已清除').waitFor()
await browser.close()
