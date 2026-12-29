// cadora: T-769 C1 C2
import { expect as playwrightExpect } from '@playwright/test'
import { checkScenarios } from './mock-coverage-preview.mjs'
import { extraPageCases, openBranchPicker } from './coverage-page-cases.mjs'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const automations = '/p/cadora/automations'
const projects = '/settings?section=projects'
const task = '/p/cadora/task/T-91193'
const setup = '/p/cadora/setup'
const workflow = '/p/cadora/settings?tab=workflow'
const skeleton = '[data-slot="skeleton"]'
const exact = (page, text) => page.getByText(text, { exact: true })
const main = page => page.getByRole('main')
const genericError = page => expect(exact(main(page).getByRole('alert'), '加载失败')).toBeVisible()
const toast = (page, text) => expect(exact(page.locator('[data-sonner-toast]'), text)).toBeVisible()

async function startAutomation(page) {
  await page.getByRole('button', { name: '新建自动化' }).click()
  const form = page.getByRole('dialog', { name: '新建自动化' })
  await form.getByLabel('名称', { exact: true }).fill('发布证据例行复核')
  await form.getByLabel('要做什么').fill('核对发布批次和预览截图。\n记录移动端和桌面端缺少的验收证据。')
  await form.getByRole('button', { name: /^(创建自动化|保存修改)$/ }).click()
  return form
}

const timeline = page => page.locator('[data-pattern-card]').filter({ has: exact(page, '执行时间线') })
const dailySwitch = page => page.getByRole('switch', { name: '每日进度汇报启停' })
const amberCard = page => page.locator('[data-pattern-card]').filter({
  has: page.locator('[data-pattern-card-heading]').getByText('琥珀演示节点', { exact: true }),
})

