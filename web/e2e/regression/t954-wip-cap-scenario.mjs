// cadora: T-991 C1 C2 C3
// cadora-routes: /p/cadora/group /p/cadora/settings
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

const FORBIDDEN_STOP_RE = /派工停了|等你处理的上限|待处理项已达上限/

async function assertBoardNoWipCapStop(page, { injected }) {
  const url = injected
    ? `${base}/#/p/cadora/group?tab=board&mock-scenario=wip-cap-dispatch`
    : `${base}/#/p/cadora/group?tab=board`

  await page.goto('about:blank')
  await page.goto(url)

  const board = page.getByTestId('kanban-board')
  await expect(board, '看板应正常渲染').toBeVisible({ timeout: 15_000 })
  await expect(board).not.toContainText(FORBIDDEN_STOP_RE)

  const bodyText = await page.locator('main').innerText()
  expect(bodyText).not.toMatch(FORBIDDEN_STOP_RE)

  if (injected) {
    // C1: 注入十几条「等你处理的事」与可触发派工的运行态/排队任务
    const interventionCountText = await page.getByTestId('status-filter-count-intervention').innerText()
    const interventionCount = Number(interventionCountText.trim())
    expect(interventionCount, `注入场景后待处理事项应达到十几条，实际为 ${interventionCountText}`).toBeGreaterThanOrEqual(14)

    const runningCard = board.locator('.task-card[data-task-id="T-95401"]')
    await expect(runningCard, '应显示可触发派工的运行中任务 T-95401').toBeVisible()

    // 看板「待办」泳道展开后应能看到可派工排队任务 T-95402（非等待中/非停派）
    const todoLane = board.locator('[data-lane="todo"]')
    const expandBtn = todoLane.getByRole('button', { name: /查看其余|展开|全部|更多/ })
    if (await expandBtn.count()) {
      await expandBtn.first().click()
    }
    const queuedCard = todoLane.locator('.task-card[data-task-id="T-95402"]')
    await expect(queuedCard, '排队任务 T-95402 应处于待派工状态').toBeVisible()
    await expect(queuedCard).toContainText('待派工')
    await expect(queuedCard).not.toContainText(FORBIDDEN_STOP_RE)

    // 新建一个排队任务，验证在十几条待处理事项下仍能正常进入待派工队列
    const newTaskTitle = 'T-954 新建派工验证任务'
    await page.getByRole('button', { name: '新建任务' }).first().click()
    const dialog = page.getByRole('dialog', { name: '新建任务' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('任务标题').fill(newTaskTitle)
    await dialog.getByRole('button', { name: '派工', exact: true }).click()
    await expect(dialog).toBeHidden({ timeout: 10_000 })

    const createdCard = todoLane.locator('.task-card').filter({ hasText: newTaskTitle })
    await expect(createdCard, '新建任务应进入待办队列并处于待派工状态').toBeVisible({ timeout: 10_000 })
    await expect(createdCard).toContainText('待派工')
    await expect(createdCard).not.toContainText(FORBIDDEN_STOP_RE)
  } else {
    // C3: 默认 mock 数据下不依赖特定数据量，只要看板正常渲染且无停派提示即可
    await expect(board.locator('.task-card').first()).toBeVisible()
  }
}

async function assertSettingsNoHumanWip(page) {
  await page.goto('about:blank')
  await page.goto(`${base}/#/p/cadora/settings?tab=workflow`)

  const heading = page.getByRole('heading', { name: '限额与阈值', exact: true })
  await expect(heading, '项目设置页应渲染「限额与阈值」区块').toBeVisible({ timeout: 15_000 })

  const section = heading.locator('xpath=ancestor::section[1]')
  await expect(section).not.toContainText('等你处理的上限')
  await expect(page.getByText('等你处理的上限')).toHaveCount(0)
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await assertBoardNoWipCapStop(page, { injected: true })
  await assertBoardNoWipCapStop(page, { injected: false })
  await assertSettingsNoHumanWip(page)
  await page.close()
  console.log('ok t954-wip-cap-scenario')
} finally {
  await browser.close()
}
