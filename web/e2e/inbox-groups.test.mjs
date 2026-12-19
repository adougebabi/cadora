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
const mobileHeader = readFileSync(new URL('../src/components/layout/mobile-page-header.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/pages/inbox.css', import.meta.url), 'utf8')
const queries = readFileSync(new URL('../src/lib/queries.ts', import.meta.url), 'utf8')
const http = readFileSync(new URL('../src/lib/http.ts', import.meta.url), 'utf8')
const mock = readFileSync(new URL('../src/mock/api.ts', import.meta.url), 'utf8')
const api = readFileSync(new URL('../../internal/api/api.go', import.meta.url), 'utf8')
const migration = readFileSync(new URL('../../internal/store/schema_v69.sql', import.meta.url), 'utf8')

test('header: title, one-line description, and the mark-all-read action (PC and phone)', () => {
  assert.match(page, /<DesktopPageHeader[^>]*title="公共收件箱"[^>]*subtitle="跨项目待你决策、验收与处理的事项"/)
  assert.match(page, /<MobilePageHeader[^>]*title="公共收件箱"[^>]*showBackLabel/)
  assert.match(mobileHeader, /<Action variant="ghost" size="compact"[\s\S]*?<ArrowLeft aria-hidden \/>\s*\{showBackLabel && backLabel\}/)
  assert.match(page, /!desktop && <CheckCheck aria-hidden/)
  assert.match(page, /\{desktopHeader \? '全部标为已读' : '全部已读'\}/)
})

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

