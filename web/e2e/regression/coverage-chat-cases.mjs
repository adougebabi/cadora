import { expect as playwrightExpect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { composerLongText, composerNumericLimits } from '../../src/mock/coverage-states.ts'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const group = '/p/cadora/group'
const mist = '/p/mist-tide/group'
const pm = '/p/cadora/pm'
const mistPm = '/p/mist-tide/pm'
const message = (page, id) => page.locator(`[data-message-id="${id}"]`)
const composer = page => page.locator('main textarea').last()
const quota = page => message(page, 'g9')
const contains = (route, id, text) => [route, page => expect(message(page, id)).toContainText(text)]

const content = {
  designProgressLongText: contains(mist, 'g-design-progress', /先核对切换工作区前.*再从归档索引/s),
  designProgressUnknown: contains(mist, 'g-design-progress', '版本未知'),
  groupPrototypeNumericLimits: contains(mist, 'g10', /第 ?1024 ?版/),
  groupPrototypeUnknown: contains(mist, 'g10', /分支未知.*提交未知/s),
  groupInvestigationError: contains(group, 'cad-filter-investigation', '部分调查结果未能记录，见完整报告'),
  groupQuotaLongText: contains(mist, 'g9', /先核对切换工作区前.*再从归档索引/s),
  retryCardNumericLimits: contains(group, 'cad-g5', '第 1024 次重试'),
  pmDraftUnknown: contains(pm, 'cad-draft', '派发至 未知'),
  pmPlanSuccess: contains(pm, 'cad-pm-plan-current', '已确认并创建任务'),
  pmPrototypeNumericLimits: contains(mistPm, 'm5', /第 ?1024 ?版/),
  pmResultError: contains(mistPm, 'm6', '验收未通过：切换工作区后仍显示上一批交付记录'),
  pmStreamError: contains(pm, 't769-stream-error', '备用空间断开，回复未能完成。'),
}

function busy(route, id, name) {
  return [route, async page => {
    const action = message(page, id).getByRole('button', { name, exact: true })
    await expect(action).toBeEnabled()
    await action.click()
    await expect(action).toBeDisabled()
  }]
}

function planCount(route, id, count) {
  return [route, async page => {
    const card = message(page, id)
    await expect(card.locator('[data-plan-state]')).toHaveText('v2 · 待确认')
    await expect(card).toContainText(count ? '按历史交付批次重建摘录索引' : '无需新增开发任务')
    await expect(card.getByRole('link', { name: '消息摘录后端技术方案' })).toBeVisible()
    await expect(card.getByRole('link', { name: '确认方案', exact: true })).toBeVisible()
    await expect(card.getByText(`确认后创建 ${count} 个任务`, { exact: true })).toBeVisible()
  }]
}

// Quota figures and the waiting tasks sit in the 额度限制 sheet (Cadora Iris 07).
function quotaSheet(text) {
  return [mist, async page => {
    await quota(page).getByRole('button', { name: '查看详情' }).click()
    await expect(page.getByRole('dialog', { name: '额度限制' })).toContainText(text)
  }]
}

export const extraChatCases = [
  ['groupQuotaEmpty', ...quotaSheet('没有挂起的任务')],
  ['groupQuotaNumericLimits', ...quotaSheet('剩余0 次 / 上限 120000 次')],
  ['groupQuotaUnknown', ...quotaSheet('剩余未知')],
  ['groupInvestigationNumericLimits', group, async page => {
    const card = message(page, 'cad-filter-investigation')
    await expect(card).toContainText('已记录待办：1 项')
    await card.getByRole('button', { name: '查看完整报告' }).click()
    await expect(page.getByRole('dialog', { name: '调查报告' })).toContainText('256 项等你决定')
  }],
  ['groupPlanNumericLimits', ...planCount(group, 'cad-plan-ready', 2048)],
  ['pmPlanEmpty', ...planCount(pm, 'cad-pm-plan-current', 0)],
  ['pmPlanNumericLimits', ...planCount(pm, 'cad-pm-plan-current', 2048)],
  ...Object.entries(content).map(([name, [route, check]]) => [name, route, check]),
  ['pmResultDisabled', ...busy(mistPm, 'm6', '合并')],
  ['groupResultDisabled', ...busy(mist, 'g11', '合并')],
  ['pmPrototypeDisabled', ...busy(mistPm, 'm5', '通过')],
  ['groupPrototypeDisabled', mist, async page => {
    const card = message(page, 'g10')
    await card.getByRole('button', { name: /通过/ }).last().click()
    await expect(card.getByRole('button', { name: '提修改意见', exact: true })).toBeDisabled()
  }],
  ['pmStreamDisabled', ...busy(pm, 't769-stream-error', '重试回复')],
  ['groupQuotaDisabled', mist, page =>
    expect(quota(page).getByRole('button', { name: '等待恢复中' })).toBeDisabled()],
  ['groupQuotaError', mist, async page => {
    // 解除暂停 sits in the 额度限制 sheet (Cadora Iris 07); the error shows there.
    await quota(page).getByRole('button', { name: '查看详情' }).click()
    const sheet = page.getByRole('dialog', { name: '额度限制' })
    await sheet.getByRole('button', { name: '解除暂停' }).click()
    await expect(sheet.getByRole('alert')).toContainText('节点尚未确认额度恢复')
  }],
  ['composerLongText', group, page => expect(composer(page)).toHaveValue(composerLongText)],
  ['composerNumericLimits', group, async page => {
    const input = page.locator('[data-testid="image-input"]')
    const file = fileURLToPath(new URL('../../public/icon-192.png', import.meta.url))
    const attach = count => input.setInputFiles(Array.from({ length: count }, () => file))
    await attach(1)
    await expect(page.getByText(`1 / ${composerNumericLimits} 张`)).toBeVisible()
    await attach(composerNumericLimits - 1)
    await expect(page.getByText(`${composerNumericLimits} / ${composerNumericLimits} 张`)).toBeVisible()
    await attach(1)
    await expect(page.getByRole('alert').getByText(new RegExp(`一条消息最多 ${composerNumericLimits} 张`))).toBeVisible()
  }],
  ...[['mentionLongText', /跨工作区切换复核/], ['mentionUnknown', /未知/]].map(([name, text]) =>
    [name, group, async page => {
      await composer(page).fill('@')
      const option = page.getByRole('option').and(page.locator('[data-mention-option="cad-dev"]'))
      await expect(option).toContainText(text)
    }]),
]
