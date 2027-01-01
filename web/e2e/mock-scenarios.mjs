import { expect } from '@playwright/test'
import { planCardReply, workflowScrollSpaceCount } from '../src/mock/scenarios.ts'

export { workflowScrollSpaceCount }

const routes = {
  board: '/p/cadora/group?tab=board',
  'inbox-list': '/inbox',
  'workflow-scroll': '/p/cadora/settings?tab=workflow',
  'plan-card-reply': '/p/cadora/group',
  'plan-card-rewrite': '/p/cadora/group',
  'wip-cap-dispatch': '/p/cadora/group?tab=board',
}

export function mockScenarioUrl(base, scenario) {
  if (!Object.hasOwn(routes, scenario)) throw new Error(`未知 mock 场景：${scenario}`)
  const route = new URL(routes[scenario], base)
  route.searchParams.set('mock-scenario', scenario)
  return `${base.replace(/\/$/, '')}/#${route.pathname}${route.search}`
}

// The plan reply is a controlled form field. Prepare it through the UI before returning the fixture.
export async function openPlanCardReply(page, base, step) {
  await step(mockScenarioUrl(base, 'plan-card-reply'), url => page.goto(url))
  const card = page.locator('[data-message-id="t753-plan-card"] article')
  const section = card.getByRole('region', { name: '需要你确认', exact: true })
  await step(section, target =>
    expect(target, '缺少 mock 场景 plan-card-reply：未渲染带待拍板问题的方案卡').toBeVisible({ timeout: 15_000 }))
  await step(card, target => target.evaluate(element => element.scrollIntoView({ block: 'nearest', behavior: 'instant' })))
  // 逐题答复: 「其他」 opens a free-form answer for the current question.
  await step(section.getByRole('radio', { name: '其他', exact: true }), target => target.click())
  const input = section.getByRole('textbox', { name: '其他答复' })
  await step(input, target => expect(target, 'plan-card-reply 场景缺少答复框').toBeVisible())
  await step(input, async target => {
    await target.fill(planCardReply)
    await target.evaluate(element => element.blur())
    await expect(target).toHaveValue(planCardReply)
  })
  await step(section.getByRole('button', { name: '预览答复', exact: true }), target => target.click())
  const preview = card.getByRole('region', { name: '预览答复', exact: true })
  await step(preview.getByText(planCardReply, { exact: true }), target => expect(target).toBeVisible())
  return preview
}