test('desktop and mobile filters pass their item counts and selection to the shared Chip', () => {
  assert.match(page, /const items = inbox\.data \?\? \[\]/)
  assert.match(page, /id: 'all', label: '全部', count: items\.length \+ history\.length/)
  assert.match(page, /id: 'decisions', label: '需你拍板', count: decisions\.length/)
  assert.match(page, /id: 'exceptions', label: '异常与卡住', count: exceptions\.length/)
  assert.match(page, /id: 'notices', label: '其他通知', count: notices\.length/)
  assert.match(page, /id: 'handled', label: '已处理', count: history\.length/)
  assert.match(page, /全部条目包含 \$\{history\.length\} 条已处理事项/)
  assert.match(page, /'aria-description': id === 'all' && countsReady \? allCountDetail/)
  assert.match(page, /import \{ Chip \} from '@\/components\/ui\/chip'/)
  assert.match(page, /<Chip className="inbox-filters" label="筛选收件箱" value=\{filter\} onChange=\{desktop \? setFilter : selectFilter\}/)
  assert.match(page, /items=\{filters\.map\([\s\S]*?value: id,[\s\S]*?label: <>\{label\}\{\(desktop \|\| countsReady\)/)
})

test('pending groups use the same arrays as their filters and handled items follow them', () => {
  assert.match(page, /decisions = items\.filter\(item => inboxGroup\(item\) === 'decisions'\)/)
  assert.match(page, /exceptions = items\.filter\(item => inboxGroup\(item\) === 'exceptions'\)/)
  assert.match(page, /title: '需你拍板 \/ 确认', items: decisions/)
  assert.match(page, /title: '异常与卡住', items: exceptions/)
  assert.match(page, /\{group\.title\} <span>\(\{group\.items\.length\}\)<\/span>/)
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

test('semantic accent bar: amber pending, green merge, red exceptions; status pills carry text', () => {
  assert.match(page, /const tone: CardTone = issue \? 'danger' : item\.kind === 'merge' \? 'success' : group && status \? 'warning' : 'neutral'/)
  assert.match(page, /data-tone=\{tone\}/)
  assert.match(styles, /\.inbox-card \{[^}]*border-radius: var\(--ui-radius-card\)[^}]*background: var\(--ui-surface-2\)/)
  assert.match(styles, /\.inbox-card::before,[\s\S]*?inline-size: var\(--ui-card-accent-width\);\s*background: var\(--inbox-status-accent,/)
  assert.match(styles, /\.inbox-card\[data-tone="warning"\] \{\s*--inbox-status-accent: var\(--ui-warning\)/)
  assert.match(styles, /\.inbox-card\[data-tone="success"\] \{\s*--inbox-status-accent: var\(--ui-success\)/)
  assert.match(styles, /\.inbox-card\[data-tone="danger"\] \{\s*--inbox-status-accent: var\(--ui-danger\)/)
  for (const label of ['原型待确认', '待合并', '待拍板', '提案待审', '额度受限', '重试上限', '已回退', '任务卡住']) {
    assert.ok(page.includes(`'${label}'`), label)
  }
})

test('groups hold only what the spec defines; offline nodes, budget and debt sit under 其他通知', () => {
  assert.match(page, /const decisionKinds = new Set<InboxKind>\(\['prototype', 'merge', 'decision', 'knowledge'\]\)/)
  assert.match(page, /const exceptionKinds = new Set<InboxKind>\(\['failure', 'quota'\]\)/)
  assert.match(page, /const notices = items\.filter\(item => !inboxGroup\(item\)\)/)
  assert.match(page, /\(filter === 'all' \|\| filter === 'notices'\) && notices\.length > 0 && \([\s\S]*?aria-label="其他通知"/)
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
test('the inbox filters show exactly their counted entries on phone and PC', { skip: !preview }, async () => {
  const { chromium, expect } = await import('@playwright/test')
  const browser = await chromium.launch()
  try {
    for (const width of [375, 390, 500, 768, 1280, 1440]) {
      const phone = width < 768
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone })
      await page.goto(new URL('/#/inbox', preview).href)
      const groups = page.locator('.inbox-content .inbox-group')
      const decisions = groups.filter({ has: page.getByRole('heading', { name: /需你拍板 \/ 确认/ }) })
      const entries = groups.locator('li').filter({ has: page.locator('.inbox-card-title, [data-pattern-row-label]') })
      await expect(decisions.locator('.inbox-card').first()).toBeVisible()
      await expect(decisions.locator('[data-read="true"]').first()).toBeVisible()
      await expect(decisions.locator('.inbox-unread').first()).toBeVisible()
      if (phone) await expect(page.getByTestId('inbox-handled')).toBeVisible()
      const longTitle = decisions.locator('.inbox-card-title').filter({ hasText: 'T-91099' })
      await expect(longTitle).toHaveCSS('text-overflow', 'ellipsis')
      if (width <= 1280) {
        await expect.poll(() => longTitle.evaluate(title => title.scrollWidth > title.clientWidth)).toBe(true)
      }

      const filters = page.locator('[data-ui-chips][aria-label="筛选收件箱"]')
      const all = filters.getByRole('button', { name: /^全部 / })
      const cases = [
        ['需你拍板', decisions],
        ['异常与卡住', groups.filter({ has: page.getByRole('heading', { name: /^异常与卡住/ }) })],
      ]
      if (phone) cases.push(['其他通知', page.getByTestId('inbox-notices')], ['已处理', page.getByTestId('inbox-handled')])
      let total = 0
      for (const [label, section] of cases) {
        const button = filters.getByRole('button', { name: new RegExp(`^${label} \\(\\d+\\)$`) })
        await expect(button).toBeVisible()
        await button.click()
        await expect(button).toHaveAttribute('aria-pressed', 'true')
        await expect(section).toBeVisible()
        await expect(groups).toHaveCount(1)
        const count = Number((await button.innerText()).match(/\((\d+)\)/)[1])
        assert.ok(count > 0, label)
        await expect(entries).toHaveCount(count)
        total += count
      }
      await all.click()
      if (phone) {
        await expect(all).toHaveAttribute('aria-description', '全部条目包含 1 条已处理事项')
        await expect(all).toContainText('含已处理')
      } else {
        await expect(all).toHaveAttribute('aria-description', '全部条目包含 0 条已处理事项')
        const notices = page.getByTestId('inbox-notices')
        await notices.getByRole('button', { name: /^其他通知/ }).click()
        total += await notices.locator('.inbox-card').count()
      }
      await expect(entries).toHaveCount(total)
      assert.equal(Number((await all.innerText()).match(/\((\d+)\)/)[1]), total)

      if (phone) {
        const nav = page.getByRole('navigation', { name: '主导航' })
        const inboxTab = nav.getByRole('link', { name: /^收件箱/ })
        await expect(nav.getByRole('link')).toHaveCount(3)
        await expect(nav.locator('[aria-current="page"]')).toHaveText(/收件箱/)
        const header = page.getByTestId('inbox-bar')
        assert.equal((await header.boundingBox()).height, 48)
        const sticky = page.locator('.inbox-top')
        const top = await sticky.boundingBox()
        assert.ok(top.height <= 844 * 0.12)
        await expect(sticky).toHaveCSS('box-shadow', 'none')
        await expect(sticky).toHaveCSS('border-bottom-width', '1px')
        for (const name of ['返回', '全部已读']) {
          const button = header.getByRole('button', { name })
          const rect = await button.boundingBox()
          assert.ok(rect.width >= 44 && rect.height >= 44, name)
          await expect(button.locator('svg')).toHaveCount(1)
        }
        await expect(header.getByRole('button', { name: '返回' })).toHaveAttribute('data-button-variant', 'ghost')
        const rail = await filters.evaluate(scroller => {
          const style = getComputedStyle(scroller)
          return { before: parseFloat(style.paddingBlockStart), after: parseFloat(style.paddingBlockEnd), wraps: style.flexWrap }
        })
        assert.ok(rail.before > 0 && rail.after > 0)
        assert.equal(rail.wraps, 'nowrap')
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        const cards = decisions.locator('.inbox-card')
        const first = await cards.nth(0).boundingBox()
        const second = await cards.nth(1).boundingBox()
        assert.ok(first.y >= top.y + top.height)
        assert.ok(first.height <= 844 / 4)
        assert.ok(second.y + second.height <= (await nav.boundingBox()).y)
        assert.ok(await cards.nth(0).locator('.inbox-card-copy').evaluate(copy => copy.offsetWidth >= copy.parentElement.clientWidth * 2 / 3))
        for (const box of await cards.nth(0).locator('.inbox-card-actions > button').all()) {
          assert.ok((await box.boundingBox()).height <= 32)
        }
        const failedTask = page.locator('.inbox-card').filter({ hasText: 'T-91049' })
        await failedTask.getByRole('button', { name: '查看任务' }).click()
        await expect(page).toHaveURL(/\/task\/T-91049/)
        await expect(nav).toHaveCount(0)
        await page.goBack()
        await expect(inboxTab).toHaveAttribute('aria-current', 'page')
        await nav.getByRole('link', { name: '设置' }).click()
        await expect(nav.locator('[aria-current="page"]')).toHaveText('设置')
        await nav.getByRole('link', { name: '工作台' }).click()
        await expect(nav.locator('[aria-current="page"]')).toHaveText('工作台')
      } else {
        assert.equal((await page.getByTestId('inbox-bar').boundingBox()).height, width === 768 ? 46 : 48)
        await expect(page.getByRole('navigation', { name: '主导航' })).toBeHidden()
      }

      await page.goto(new URL('/?inbox=empty#/inbox', preview).href)
      const empty = page.locator('.inbox-content')
      await expect(empty).toContainText(phone ? '收件箱为空' : '都处理完了')
      await expect(empty).toContainText(phone ? '项目提交原型' : '当项目产生新的原型待确认')
      await expect(page.locator('.inbox-content [aria-busy="true"]')).toHaveCount(0)
      await expect(entries).toHaveCount(0)
      await expect(groups).toHaveCount(0)
      await expect(page.locator('.inbox-page')).not.toContainText('未知')
      if (phone) {
        await expect(page.getByRole('navigation', { name: '主导航' })
          .getByRole('link', { name: '收件箱', exact: true })).toHaveAttribute('aria-current', 'page')
      }
      for (const label of ['全部', ...cases.map(([label]) => label)]) {
        await expect(filters.getByRole('button', { name: new RegExp(`^${label} \\(0\\)`) })).toBeVisible()
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
