// cadora: T-717 C1 C2 C3, T-753 C2
// Board pin is optimistic: the card moves to the top before the server answers, a failed save puts the
// previous order back with a readable toast, and a conflict shows the server's order (same as a reload).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { mockScenarioUrl } from '../mock-scenarios.mjs'
import { boardKeyboardTaskId, boardPinTaskId } from '../../src/mock/scenarios.ts'

const webDir = fileURLToPath(new URL('../..', import.meta.url))

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok
  } catch {
    return false
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

// Address from the argument or BASE_URL_PREVIEW; when neither answers, start a mock dev server so the
// check does not depend on a preview being up on a fixed port.
async function previewBase() {
  const given = [process.argv[2], process.env.BASE_URL_PREVIEW, 'http://127.0.0.1:4173'].filter(Boolean)
  for (const url of given) if (await reachable(url)) return { url: url.replace(/\/$/, ''), stop: () => {} }
  const port = await freePort()
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: webDir, env: { ...process.env, VITE_DATA: 'mock' }, stdio: 'ignore',
  })
  const url = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 60_000
  while (!(await reachable(url))) {
    if (vite.exitCode !== null || Date.now() > deadline) {
      vite.kill()
      throw new Error(`无法连接预览（试过 ${given.join('、')}），自行启动的 mock 预览也没有就绪`)
    }
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  return { url, stop: () => vite.kill() }
}

const preview = await previewBase()
const base = preview.url
const boardUrl = mockScenarioUrl(base, 'board')
const browser = await chromium.launch()
const toasts = {
  success: id => `${id} 已置顶`,
  error: () => '排序未能保存，已恢复原来的顺序，请稍后重试',
  conflict: () => '任务顺序已变化，已同步最新结果',
}

async function showTodoLane(page, width) {
  await expect(page.getByTestId('kanban-board'), `缺少 mock 场景 board：${page.url()} 未打开看板`).toBeVisible()
  if (width < 768) {
    const header = page.getByTestId('group-bar')
    await header.getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('menuitem', { name: '筛选任务' }).click()
    const todoTab = page.locator('[data-lane-tab="todo"][role="tab"]')
    await expect(todoTab, '缺少 mock 场景 board：手机看板未显示待开发泳道').toBeVisible()
    await todoTab.click()
  }
  await expect(page.locator('li.task-card[data-lane="todo"][data-task-id="T-75301"]'),
    '缺少 mock 场景 board：待开发列未渲染验收卡 T-75301').toBeVisible()
  await expect(page.locator('li.task-card[data-lane="todo"]').first()).toBeVisible()
}

const laneOrder = page => page.locator('li.task-card[data-lane="todo"]:visible').evaluateAll(cards => cards.map(card => card.dataset.taskId))
const todoCard = (page, id) => page.locator(`li.task-card[data-lane="todo"][data-task-id="${id}"]`)

try {
  for (const width of [1280, 375]) {
    for (const scenario of ['success', 'error', 'conflict']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
      // The board route keeps its filters in the hash query, so the mock fixture comes from sessionStorage.
      await page.addInitScript(value => sessionStorage.setItem('motion-order', value), scenario)
      const context = `${width}px · ${scenario}`
      try {
        await page.goto(boardUrl)
        await showTodoLane(page, width)
        const target = boardPinTaskId
        const pin = todoCard(page, target).locator('[data-pin-button]')
        await expect(pin, `缺少 mock 场景 board：${target} 未显示置顶按钮`).toBeVisible()
        const before = await laneOrder(page)
        assert.ok(before.length > 2, `${context}: 待开发列至少要有 3 张可排序卡片，实际 ${before.length}`)
        assert.ok(before.indexOf(target) > 0, `${context}: ${target} 应从非首位移动`)
        await pin.click()

        // C1: the card is already first while the request is still pending.
        await page.waitForFunction(id => {
          const first = [...document.querySelectorAll('li.task-card[data-lane="todo"]')].find(card => card.checkVisibility())
          return first?.dataset.taskId === id && document.querySelector('[data-testid="kanban-board"]')?.getAttribute('aria-busy') === 'true'
        }, target, { timeout: 600 })
          .catch(() => assert.fail(`${context}: 点击置顶后 600ms 内 ${target} 没有在请求返回前移到第一位`))

        await expect(page.locator('[data-sonner-toast]').getByText(toasts[scenario](target), { exact: true })).toBeVisible()
        await expect(page.getByTestId('kanban-board')).toHaveAttribute('aria-busy', 'false')
        const after = await laneOrder(page)

        if (scenario === 'success') {
          assert.deepEqual(after, [target, ...before.filter(id => id !== target)], `${context}: 置顶成功后的顺序不对`)
        } else if (scenario === 'error') {
          // C2: the previous order comes back and stays.
          assert.deepEqual(after, before, `${context}: 保存失败后没有回滚到原顺序`)
        } else {
          // C3: the board shows the server's order, not the guessed one and not the stale one.
          assert.notEqual(after[0], target, `${context}: 冲突后仍停在乐观的置顶结果`)
          assert.notDeepEqual(after, before, `${context}: 冲突后没有刷新为服务端的新顺序 ${before} → ${after}`)
        }
        // The mock keeps its queue in localStorage, so a reload shows what the server saved.
        await page.reload()
        await showTodoLane(page, width)
        assert.deepEqual(await laneOrder(page), after, `${context}: 界面顺序和重新加载看到的服务端顺序不一致`)
      } finally {
        await page.close()
      }
    }
  }
  // Keyboard reorder (the drag path) shares the same optimistic save: move the fixture card up one slot.
  for (const scenario of ['success', 'error']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
    await page.addInitScript(value => sessionStorage.setItem('motion-order', value), scenario)
    const context = `1280px · 键盘排序 · ${scenario}`
    try {
      await page.goto(boardUrl)
      await showTodoLane(page, 1280)
      const card = todoCard(page, boardKeyboardTaskId)
      const handle = card.locator('[data-drag-handle]')
      await expect(card).toHaveAttribute('data-sortable', 'true')
      await expect(handle, `缺少 mock 场景 board：${boardKeyboardTaskId} 未显示排序手柄`).toBeVisible()
      const before = await laneOrder(page)
      const moved = await handle.evaluate(el => el.closest('li').dataset.taskId)
      const index = before.indexOf(moved)
      assert.ok(index > 0, `${context}: ${moved} 前面应有一张卡片`)
      const expected = [...before.slice(0, index - 1), moved, before[index - 1], ...before.slice(index + 1)]
      await handle.focus()
      await page.keyboard.press('Space')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Space')
      await page.waitForFunction(order => {
        const ids = [...document.querySelectorAll('li.task-card[data-lane="todo"]')].filter(card => card.checkVisibility()).map(card => card.dataset.taskId)
        return ids.join() === order.join() && document.querySelector('[data-testid="kanban-board"]')?.getAttribute('aria-busy') === 'true'
      }, expected, { timeout: 600 })
        .catch(() => assert.fail(`${context}: 放下后 600ms 内顺序没有在请求返回前更新为 ${expected}`))
      const message = scenario === 'success' ? `${moved} 已移到第 ${index} 位` : toasts.error()
      await expect(page.locator('[data-sonner-toast]').getByText(message, { exact: true })).toBeVisible()
      await expect(page.getByTestId('kanban-board')).toHaveAttribute('aria-busy', 'false')
      assert.deepEqual(await laneOrder(page), scenario === 'success' ? expected : before, `${context}: 保存后的顺序不对`)
    } finally {
      await page.close()
    }
  }
  console.log('ok motion-optimistic-board')
} finally {
  await browser.close()
  preview.stop()
}
