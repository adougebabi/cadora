import { expect as playwrightExpect } from '@playwright/test'
import {
  apiEngineFormLongText, apiEnginesLongText, formFieldsNumericLimits, modelTiersLongText,
  newProjectLongText, selectControlsLongText,
  switchControlsLongText, taskActionsError, taskFormsLongText, toastCopyLongText,
} from '../../src/mock/coverage-states.ts'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const board = '/p/cadora/group?tab=board'
const knowledge = '/p/cadora/knowledge'
const mistKnowledge = '/p/mist-tide/knowledge'
const repo = '/p/cadora/settings?tab=repository'
const engines = '/settings?section=engines'
const newProject = '/projects/new'
const auto = '/p/cadora/automations'
const main = page => page.getByRole('main')
const members = '/p/cadora/settings?tab=members'
const task = id => `/p/cadora/task/${id}`
const notice = page => page.getByTestId('degraded-notice')
const toast = page => page.locator('[data-sonner-toast]')
const exact = (root, text) => expect(root.getByText(text, { exact: true })).toBeVisible()

async function openBoardFilter(page, target) {
  await expect(page.locator('main [data-lane]').first()).toBeVisible()
  if (!await target.isVisible()) {
    await main(page).getByRole('button', { name: '更多', exact: true }).first().click()
    await page.getByRole('menuitem', { name: '筛选任务', exact: true }).click()
  }
}

async function boardCard(page, id, tab) {
  const card = page.locator(`main [data-task-id="${id}"]:not(button)`).first()
  await expect(page.locator('main [data-lane]').first()).toBeVisible()
  const mobile = page.getByRole('tab', { name: tab }).first()
  if (!await card.isVisible() && await mobile.isVisible()) await mobile.click()
  await expect(card).toBeVisible()
  return card
}

