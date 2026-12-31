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
  ['dispatchBatchEmpty', group, async page => {
    const batch = message(page, 'cad-batch')
    await visible(batch, '暂无可显示的派工记录')
    await expect(batch.getByRole('listitem')).toHaveCount(0)
  }],
  ['dispatchBatchLongText', group, async page => {
    const batch = message(page, 'cad-batch')
    await expect(batch.getByRole('button', { name: /补齐交付草稿从编辑工作区送往验收工作区/ })).toBeVisible()
    await expect(batch.getByRole('button', { name: /为跨团队发布补充按批次归档/ })).toBeVisible()
    await batch.getByRole('button', { name: '分工与依赖' }).click()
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
    await visible(message(page, 'cad-batch'), '预计 2 分钟')
    await visible(message(page, 't769-dispatch-batch-migration'), '预计 24,000 分钟')
  }],
  ['acceptanceProgressLongText', group, async page => {
    const note = message(page, 'cad-check').getByText(/正在逐一比对交付指引/)
    await expect(note).toBeVisible()
    expect(await note.textContent()).toContain('\n截图核对完毕后将复查缓存恢复')
  }],
  ['acceptanceProgressNumericLimits', group, async page => {
    await visible(message(page, 'cad-check'), /0 \/ 2/)
    await visible(message(page, 't769-acceptance-progress-archive'), /9998 \/ 12000/)
  }],
  ['acceptanceReportNumericLimits', group, async page => {
    const first = message(page, 'cad-acc-fail')
    await first.getByRole('button', { name: '打开完整验收报告' }).click()
    const dialog = page.getByRole('dialog')
    await visible(dialog, /第 2 轮验收\s*·\s*1 秒$/)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await message(page, 'cad-acc-pass').getByRole('button', { name: '打开完整验收报告' }).click()
    await visible(dialog, /首轮验收\s*·\s*3 小时 20 分$/)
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
    const small = message(page, 'cad-merge-confirmation')
    await expect(small).toContainText('0 项通过')
    await expect(small.getByRole('button', { name: '查看完整报告（1 项检查）' })).toBeVisible()
    const large = message(page, 't769-merge-confirmation-archive')
    await expect(large).toContainText('9999 项通过')
    await expect(large.getByRole('button', { name: '查看完整报告（12000 项检查）' })).toBeVisible()
  }],
  ['mergeConfirmationUnknown', group, async page => {
    const card = message(page, 'cad-merge-confirmation')
    await expect(card).toContainText('通过数未知')
    await expect(card).toContainText(/分支\s*未知/)
  }],
  ['developmentRunDisabled', group, async page => {
    const card = message(page, 'cad-stopped')
    const skip = card.getByRole('button', { name: '跳过检查强制交验' })
    await expect(skip).toBeEnabled()
    await card.getByRole('button', { name: '重试', exact: true }).click()
    await expect(skip).toBeDisabled()
    await visible(card, /已重新排队/)
  }],
  ['developmentRunNumericLimits', group, async page => {
    await visible(message(page, 'cad-running'), /第 1 次运行/)
    await visible(message(page, 't769-development-run-archive'), /第 1000 次运行/)
  }],
  ['developmentCommitEmpty', group, async page => {
    const card = message(page, 'cad-submitted')
    await visible(card, '0 个文件')
    await expect(card.getByRole('button', { name: '文件列表' })).toHaveCount(0)
  }],
  ['developmentCommitUnknown', group, async page => {
    // An unknown verifier is left out of the sentence instead of shown as a member.
    const card = message(page, 'cad-submitted')
    await expect(card).toContainText('代码已提交，工作目录已清理。')
    await expect(card).not.toContainText('正在验收')
  }],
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
    await expect(page.getByTestId('pm-bar')).toContainText('状态未知')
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
      // Without the plan detail the card keeps the message's own summary and offers no approval.
      await expect(card.locator('[data-plan-state]')).toHaveText('v2 · 审批状态未知')
      await expect(card).toContainText('新增消息摘录表和两个摘录接口')
      await expect(card.getByRole('link', { name: '确认方案' })).toHaveCount(0)
    }]),
  ['groupPlanUnknown', group, page => visible(message(page, 'cad-plan-ready'), /^版本未知/)],
  ['pmPlanUnknown', pm, page => visible(message(page, 'cad-pm-plan-current'), /^版本未知/)],
  ['pmDraftError', pm, async page => {
    const card = page.locator('[data-decision-card="D-draft"]')
    await card.getByRole('button', { name: /按这个建/ }).click()
    await visible(card.getByRole('alert'), '「按这个建」提交失败，请重试。')
  }],
  ...extraChatCases,
])
