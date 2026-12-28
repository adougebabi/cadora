// cadora: T-769 C1 C2
import { expect as playwrightExpect } from '@playwright/test'
import { checkScenarios } from './mock-coverage-preview.mjs'
import { extraChatCases } from './coverage-chat-cases.mjs'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const group = '/p/cadora/group'
const pm = '/p/cadora/pm'
const message = (page, id) => page.locator(`[data-message-id="${id}"]`)
const visible = (root, text) => expect(root.getByText(text, { exact: typeof text === 'string' })).toBeVisible()
const genericError = page => visible(page.getByRole('main').getByRole('alert'), '加载失败')

await checkScenarios([
  ['groupTimelineError', group, genericError],
  ['pmTimelineError', pm, genericError],
  ['dispatchCardNumericLimits', group, async page => {
    await visible(message(page, 'cad-dispatch'), '预计总耗时 ~1m')
    await visible(message(page, 't769-dispatch-migration'), '预计总耗时 ~12000m')
  }],
  ['dispatchBatchEmpty', group, async page => {
    const batch = message(page, 'cad-batch')
    await visible(batch, '本批派工 · 0 个任务')
    await expect(batch.getByRole('listitem')).toHaveCount(0)
  }],
  ['dispatchBatchLongText', group, async page => {
    const batch = message(page, 'cad-batch')
    await expect(batch.getByRole('button', { name: /补齐交付草稿从编辑工作区送往验收工作区/ })).toBeVisible()
    await expect(batch.getByRole('button', { name: /为跨团队发布补充按批次归档/ })).toBeVisible()
    await batch.getByRole('button', { name: '查看全部派工及依赖链' }).click()
    for (const [first, second] of [
      ['先在编辑工作区打开一份待提交的交付草稿', '切换到验收工作区后恢复草稿'],
      ['把桌面与移动端的验收截图按发布批次归档', '发布完成后从部署记录回查原始任务'],
    ]) {
      const note = batch.getByText(new RegExp(first))
      await expect(note).toBeVisible()
      expect(await note.textContent()).toContain(`\n${second}`)
    }
  }],
  ['dispatchBatchNumericLimits', group, async page => {
    await visible(message(page, 'cad-batch'), '预计总耗时 ~2m')
    await visible(message(page, 't769-dispatch-batch-migration'), '预计总耗时 ~24000m')
  }],
  ['acceptanceProgressLongText', group, async page => {
    const note = message(page, 'cad-check').getByText(/正在逐一比对交付指引/)
    await expect(note).toBeVisible()
    expect(await note.textContent()).toContain('\n截图核对完毕后将复查缓存恢复')
  }],
  ['acceptanceProgressNumericLimits', group, async page => {
    await visible(message(page, 'cad-check'), /第 1\/2 项/)
    await visible(message(page, 't769-acceptance-progress-archive'), /第 9999\/12000 项/)
  }],
  ['acceptanceReportNumericLimits', group, async page => {
    const first = message(page, 'cad-acc-fail')
    await first.getByRole('button', { name: '查看截图对比' }).click()
    const dialog = page.getByRole('dialog')
    await visible(dialog, /1 项检查未通过，3 项通过 1 秒/)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await message(page, 'cad-acc-pass').getByRole('button', { name: '查看完整验收报告' }).click()
    await visible(dialog, /完成了全量交付归档的索引比对 3 小时 20 分/)
  }],
  ['acceptanceDecisionEmpty', group, page =>
    visible(message(page, 'cad-guide-acceptance'), '本次验收未提供前后对比截图')],
  ['acceptanceDecisionError', group, async page => {
    const card = message(page, 'cad-guide-acceptance')
    await card.getByRole('button', { name: '确认并合并' }).click()
    await visible(card.getByRole('alert'), '验收结果已更新，请查看当前任务')
  }],
  ['mergeConfirmationError', group, async page => {
    const card = message(page, 'cad-merge-confirmation')
    await card.getByRole('button', { name: '核对后合并' }).click()
    await visible(card.getByRole('alert'), '操作未完成，可重试。')
  }],
  ['mergeConfirmationNumericLimits', group, async page => {
    await visible(message(page, 'cad-merge-confirmation'), /0\/1 项已通过/)
    await visible(message(page, 't769-merge-confirmation-archive'), /9999\/12000 项已通过/)
  }],
  ['mergeConfirmationUnknown', group, page =>
    visible(message(page, 'cad-merge-confirmation'), '未知/未知 项已通过 · 分支未知')],
  ['developmentRunDisabled', group, async page => {
    const card = message(page, 'cad-stopped')
    const skip = card.getByRole('button', { name: '跳过检查强制交验' })
    await expect(skip).toBeEnabled()
    await card.getByRole('button', { name: '重试这一步' }).click()
    await expect(skip).toBeDisabled()
    await visible(card, '已重新排队')
  }],
  ['developmentRunNumericLimits', group, async page => {
    await visible(message(page, 'cad-running'), /第 1 次运行/)
    await visible(message(page, 't769-development-run-archive'), /第 1000 次运行/)
  }],
  ['developmentCommitEmpty', group, async page => {
    const card = message(page, 'cad-submitted')
    await visible(card, '代码已提交（0 个文件已变更）')
    await expect(card.getByRole('listitem')).toHaveCount(0)
  }],
  ['developmentCommitUnknown', group, page =>
    expect(message(page, 'cad-submitted').getByRole('button', { name: '@未知' })).toBeVisible()],
  ['groupDecisionError', group, async page => {
    const card = page.locator('[data-decision-card="D-49-group"]')
    await card.getByRole('button', { name: /暂停排查/ }).click()
    await visible(card.getByRole('alert'), '「暂停排查」提交失败，请重试。')
  }],
  ['chatMessageError', group, async page => {
    const row = message(page, 't769-chat-send-failed')
    await visible(row, '请保留昨天的交付预览，等移动端复核完成再归档。')
    await visible(row.getByRole('alert'), '发送失败：群聊存储暂时不可用，请稍后重试')
  }],
  ['pmTimelineLongText', pm, async page => {
    const row = message(page, 't769-pm-timeline-note')
    await visible(row, /^我核对了上周三个发布批次的预览记录/)
    await visible(row, /^下一次交付从批次索引进入验收/)
  }],
  ['pmTimelineUnknown', pm, async page => {
    const bar = page.getByTestId('pm-bar')
    await expect(bar).toContainText('今日花费未知')
    await expect(bar).toContainText('状态未知')
    await visible(message(page, 'cad-p4'), /我会盯着 T-91048 的验收结果/)
  }],
  ['pmDecisionError', pm, async page => {
    const card = page.locator('[data-decision-card="D-limit"]')
    await card.getByRole('button', { name: /增加一次运行机会/ }).click()
    await visible(card.getByRole('alert'), '「增加一次运行机会」提交失败，请重试。')
  }],
  ...[[group, 'groupPlanError', 'cad-plan-ready'], [pm, 'pmPlanError', 'cad-pm-plan-current']]
    .map(([route, scene, id]) => [scene, route, async page => {
      const card = message(page, id)
      await visible(card, 'v2')
      await expect(card.getByRole('link', { name: '查看方案任务', exact: true })).toBeVisible()
      await expect(card.locator('[data-plan-point="risk"]')).toContainText('方案详情暂时无法读取。')
    }]),
  ['groupPlanUnknown', group, page => visible(message(page, 'cad-plan-ready'), '版本未知')],
  ['pmPlanUnknown', pm, page => visible(message(page, 'cad-pm-plan-current'), '版本未知')],
  ['pmDraftError', pm, async page => {
    const card = page.locator('[data-decision-card="D-draft"]')
    await card.getByRole('button', { name: /按这个建/ }).click()
    await visible(card.getByRole('alert'), '「按这个建」提交失败，请重试。')
  }],
  ...extraChatCases,
])