async function newAutomation(page, name) {
  await page.getByRole('button', { name: '新建自动化' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('名称', { exact: true }).fill(name)
  await dialog.getByLabel('要做什么').fill('整理交付证据。\n附上需要复查的预览和任务链接。')
  await dialog.getByRole('button', { name: '保存自动化' }).click()
  await expect(dialog).toBeHidden()
}

async function limits(page) {
  await page.locator('#np-repo').fill(newProjectLongText)
  const id = page.locator('#np-id')
  for (const value of [formFieldsNumericLimits.minimum, formFieldsNumericLimits.maximum]) {
    await id.fill(value)
    await id.blur()
    await expect(id).toHaveValue(value)
    await expect(id).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('button', { name: '建好，去检查' })).toBeEnabled()
  }
  await id.fill(formFieldsNumericLimits.maximum + 'x')
  await id.blur()
  await expect(main(page).getByText(/最多 40 位/)).toBeVisible()
}

export const extraPageCases = [
  ['navigationError', '/', page => exact(main(page).getByRole('alert'), '加载失败')],
  ['navigationNumericLimits', '/', async page => {
    await expect(main(page).getByRole('button', { name: /cadora.*Bot 槽位.*排队 2[5-9]\d/ })).toBeVisible()
    await expect(main(page).getByRole('button', { name: /雾汐.*Bot 槽位.*排队 0/ })).toBeVisible()
  }],
  ['navigationUnknown', '/', page =>
    expect(main(page).getByRole('button', { name: /cadora.*Bot 槽位，未知/ })).toBeVisible()],
  ['inboxCardEmpty', '/inbox', async page => {
    const card = main(page).locator('article').filter({ hasText: '归档索引已接收历史任务状态' })
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: /确认|重试|处理/ })).toHaveCount(0)
  }],
  ['knowledgeNumericLimits', knowledge, async page => {
    await expect(main(page).getByRole('button', { name: '全部目录 (128)' })).toBeVisible()
    await expect(main(page).getByRole('button', { name: '已归档 (0)' })).toBeVisible()
  }],
  ['knowledgeDisabled', knowledge, async page => {
    await expect(main(page).getByRole('button', { name: /全部目录 \([1-9]/ })).toBeVisible()
    await main(page).getByRole('button', { name: '刷新知识', exact: true }).filter({ visible: true }).first().click()
    await expect(main(page).getByRole('button', { name: /正在刷新知识/ }).filter({ visible: true }).first()).toBeDisabled()
  }],
  ['knowledgeEditNumericLimits', mistKnowledge, async page => {
    await expect(main(page).getByRole('button', { name: '待审核 (64)' })).toBeVisible()
  }],
  ['knowledgeEditDisabled', mistKnowledge + '?tab=library&doc=KP-21', async page => {
    await main(page).getByRole('button', { name: '写入仓库' }).click()
    await expect(main(page).getByRole('button', { name: '忽略', exact: true })).toBeDisabled()
  }],
  ['accountLoading', '/settings', async page => {
    await expect(page.locator('[aria-busy="true"]').first()).toBeVisible()
    await expect(page.getByRole('tab', { name: '通用与外观' })).toBeVisible()
  }],
  ['apiEnginesLongText', engines, page => exact(main(page), apiEnginesLongText)],
  ['apiEngineFormLongText', engines, async page => {
    const heading = main(page).getByText('萤石推理', { exact: true }).first()
    const card = main(page).locator('[data-pattern-card]').filter({ has: heading }).first()
    await card.getByRole('button', { name: '编辑', exact: true }).click()
    await expect(page.getByRole('dialog').getByLabel('接口地址')).toHaveValue(apiEngineFormLongText)
  }],
  ['modelTiersLongText', '/settings?section=model-tiers', async page => {
    await main(page).getByRole('button', { name: 'Codex', exact: true }).click()
    await expect(main(page).locator('#codex-model-large')).toHaveValue(modelTiersLongText)
  }],
  ['newProjectLongText', newProject, async page => {
    const repository = page.locator('#np-repo')
    await repository.fill(newProjectLongText)
    await expect(repository).toHaveValue(newProjectLongText)
  }],
  ['newProjectNumericLimits', newProject, limits],
  ['formFieldsNumericLimits', newProject, limits],
  ['toastCopyLongText', newProject, async page => {
    await page.locator('#np-repo').fill(newProjectLongText)
    await page.getByRole('button', { name: '建好，去检查' }).click()
    await expect(toast(page)).toContainText(toastCopyLongText.replace('\n', ' '))
  }],
  ['selectControlsLongText', repo, async page => {
    await expect(page.getByRole('option', { name: selectControlsLongText, exact: true })).toBeVisible()
  }],
  ...['selectControlsUnknown', 'repositoryUnknown'].map(name => [name, repo, page =>
    expect(main(page).getByText(/^仓库分支未知/)).toBeVisible()]),
  ['botsError', members, page => exact(main(page).getByRole('alert'), '加载失败')],
  ['botsLongText', members, page => exact(main(page), '交付批次归档和跨工作区切换复核 · 折纸 Bot')],
  ['botsNumericLimits', '/', async page => {
    await main(page).getByRole('button', { name: /cadora.*Bot 槽位/ }).click()
    const dialog = page.getByRole('dialog')
    for (const count of [1, 64]) await exact(dialog, `槽位上限 ${count}`)
  }],
  ['avatarEditorDisabled', '/p/cadora/settings?avatar=cad-dev', async page => {
    const dialog = page.getByRole('dialog')
    const save = dialog.getByRole('button', { name: '保存并应用' })
    await save.click()
    await expect(save).toBeDisabled()
  }],
  ['spacesLongText', '/spaces', page =>
    exact(main(page), '交付归档空间 · 用于验证跨工作区批次索引迁移和预览截图保留')],
  ['quotaDisabled', '/spaces', async page => {
    const reset = main(page).locator('[data-pattern-card]').filter({ hasText: '琥珀演示节点' })
      .getByRole('button', { name: /解除|重试/ }).first()
    await reset.click()
    await expect(reset).toBeDisabled()
  }],
  ['switchControlsLongText', auto, page =>
    expect(main(page).getByRole('switch', { name: `${switchControlsLongText}启停` })).toBeVisible()],
  ['overlaysError', auto, async page => {
    await newAutomation(page, '等待删除的归档巡检')
    const row = page.locator('main :is(tr, li)').filter({ has: page.getByText('等待删除的归档巡检', { exact: true }) })
    await row.getByRole('button', { name: '删除', exact: true }).click()
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await dialog.getByRole('button', { name: '删除自动化' }).click()
    await expect(dialog.getByRole('alert')).toContainText('当前发布窗口暂时禁止删除自动化')
  }],
  ['boardCardNumericLimits', board, async page =>
    expect(await boardCard(page, 'T-91049', /^待办/)).toContainText('8192')],
  ['boardCardUnknown', board, async page => {
    const mobileMore = page.getByTestId('mobile-more-lanes')
    await expect(page.locator('main [data-lane]').first()).toBeVisible()
    if (await mobileMore.isVisible()) {
      await mobileMore.click()
      await page.getByRole('menuitem', { name: /^已完成/ }).click()
    } else {
      await page.getByTestId('lane-toggles').getByRole('button', { name: /已完成/ }).click()
    }
    const card = page.locator('main [data-task-id="T-91050"]:not(button)').first()
    await expect(card).toBeVisible()
    if (await mobileMore.isVisible()) await expect(card).toContainText('分支未知')
    else await expect(card.locator('[data-task-branch]')).toHaveCount(0)
  }],
  ['badgesLongText', board, async page =>
    expect(await boardCard(page, 'T-91108', /^待办/)).toContainText('交付批次跨空间切换后的历史记录核对')],
  ...['boardFiltersLongText', 'tabsChipsLongText'].map(name => [name, board, async page => {
    const labels = page.getByTestId('label-filter-button')
    await openBoardFilter(page, labels)
    await labels.click()
    await page.getByRole('menuitemradio', { name: '交付批次跨空间切换后的历史记录核对' }).click()
    await expect(labels).toHaveText('交付批次跨空间切换后的历史记录核对')
  }]),
  ...['boardFiltersUnknown', 'tabsChipsUnknown'].map(name => [name, board, async page => {
    const running = page.getByTestId('status-filter-count-running')
    await openBoardFilter(page, running)
    await expect(running).toHaveText('(未知)')
  }]),
  ['commonListsError', board, page =>
    expect(main(page).getByRole('alert').getByText(/无法加载.*任务/).first()).toBeVisible()],
  ['boardSubtasksNumericLimits', '/p/mist-tide/group?tab=board', async page => {
    const card = await boardCard(page, 'T-91028', /进行中|处理中/)
    await card.locator('[data-subtask-toggle]').click()
    await expect(page.locator('[data-subtask-list="T-91028"] [data-subtask-id^="T-774"]')).toHaveCount(64)
  }],
  ['taskDetailUnknown', task('T-91048'), page =>
    expect(main(page).getByText(/未知实例/).first()).toBeVisible()],
  ['taskDetailNumericLimits', task('T-91048'), page =>
    expect(main(page).getByText(/第 2048 次运行/).first()).toBeVisible()],
  ['taskDetailDisabled', '/p/mist-tide/task/T-91021', async page => {
    const actions = page.getByRole('group', { name: '任务操作' })
    await actions.getByRole('button', { name: /合并/ }).click()
    await expect(actions.getByRole('button', { name: '打回修改' })).toBeDisabled()
  }],
  ['taskActionsError', task('T-91049'), async page => {
    if (page.viewportSize().width >= 1024) {
      const card = main(page).getByRole('group', { name: '任务操作' })
      await expect(card.getByRole('button', { name: '取消任务' })).toBeVisible()
      await card.getByRole('button', { name: '取消任务' }).click()
      const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'))
      await dialog.getByRole('button', { name: /取消任务|确认取消/ }).click()
      await expect(toast(page)).toContainText(taskActionsError)
      return
    }
    const actions = page.getByRole('group', { name: '任务操作' })
    await expect(actions).toBeVisible()
    await actions.getByRole('button', { name: '更多', exact: true }).click()
    const retry = page.getByRole('button', { name: /^(重试|再给 2 次机会)$/ }).first()
    await retry.click()
    await expect(toast(page)).toContainText(taskActionsError)
  }],
  ['taskActionsLongText', task('T-91049'), async page => {
    const show = main(page).getByText('展开完整原因与探测日志', { exact: true })
    if (await show.isVisible()) await show.click()
    await expect(main(page).getByText(/先核对切换工作区前.*再从归档索引/s).first()).toBeVisible()
  }],
  ['taskFormsLongText', board, async page => {
    await page.getByRole('button', { name: '新建任务', exact: true }).first().click()
    const summary = page.getByRole('dialog').getByLabel('说明', { exact: true })
    await summary.fill(taskFormsLongText)
    await expect(summary).toHaveValue(taskFormsLongText)
  }],
  ['taskEvidenceNumericLimits', task('T-91193'), async page => {
    const section = main(page).locator('section[aria-label="验收标准"]')
    const expand = section.getByRole('button', { name: /已通过机器检查/ })
    if (await expand.isVisible()) await expand.click()
    await expect(section.getByRole('listitem')).toHaveCount(64)
  }],
  ['taskRunDisabled', '/p/mist-tide/task/T-91020', async page => {
    const run = main(page).locator('[data-pattern-card]').filter({ hasText: '执行时间线' })
    const action = run.getByRole('button', { name: '取消运行' })
    if (!await action.isVisible()) await run.getByRole('button', { name: /验收.*进行中/ }).first().click()
    await action.click()
    await expect(action).toBeDisabled()
  }],
  ['prototypePreviewNumericLimits', '/proto/P-9', page =>
    expect(main(page).getByText(/第 ?1024 ?版/).first()).toBeVisible()],
  ['prototypePreviewDisabled', '/proto/P-9', async page => {
    const approve = page.getByRole('button', { name: '通过原型' })
    await approve.click()
    await expect(approve).toBeDisabled()
  }],
  ['taskEvidenceDisabled', '/proto/P-9', async page => {
    await page.getByRole('button', { name: '提修改意见' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').first().fill('请在归档索引中补上原始验收截图的入口。')
    const send = dialog.getByRole('button', { name: /发给设计|提交修改意见/ })
    await send.click()
    await expect(send).toBeDisabled()
  }],
  ['appErrorError', engines, page => expect(notice(page)).toBeVisible()],
  ['appErrorLoading', engines, async page => {
    const retry = notice(page).getByRole('button', { name: '重试', exact: true })
    await retry.click()
    await expect(notice(page).getByRole('button', { name: '重试中' })).toBeDisabled()
  }],
  ['appErrorSuccess', engines, async page => {
    await notice(page).getByRole('button', { name: '重试', exact: true }).click()
    await exact(main(page), '萤石推理')
    await expect(notice(page)).toBeHidden()
  }],
]
