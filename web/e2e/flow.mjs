// Walk the main interaction once and screenshot each step. Usage: node e2e/flow.mjs <baseURL> <outDir> [light|dark]
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, scheme = 'light'] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 375, height: 812 }, colorScheme: scheme, deviceScaleFactor: 2 })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
const shot = (n) => page.screenshot({ path: `${out}/flow-${scheme}-${n}.png` })

await page.goto(`${base}/#/`); await page.waitForTimeout(600); await shot('1-home')
await page.goto(`${base}/#/p/cc/pm`); await page.waitForTimeout(700)
await page.getByRole('textbox').fill('设置页的通知开关点了没反应')
await page.keyboard.press('Enter')
await page.waitForTimeout(2600); await shot('2-progress')
await page.getByRole('button', { name: /…/ }).last().click().catch(() => {})
await page.waitForTimeout(400); await shot('3-progress-open')
await page.waitForTimeout(5500); await shot('4-done')
await page.goto(`${base}/#/p/cc/group`); await page.waitForTimeout(2500); await shot('5-group')
await page.getByRole('button', { name: '成员' }).click(); await page.waitForTimeout(500); await shot('6-members')
await page.getByRole('dialog').getByRole('button', { name: /小克/ }).first().click(); await page.waitForTimeout(600); await shot('7-bot')
await page.getByRole('button', { name: '改名字' }).click(); await page.locator('#bot-name').fill('克克'); await page.keyboard.press('Enter')
await page.getByRole('button', { name: '换一个' }).click(); await page.waitForTimeout(600); await shot('8-renamed')
await browser.close()
console.log(errors.length ? errors.join('\n') : 'no errors')
