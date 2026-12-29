// cadora: T-834 C1
// cadora: T-834 C2
// cadora: T-834 C3
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || '').replace(/\/$/, '')
assert.ok(base, '用法：node web/e2e/regression/t834-degraded-toast.mjs <预览地址>')
const provided = process.env.CADORA_EVIDENCE_DIR ? `${process.env.CADORA_EVIDENCE_DIR}/browser.cjs` : ''
const launchPath = provided && existsSync(provided) ? provided
  : fileURLToPath(new URL('../../../internal/space/browser.cjs', import.meta.url))
const launch = createRequire(import.meta.url)(launchPath)
const browser = await launch()

async function assertNoModalDialog(page, where) {
  const dialogs = await page.locator('[role="dialog"], [role="alertdialog"], [data-slot="dialog-overlay"]').count()
  assert.equal(dialogs, 0, `${where}: 控制面断连时不应出现任何模态弹窗`)
  const reconnectBtn = await page.getByRole('button', { name: '重新连接', exact: true }).count()
  assert.equal(reconnectBtn, 0, `${where}: 不应存在「重新连接」按钮弹窗`)
}

async function openFresh(page, hashRoute) {
  await page.goto('about:blank')
  await page.goto(`${base}/#${hashRoute}`, { timeout: 15_000 })
}

try {
  // C1: 控制面连接断开时，显示轻提示，不出现模态弹窗
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    try {
      await openFresh(page, '/settings?section=engines&mock-scenario=appErrorError')
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: '控制面暂时连不上，数据已保留' })
      await toast.waitFor({ state: 'visible', timeout: 15_000 })
      const toastText = await toast.innerText()
      assert.match(toastText, /草稿已保留/, 'C1: 轻提示应包含「草稿已保留」')
      assert.match(toastText, /后台会自动重试/, 'C1: 轻提示应包含「后台会自动重试」')
      await assertNoModalDialog(page, 'C1 (/settings?section=engines)')
      console.log('通过 C1')
    } finally {
      await page.close()
    }
  }

  // C2: 重连期间页面已有数据时，保留原有数据继续可读，轻提示不遮挡内容区
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    try {
      await openFresh(page, '/p/cadora/group?tab=board&mock-scenario=appErrorLoading')
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: '控制面暂时连不上，数据已保留' })
      await toast.waitFor({ state: 'visible', timeout: 15_000 })
      await assertNoModalDialog(page, 'C2 (/p/cadora/group?tab=board)')

      const firstCard = page.locator('[data-testid="kanban-board"] .task-card').first()
      await firstCard.waitFor({ state: 'visible', timeout: 15_000 })
      const cardBox = await firstCard.boundingBox()
      const toastBox = await toast.boundingBox()
      assert.ok(cardBox && cardBox.width > 0 && cardBox.height > 0, 'C2: 页面已有数据卡片应保持可见')
      assert.ok(toastBox && toastBox.width > 0 && toastBox.height > 0, 'C2: 轻提示应有可见区域')

      const overlaps =
        toastBox.x < cardBox.x + cardBox.width &&
        toastBox.x + toastBox.width > cardBox.x &&
        toastBox.y < cardBox.y + cardBox.height &&
        toastBox.y + toastBox.height > cardBox.y
      assert.equal(overlaps, false, 'C2: 轻提示不得盖住已有数据卡片')
      console.log('通过 C2')
    } finally {
      await page.close()
    }
  }

  // C3: 连接恢复后，轻提示自动消失，页面上不得残留提示元素
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    try {
      await openFresh(page, '/settings?section=engines&mock-scenario=appErrorSuccess')
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: '控制面暂时连不上，数据已保留' })
      await toast.waitFor({ state: 'visible', timeout: 15_000 })
      await assertNoModalDialog(page, 'C3 (断开期间)')

      await page.getByText('萤石推理', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 })
      await toast.waitFor({ state: 'detached', timeout: 10_000 })
      const remaining = await page.locator('[data-sonner-toast], [data-testid="degraded-notice"]').count()
      assert.equal(remaining, 0, 'C3: 连接恢复后页面上不得残留提示元素')
      console.log('通过 C3')
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