await checkScenarios([
  ['boardFiltersError', '/p/cadora/group?tab=board', async page => {
    await expect(main(page).locator('[data-lane]').first()).toBeVisible()
    await expect(main(page).getByRole('alert').getByText(/无法加载.*任务/).first()).toBeVisible()
  }],
  ['taskDetailError', '/p/cadora/task/T-91048', genericError],
  ['taskRunLoading', task, async page => {
    const card = timeline(page)
    await expect(card.locator(skeleton)).toBeVisible()
    await expect(card.getByRole('button', { name: /验收.*Playwright/ })).toBeVisible()
  }],
  ['taskRunNumericLimits', task, async page => {
    const card = timeline(page)
    const format = new Intl.NumberFormat('zh-CN')
    for (const n of [0, 12_000_000]) {
      await expect(card.getByTitle(`${format.format(n)} token`, { exact: true })).toBeVisible()
    }
  }],
  ['taskEvidenceError', task, page => expect(exact(main(page),
    '验收已保存检查日志，但截图归档失败：空间在上传改动后截图时断开。请重新运行截图检查。')).toBeVisible()],
  ['taskEvidenceUnknown', '/p/mist-tide/task/T-91020', page =>
    expect(exact(main(page), '已运行 未知')).toBeVisible()],
  ['knowledgeEditError', '/p/mist-tide/knowledge?tab=library&doc=KP-21', async page => {
    await main(page).getByRole('button', { name: '写入仓库' }).click()
    await expect(main(page).getByRole('alert')).toContainText('暂时无法写入知识库，请在仓库恢复后重试')
  }],
  ['prototypePreviewError', '/proto/P-9', genericError],
  ['inboxListError', '/inbox', async page => {
    await expect(exact(main(page).getByRole('alert'), '加载失败')).toBeVisible({ timeout: 30_000 })
  }],
  ['settingsProjectsEmpty', projects, page =>
    expect(exact(main(page), '还没有项目，通过「接入新项目」添加仓库')).toBeVisible()],
  ['settingsProjectsError', projects, genericError],
  ['automationsLoading', automations, async page => {
    await expect(main(page).locator(skeleton).first()).toBeVisible()
    await expect(dailySwitch(page)).toBeVisible()
  }],
  ['automationsError', automations, page =>
    expect(exact(main(page).getByRole('alert'), '无法读取自动化')).toBeVisible()],
  ['automationsLongText', automations, async page => {
    const error = main(page).getByText(/^上次失败：归档节点在报告生成期间断开/)
    await expect(error).toBeVisible()
    expect(await error.textContent()).toContain('\n网络恢复后，请从同一交付批次重跑汇报')
    await main(page).getByRole('button', { name: '编辑', exact: true }).click()
    const prompt = page.getByRole('dialog').getByLabel('要做什么')
    await expect(prompt).toHaveValue(
      '对照发布批次核对当天合入的任务，标出还没有验收证据的条目。\n整理需要复查的手机和桌面截图，附上预览地址及任务链接，最后列出明天优先复查的工作。',
    )
  }],
  ['automationsNumericLimits', automations, async page => {
    for (const label of ['每 30 分钟', '每 10080 分钟']) {
      await expect(exact(main(page), label)).toBeVisible()
    }
  }],
  ['switchControlsLoading', automations, async page => {
    const control = dailySwitch(page)
    await expect(control).toBeChecked()
    await control.click()
    await expect(control).toBeDisabled()
    await expect(control).not.toBeChecked()
    await expect(control).toBeEnabled()
  }],
  ['switchControlsError', automations, async page => {
    const control = dailySwitch(page)
    await expect(control).toBeChecked()
    await control.click()
    await toast(page, '启停设置保存失败，请重试（每日进度汇报）')
    await expect(control).toBeChecked()
  }],
  ['switchControlsUnknown', automations, async page => {
    const row = page.locator('main :is(tr, li)').filter({ has: exact(page, '旧归档状态同步') })
    await expect(exact(row, '每天 18:00')).toBeVisible()
    await expect(exact(row, '未知').last()).toBeVisible()
    await expect(row.getByRole('switch')).toHaveCount(0)
  }],
  ['automationFormLoading', automations, async page => {
    const form = await startAutomation(page)
    await expect(form.getByLabel('名称', { exact: true })).toBeDisabled()
    await expect(form).toBeHidden()
    await expect(exact(main(page), '发布证据例行复核')).toBeVisible()
  }],
  ['automationFormError', automations, async page => {
    const form = await startAutomation(page)
    await expect(form.getByRole('alert')).toHaveText('无法保存自动化，调度器正在维护')
    await expect(form.getByLabel('名称', { exact: true })).toHaveValue('发布证据例行复核')
  }],
  ['queryErrorLongText', '/settings?section=engines', async page => {
    const error = main(page).getByText(/^无法读取 API 引擎：引擎列表同步失败/)
    await expect(error).toBeVisible()
    expect(await error.textContent()).toContain('\n请等待归档节点同步完成，再重试读取。')
  }],
  ['selectControlsError', '/p/cadora/settings?tab=repository', async page => {
    const picker = await openBranchPicker(page)
    await expect(exact(picker, '分支列表加载失败，可以继续填写分支名')).toBeVisible()
    await expect(picker.getByRole('button', { name: '重试', exact: true })).toBeVisible()
  }],
  ['modelTiersError', '/settings?section=model-tiers', page =>
    expect(main(page).getByRole('alert')).toContainText('全局档位读取失败：模型档位暂时无法读取')],
  ['newProjectError', '/projects/new', async page => {
    await page.getByLabel('仓库地址').fill('https://git.example.com/delivery/archive.git')
    await page.getByRole('button', { name: '建好，去检查' }).click()
    await toast(page, '指定空间暂时无法访问这个仓库，请检查仓库授权')
  }],
  ['setupDocsError', setup, async page => {
    await expect(exact(main(page), '没能检查项目说明')).toBeVisible()
    await expect(exact(main(page), '没拿到检查结果：仓库托管服务暂时无法读取项目说明')).toBeVisible()
  }],
  ['setupDocsDisabled', setup, async page => {
    await page.getByRole('button', { name: '让 PM 起草一份' }).click()
    await expect(page.getByRole('button', { name: 'PM 起草中…' })).toBeDisabled()
    await expect(exact(main(page), 'PM 起草好了，等你批准')).toBeVisible()
  }],
  ['workflowError', workflow, async page => {
    await expect(page.getByRole('tab', { name: '流程与策略', selected: true })).toBeVisible()
    const mode = page.getByRole('group', { name: '推进方式' })
    await mode.getByRole('button', { name: /确认后合并|自动合并/, pressed: false }).click()
    await toast(page, '保存失败，请检查网络后重试')
  }],
  ['workflowDisabled', workflow, async page => {
    const cap = page.getByRole('group', { name: '打回上限' })
    await expect(exact(cap, '10')).toBeVisible()
    await expect(cap.getByRole('button', { name: '增加打回上限' })).toBeDisabled()
  }],
  ['spacesEmpty', '/spaces', page => expect(exact(main(page), '还没有空间')).toBeVisible()],
  ['slotsError', '/spaces', async page => {
    const card = amberCard(page)
    await card.getByRole('button', { name: '修改', exact: true }).first().click()
    const slots = card.getByRole('spinbutton', { name: '槽位', exact: true })
    await slots.fill('2')
    await card.getByRole('button', { name: '保存', exact: true }).click()
    await toast(page, '空间节点未确认槽位更新，请稍后重试')
    await expect(slots).toHaveValue('2')
  }],
  ...extraPageCases,
])
