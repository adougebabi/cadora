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

const mobileLanes = page => page.getByRole('tablist', { name: '任务队列', exact: true })
const desktopBoard = page => page.getByTestId('board-toolbar')

async function boardLayout(page) {
  await expect(page.getByTestId('kanban-board')).toBeVisible()
  await expect(mobileLanes(page).or(desktopBoard(page))).toBeVisible()
  return await mobileLanes(page).isVisible() ? 'mobile' : 'desktop'
}

async function openBoardFilter(page) {
  if (await boardLayout(page) === 'mobile') {
    await page.getByTestId('group-bar').getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('menuitem', { name: '筛选任务', exact: true }).click()
    return page.getByTestId('mobile-filter-toolbar')
  }
  return desktopBoard(page)
}

async function boardCard(page, id, lane) {
  if (await boardLayout(page) === 'mobile') {
    const tab = mobileLanes(page).locator(`[data-lane-tab="${lane}"]`)
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
  }
  const card = main(page).locator(`section[data-lane="${lane}"] [data-task-id="${id}"]:not(button)`)
  await expect(card).toBeVisible()
  return card
}

export async function openBranchPicker(page) {
  await expect(page.getByRole('tab', { name: /^仓库与接入检查/, selected: true })).toBeVisible()
  await main(page).getByRole('button', { name: '选择分支', exact: true }).click()
  const picker = page.locator('[data-slot="popover-content"][aria-label="目标分支"]')
  await expect(picker.getByRole('combobox', { name: '目标分支' })).toBeVisible()
  return picker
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
    const refresh = main(page).getByRole('button', { name: '刷新知识', exact: true })
    if (!await refresh.filter({ visible: true }).count()) {
      await page.getByRole('button', { name: '收起项目导航', exact: true }).click()
    }
    await refresh.filter({ visible: true }).click()
    const pending = main(page).getByRole('button', { name: /^(正在)?刷新知识$/ }).filter({ visible: true })
    await expect(pending).toHaveAttribute('aria-busy', 'true')
    await expect(pending).toBeDisabled()
    await expect(refresh.filter({ visible: true })).toBeEnabled()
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
    const card = main(page).locator('[data-pattern-card]').filter({
      has: page.getByRole('switch', { name: '启用萤石推理', exact: true }),
    })
    await card.getByRole('button', { name: '编辑', exact: true }).click()
    await expect(page.getByRole('dialog').getByLabel('接口地址')).toHaveValue(apiEngineFormLongText)
  }],
  ['modelTiersLongText', '/settings?section=model-tiers', async page => {
    const model = main(page).getByRole('button', { name: 'GPT 高难度模型', exact: true })
    await expect(model).toBeEnabled()
    await expect(model).toHaveText(modelTiersLongText)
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
    const picker = await openBranchPicker(page)
    await expect(picker.getByRole('option', { name: selectControlsLongText, exact: true })).toBeVisible()
  }],
  ...['selectControlsUnknown', 'repositoryUnknown'].map(name => [name, repo, async page => {
    const picker = await openBranchPicker(page)
    await expect(picker.getByText(/^仓库分支未知/)).toBeVisible()
  }]),
  ['botsError', members, page => exact(main(page).getByRole('alert'), '加载失败')],
  ['botsLongText', members, page => exact(main(page), '交付批次归档和跨工作区切换复核 · 折纸 Bot')],
  ['botsNumericLimits', '/', async page => {
    await main(page).getByRole('button', { name: /cadora.*Bot 槽位/ }).click()
    const dialog = page.getByRole('dialog', { name: /cadora.*Bot 槽位/ })
    for (const [bot, count] of [['刻度 Bot', 1], ['折纸 Bot', 64]]) {
      const row = dialog.getByRole('listitem').filter({ has: page.getByText(bot, { exact: true }) })
      await exact(row, `槽位上限 ${count}`)
    }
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
    expect(await boardCard(page, 'T-91049', 'todo')).toContainText('8192')],
  ['boardCardUnknown', board, async page => {
    if (await boardLayout(page) === 'desktop') {
      const waiting = main(page).getByRole('region', { name: '等待中' })
        .locator('[data-task-id="T-91092"]')
      await expect(waiting).toContainText('未知实例')
      return
    }
    await page.getByTestId('mobile-more-lanes').click()
    await page.getByRole('menuitem', { name: /^已完成/ }).click()
    const card = main(page).locator('section[data-lane="done"] [data-task-id="T-91050"]:not(button)')
    await expect(card.getByText(/分支未知/)).toBeVisible()
  }],
  ['badgesLongText', board, async page =>
    expect(await boardCard(page, 'T-91108', 'todo')).toContainText('交付批次跨空间切换后的历史记录核对')],
  ...['boardFiltersLongText', 'tabsChipsLongText'].map(name => [name, board, async page => {
    const toolbar = await openBoardFilter(page)
    const labels = toolbar.getByRole('button', { name: /^按标签筛选/ })
    await labels.click()
    await page.getByRole('menuitemradio', { name: '交付批次跨空间切换后的历史记录核对' }).click()
    await expect(labels).toHaveText('交付批次跨空间切换后的历史记录核对')
  }]),
  ...['boardFiltersUnknown', 'tabsChipsUnknown'].map(name => [name, board, async page => {
    const toolbar = await openBoardFilter(page)
    await expect(toolbar.getByTestId('status-filter-count-running')).toHaveText('(未知)')
  }]),
  ['commonListsError', board, page =>
    expect(main(page).getByRole('alert').getByText(/无法加载.*任务/).first()).toBeVisible()],
  ['boardSubtasksNumericLimits', '/p/mist-tide/group?tab=board', async page => {
    const card = await boardCard(page, 'T-91028', 'doing')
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
    const details = main(page).locator('details[data-reason-detail]')
    await details.getByText('展开完整原因与探测日志', { exact: true }).click()
    const reason = details.getByText(/先核对切换工作区前.*再从归档索引/s)
    await expect(reason).toBeVisible()
    expect(await reason.textContent()).toContain('\n再从归档索引')
  }],
  ['taskFormsLongText', board, async page => {
    await page.getByRole('button', { name: '新建任务', exact: true }).first().click()
    const summary = page.getByRole('dialog').getByLabel('说明', { exact: true })
    await summary.fill(taskFormsLongText)
    await expect(summary).toHaveValue(taskFormsLongText)
  }],
  ['taskEvidenceNumericLimits', task('T-91193'), async page => {
    const section = main(page).locator('section[aria-label="验收标准"]')
    const expand = section.getByRole('button', { name: /64 条已通过机器检查/ })
    await expand.click()
    await expect(section.getByRole('listitem')).toHaveCount(64)
    await exact(section, '复核第 64 个交付索引能打开原始预览和验收证据。')
  }],
  ['taskRunDisabled', '/p/mist-tide/task/T-91020', async page => {
    const timeline = main(page).locator('[data-pattern-card]').filter({
      has: page.getByRole('heading', { name: '执行时间线', exact: true }),
    })
    const run = timeline.getByRole('button', { name: /^验收.*进行中/ })
    await expect(run).toBeVisible()
    if (await run.getAttribute('aria-expanded') === 'false') await run.click()
    await expect(run).toHaveAttribute('aria-expanded', 'true')
    const cancel = timeline.getByRole('button', { name: '取消运行', exact: true })
    await cancel.click()
    await expect(cancel).toBeDisabled()
    await expect(timeline.getByRole('button', { name: /^验收.*已取消/ })).toBeVisible()
  }],
  ['prototypePreviewNumericLimits', '/proto/P-9', async page => {
    await main(page).getByText('设计说明', { exact: true }).click()
    await expect(main(page).getByText(/从第 1 版迭代至第 1024 版/)).toBeVisible()
  }],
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
  ['appErrorLoading', '/p/cadora/group?tab=board', async page => {
    const retry = notice(page).getByRole('button', { name: '重试', exact: true })
    await retry.click()
    const pending = notice(page).getByRole('button', { name: '重试中', exact: true })
    await expect(pending).toBeVisible()
    await expect(pending).toBeDisabled()
    await expect(notice(page)).toBeHidden()
  }],
  ['appErrorSuccess', engines, async page => {
    await notice(page).getByRole('button', { name: '重试', exact: true }).click()
    await exact(main(page), '萤石推理')
    await expect(notice(page)).toBeHidden()
  }],
]
