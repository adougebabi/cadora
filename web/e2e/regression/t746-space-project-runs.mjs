// cadora: T-746 C1 C2 C3 C4
// Spaces page: a space whose slots are taken by another project says so, a shared space counts this project's runs, and a
// run without a known project reads 未知 instead of 0. 运行明细 names the project of every run and the merge slots.
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

try {
  for (const [width, height] of [[1440, 1000], [375, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width === 375, reducedMotion: 'reduce' })
    try {
      await page.addInitScript(() => sessionStorage.setItem('cadora.sidebar.project', 'cadora'))
      await page.goto(new URL('/?space-project-runs=t746#/spaces', base).href)
      const row = name => page.getByRole('listitem').filter({ hasText: name })
      const spaces = [
        { name: 'T-746 他项目满占空间', used: /已用 1 \/ 1/, status: '被其他项目占用', not: /本项目运行/,
          owners: ['雾汐标本馆', '雾汐标本馆'], merge: '1 / 1', queued: '2' },
        { name: 'T-746 多项目运行空间', used: /已用 2 \/ 2/, status: '本项目运行 2 项', not: /被其他项目占用/,
          owners: ['cadora', '雾汐标本馆', 'cadora'], merge: '1 / 1', queued: '0' },
        { name: 'T-746 归属未知空间', used: /已用 1 \/ 1/, status: '本项目运行：未知', not: /本项目运行 0 项/,
          owners: ['未知'], merge: '未知', queued: '未知' },
      ]
      for (const space of spaces) {
        const item = row(space.name)
        await expect(item).toContainText(space.used)

        await item.getByRole('button', { name: '运行明细' }).click()
        const runs = page.getByRole('dialog', { name: '运行明细' })
        const entries = runs.getByRole('list', { name: '运行明细' }).getByRole('listitem')
        await expect(entries).toHaveCount(space.owners.length)
        for (const [index, owner] of space.owners.entries()) await expect(entries.nth(index)).toContainText(owner)
        await expect(entries.getByRole('link')).toHaveCount(space.owners.filter(owner => owner !== '未知').length)
        const values = runs.getByRole('definition')
        await expect(runs.getByText('同时验收（合并槽位）', { exact: true })).toBeVisible()
        await expect(runs.getByText('排队合并', { exact: true })).toBeVisible()
        await expect(values).toHaveText([space.merge, space.queued])
        await page.keyboard.press('Escape')
        await expect(runs).toHaveCount(0)

        await item.getByRole('button', { name: space.name }).click()
        const detail = page.getByRole('dialog', { name: space.name })
        const summary = detail.locator('[data-space-running]')
        await expect(summary).toContainText(space.status)
        await expect(summary).not.toContainText(space.not)
        await page.keyboard.press('Escape')
        await expect(detail).toHaveCount(0)
      }
    } finally {
      await page.close()
    }
  }
  console.log('ok t746-space-project-runs')
} finally {
  await browser.close()
}
