// cadora: T-565 C1 C2 C3 C4 C5 C6 C7 — source contract for the 公共收件箱 (built in T-564), independent of the demo data and server.
// cadora: T-607 C13 C14
// cadora: T-610 C1 C2
// Source and fixture checks: node web/e2e/inbox-groups.test.mjs
// Browser checks with a running mock preview: BASE_URL_PREVIEW=http://localhost:4173 node web/e2e/inbox-groups.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inbox as demoItems } from '../src/mock/data.ts'
import { createInboxHistory, emptyInbox } from '../src/mock/inbox.ts'

const page = readFileSync(new URL('../src/pages/inbox.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/pages/inbox.css', import.meta.url), 'utf8')
const grouping = readFileSync(new URL('../src/lib/inbox-groups.ts', import.meta.url), 'utf8')
const queries = readFileSync(new URL('../src/lib/queries.ts', import.meta.url), 'utf8')
const http = readFileSync(new URL('../src/lib/http.ts', import.meta.url), 'utf8')
const mock = readFileSync(new URL('../src/mock/api.ts', import.meta.url), 'utf8')
const api = readFileSync(new URL('../../internal/api/api.go', import.meta.url), 'utf8')
const migration = readFileSync(new URL('../../internal/store/schema_v69.sql', import.meta.url), 'utf8')

test('mark all read goes to the server, not only this browser', () => {
  assert.doesNotMatch(page, /cadora\.inbox\.read/)
  assert.match(page, /const markRead = useMarkInboxRead\(\)/)
  assert.match(page, /const isRead = \(item: InboxItem\) => !!item\.read/)
  assert.match(page, /markRead\.mutate\(ids/)
  assert.match(queries, /export function useMarkInboxRead\(\)[\s\S]*?api\.markInboxRead\(ids\)/)
  assert.match(http, /markInboxRead: \(ids: string\[\]\) => call\('POST', '\/inbox\/read', \{ ids \}\)/)
  assert.match(mock, /async markInboxRead\(ids: string\[\]\)/)
  assert.match(api, /"POST \/api\/v1\/inbox\/read"[\s\S]*?MarkInboxRead\(body\.IDs\)/)
  assert.match(migration, /CREATE TABLE IF NOT EXISTS inbox_reads/)
})

test('three underline tabs (Cadora Iris): 待处理, 已处理, 全部, each with its count', () => {
  assert.match(page, /const items = inbox\.data \?\? \[\]/)
  assert.match(page, /id: 'pending', label: '待处理', count: items\.length/)
  assert.match(page, /id: 'handled', label: '已处理', count: history\.length/)
  assert.match(page, /id: 'all', label: '全部', count: items\.length \+ history\.length/)
  assert.match(page, /import \{ Tabs \} from '@\/components\/ui\/tabs'/)
  assert.match(page, /<Tabs className=\{[^}]*inbox-filters[^}]*\} label="筛选收件箱" value=\{selectedTab\} onChange=\{selectFilter\}/)
  // Old single-group links still narrow the list under 待处理.
  assert.match(page, /const tab: 'pending' \| 'handled' \| 'all' = filter === 'all' \|\| filter === 'handled' \? filter : 'pending'/)
})

test('pending groups use the same arrays as their counts and handled items follow them', () => {
  assert.match(page, /decisions = items\.filter\(item => inboxGroup\(item\) === 'decisions'\)/)
  assert.match(page, /exceptions = items\.filter\(item => inboxGroup\(item\) === 'exceptions'\)/)
  assert.match(page, /title: '等你拍板', items: decisions/)
  assert.match(page, /title: '异常与卡住', items: exceptions/)
  // Cadora Inbox G10: each group heading folds its list and shows the same count.
  assert.match(page, /<InboxSectionTitle title=\{group\.title\} count=\{group\.items\.length\}/)
  assert.match(page, /visibleGroups\.map[\s\S]*group\.items\.map[\s\S]*\(filter === 'all' \|\| filter === 'handled'\) && <HandledSection/)
  assert.match(page, /history = handled\.filter\(entry => !liveIds\.has\(entry\.item\.id\)\)/)
})

