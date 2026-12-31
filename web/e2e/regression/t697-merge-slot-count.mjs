// cadora: T-697 C1
// cadora: T-697 C2
// cadora: T-697 C3
// Bot 槽位标题只数非合并运行；合并运行只算在合并槽位那一项。场景由 mock 的 hash 参数 t697-slots 注入
// （web/src/mock/t697-slots-fixture.ts），不拦截接口。
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
// 每个场景：普通运行数（标题应显示）与琥珀演示节点那一行合并槽位的占用、排队；排队数与默认数据（1/1、排队 2）不同，
// 用来确认场景已生效。
const scenarios = {
  mixed: { title: 2, usage: '1/1', queued: 3 },
  'merge-only': { title: 0, usage: '1/1', queued: 1 },
  'ordinary-only': { title: 2, usage: '0/1', queued: 0 },
}

const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    for (const [name, want] of Object.entries(scenarios)) {
      const label = `${width}px ${name}`
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 768 })
      try {
        await page.goto(`${base}/#/p/mist-tide/group?tab=board&t697-slots=${name}`)
        const summary = page.getByRole('region', { name: 'Bot 槽位', exact: true }).getByRole('button', { name: /Bot 槽位/ })
        await summary.click({ timeout: 15_000 })
        const merge = page.getByRole('dialog', { name: 'Bot 槽位详情' }).getByRole('region', { name: '合并槽位', exact: true })
        const cells = merge.getByRole('row').filter({ hasText: '琥珀演示节点' }).getByRole('cell')
        await expect(cells, `${label}：合并槽位的占用与排队`).toHaveText([want.usage, String(want.queued)])
        await expect(summary, `${label}：Bot 槽位标题只数普通运行`).toContainText(`运行中 ${want.title}`)
        console.log(`ok ${label}`)
      } finally {
        await page.close()
      }
    }
  }
  console.log('ok t697-merge-slot-count')
} finally {
  await browser.close()
}
