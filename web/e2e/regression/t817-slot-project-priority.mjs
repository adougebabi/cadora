import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(`${base}/#/p/cadora/task/T-91108?mock-slot-shares=full`)
  const reason = page.locator('[role="status"]').filter({ hasText: '空间已用' })
  await expect(reason).toContainText('空间已用')
  await expect(reason.getByRole('button', { name: '让本项目优先' })).toBeVisible()
  await reason.getByRole('button', { name: '让本项目优先' }).click()
  const dialog = page.getByRole('alertdialog', { name: '让本项目优先' })
  await expect(dialog).toContainText('下一个空槽先给本项目')
  await expect(dialog.getByRole('combobox', { name: '优先时长（小时）' })).toContainText('4 小时')
  await dialog.getByRole('button', { name: '让本项目优先' }).click()
  await expect(dialog).toBeHidden()
  const active = page.locator('[data-task-document] [role="status"]')
  await expect(active).toContainText('本项目优先到期时间')
  await expect(active.getByRole('button', { name: '撤销' })).toBeVisible()
  await page.close()
  console.log('ok t817-slot-project-priority')
} finally { await browser.close() }