test('card renders project, status, relative time, task title, summary and actions in order', () => {
  const card = page.slice(page.indexOf('function InboxCard'))
  assert.match(card, /projectName = projects\.data\?\.find\(project => project\.id === projectId\)\?\.name/)
  assert.match(card, /projectName && <Badge[^>]*className="inbox-project"[^>]*><span>\{projectName\}/)
  assert.match(card, /status && <Badge[^>]*className="inbox-status"[^>]*>\{status\}/)
  assert.match(card, /validTime\(item\.at\) && <TimeAgo at=\{item\.at\}/)
  assert.match(card, /const title = item\.taskId[^\n]*\$\{item\.taskId\} \$\{displayTitle/)
  assert.match(card, /className="inbox-card-meta"[\s\S]*<h3 className="inbox-card-title"[\s\S]*summary && <p className="inbox-card-summary"[^>]*>\{summary\}[\s\S]*className="inbox-card-actions"/)
  assert.match(card, /<Action size="compact"[\s\S]*?\{viewLabel\}\s*<\/Action>/)
  assert.match(card, /<Action size="compact" variant="primary"[\s\S]*?\{primaryLabel\}<\/Action>/)
  for (const label of ['查看原型', '查看详情', '确认通过', '确认并合并', '查看任务', '再给 2 次机会']) {
    assert.ok(card.includes(label), label)
  }
})

test('semantic tone: amber pending, green merge, red exceptions, shown by the icon and status text', () => {
  assert.match(page, /const tone: CardTone = issue \? 'danger' : item\.kind === 'merge' \? 'success' : group && status \? 'warning' : 'neutral'/)
  assert.match(page, /data-tone=\{tone\}/)
  assert.match(page, /<span className="inbox-card-icon" aria-hidden><Icon \/><\/span>/)
  assert.match(styles, /\.inbox-card \{[^}]*border-radius: var\(--ui-radius-card\)[^}]*background: var\(--ui-surface-2\)/)
  assert.doesNotMatch(styles, /\.inbox-card::before/)
  assert.match(styles, /\.inbox-card\[data-tone="warning"\] \{ --inbox-status-ink: var\(--ui-warning-ink\); \}/)
  assert.match(styles, /\.inbox-card\[data-tone="success"\] \{ --inbox-status-ink: var\(--ui-success-ink\); \}/)
  assert.match(styles, /\.inbox-card\[data-tone="danger"\] \{ --inbox-status-ink: var\(--ui-danger-ink\); \}/)
  for (const label of ['原型待确认', '待合并', '待拍板', '提案待审', '额度受限', '重试上限', '已回退', '任务卡住']) {
    assert.ok((page + grouping).includes(`'${label}'`), label)
  }
})

test('groups hold only what the spec defines; offline nodes, budget and debt sit under 其他通知', () => {
  assert.match(grouping, /const decisionKinds = new Set<InboxKind>\(\['prototype', 'merge', 'decision', 'knowledge'\]\)/)
  assert.match(grouping, /const exceptionKinds = new Set<InboxKind>\(\['failure', 'quota'\]\)/)
  assert.match(page, /const notices = items\.filter\(item => !inboxGroup\(item\)\)/)
  assert.match(page, /const showNotices = broad \|\| filter === 'notices'/)
  assert.match(page, /showNotices && notices\.length > 0 && \([\s\S]*?aria-label="其他通知"/)
  assert.match(page, /filter === 'notices' \|\| noticesOpen/)
  assert.match(page, /const noticesOpen = noticesExpanded \?\? !desktop/)
  // The notices sit after both pending groups and before the handled history.
  assert.ok(page.indexOf('visibleGroups.map') < page.indexOf('aria-label="其他通知"'))
  assert.ok(page.indexOf('aria-label="其他通知"') < page.indexOf("filter === 'handled') && <HandledSection"))
})

test('exception cards offer 查看任务 plus one type action, never two solid buttons', () => {
  const card = page.slice(page.indexOf('function InboxCard'))
  assert.match(card, /issue && \(\(hasTaskLink && !inlineView\) \|\| \(!!item\.quotaTarget && affected\.length > 0\)\) \? '查看任务'/)
  // The quota card's expansion lists every task it holds up, each linked to its task page.
  assert.match(card, /affected\.map\(task => \(\s*<Link key=\{task\.id\} to="\/p\/\$pid\/task\/\$tid"/)
  // Only one primary per card: the quota reset or the item's primary action, never both.
  assert.match(card, /item\.quotaTarget \? \([\s\S]*?variant="primary"[\s\S]*?\) : showPrimary && primary && \([\s\S]*?variant=\{[^\n]*'primary'\}/)
  assert.equal(card.match(/variant="primary"/g).length, 1)
  // The other operations (取消任务, 跳过这一步) are secondary, inside the expanded details.
  assert.match(card, /operations\.filter\(action => item\.quotaTarget \|\| action !== primary\)\.map\(action => \(\s*<Action key=\{action\.id\} size="compact" variant=[\s\S]*?disabled/)
})

test('missing fields never render placeholder copy', () => {
  assert.doesNotMatch(page, /未知/)
  assert.match(page, /projectName && <Badge/)
  assert.match(page, /status && <Badge/)
  assert.match(page, /summary && <p/)
})

test('the default demo provides a long title and mixed read states in the same group', () => {
  const decisions = demoItems.filter(item => ['prototype', 'merge', 'knowledge', 'decision'].includes(item.kind))
  assert.ok(decisions.some(item => item.title.length >= 60))
  assert.ok(decisions.some(item => item.read))
  assert.ok(decisions.some(item => !item.read))
  assert.ok(createInboxHistory().some(({ item }) => item.read && !demoItems.some(live => live.id === item.id)))
})

test('the empty demo fixture has no inbox entries', () => {
  assert.deepEqual(emptyInbox, [])
  assert.match(mock, /inbox: structuredClone\(inboxMode\(\) === 'empty' \? emptyInbox : seed\.inbox\)/)
})

const preview = process.env.BASE_URL_PREVIEW
test('the inbox tabs show exactly their counted entries on phone and PC', { skip: !preview }, async () => {
  const { chromium, expect } = await import('@playwright/test')
  const browser = await chromium.launch()
  try {
    for (const width of [375, 390, 500, 768, 1280, 1440]) {
      const phone = width < 768
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone })
      await page.goto(new URL('/#/inbox', preview).href)
      const groups = page.locator('.inbox-content .inbox-group')
      const decisions = groups.filter({ has: page.getByRole('heading', { name: /^等你拍板/ }) })
      const entries = groups.locator('li').filter({ has: page.locator('.inbox-card-title, [data-pattern-row-label]') })
      await expect(decisions.locator('.inbox-card').first()).toBeVisible()
      await expect(decisions.locator('[data-read="true"]').first()).toBeVisible()
      await expect(decisions.locator('.inbox-unread').first()).toBeVisible()
      const longTitle = decisions.locator('.inbox-card-title').filter({ hasText: 'T-91099' })
      await expect(longTitle).toHaveCSS('text-overflow', 'ellipsis')
      if (width <= 1280) {
        await expect.poll(() => longTitle.evaluate(title => title.scrollWidth > title.clientWidth)).toBe(true)
      }

      const tabs = page.getByRole('tablist', { name: '筛选收件箱' })
      const tabCount = async name => Number((await tabs.getByRole('tab', { name: new RegExp(`^${name}`) }).getAttribute('aria-label')).match(/(\d+)$/)[1])
      await expect(tabs.getByRole('tab', { name: /^待处理/ })).toHaveAttribute('aria-selected', 'true')
      // 待处理 holds every live entry; the notices start folded on PC.
      if (!phone) await page.getByTestId('inbox-notices').getByRole('button', { name: /^其他通知/ }).click()
      const pending = await tabCount('待处理')
      assert.ok(pending > 0)
      await expect(entries).toHaveCount(pending)
      await expect(page.getByTestId('inbox-handled')).toHaveCount(0)

      await tabs.getByRole('tab', { name: /^已处理/ }).click()
      const handled = await tabCount('已处理')
      assert.ok(handled > 0, 'the demo has handled entries')
      await expect(page.getByTestId('inbox-handled')).toBeVisible()
      await expect(groups).toHaveCount(1)
      await expect(entries).toHaveCount(handled)

      await tabs.getByRole('tab', { name: /^全部/ }).click()
      if (!phone) await page.getByTestId('inbox-notices').getByRole('button', { name: /^其他通知/ }).click()
      assert.equal(await tabCount('全部'), pending + handled)
      await expect(entries).toHaveCount(pending + handled)

      if (phone) {
        const nav = page.getByRole('navigation', { name: '主导航' })
        await expect(nav.getByRole('link')).toHaveCount(3)
        await expect(nav.locator('[aria-current="page"]')).toHaveText(/收件箱/)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        const failedTask = page.locator('.inbox-card').filter({ hasText: 'T-91049' })
        await failedTask.getByRole('button', { name: '查看任务' }).click()
        await expect(page).toHaveURL(/\/task\/T-91049/)
        await page.goBack()
        await expect(nav.getByRole('link', { name: /^收件箱/ })).toHaveAttribute('aria-current', 'page')
      } else {
        await expect(page.getByRole('navigation', { name: '主导航' })).toBeHidden()
      }

      await page.goto(new URL('/?inbox=empty#/inbox', preview).href)
      const empty = page.locator('.inbox-content')
      await expect(empty).toContainText(phone ? '收件箱为空' : '都处理完了')
      await expect(entries).toHaveCount(0)
      await expect(groups).toHaveCount(0)
      await expect(page.locator('.inbox-page')).not.toContainText('未知')
      for (const label of ['待处理', '已处理', '全部']) {
        await expect(tabs.getByRole('tab', { name: `${label} 0` })).toBeVisible()
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
