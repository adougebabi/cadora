// cadora: T-609 C5
// cadora: T-609 C6
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [390, 500, 768, 1280, 1440]) {
    const mobile = width < 768
    const height = mobile ? 844 : 1000
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, reducedMotion: 'reduce' })
    await page.goto(`${base}/#/inbox`)
    const header = page.getByTestId('inbox-bar')
    const sticky = page.locator('.inbox-top')
    const filters = page.getByRole('group', { name: '筛选收件箱' })
    const firstCard = page.locator('.inbox-card').first()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(firstCard).toBeInViewport({ ratio: 1 })
    await expect(header.getByRole('heading', { name: '公共收件箱' })).toBeInViewport({ ratio: 1 })
    // The full sticky region fits in the same viewport as the first card.
    await expect(sticky).toBeInViewport({ ratio: 1 })
    const scan = await page.locator('main').evaluate(main => {
      const top = main.querySelector('.inbox-top')
      const filters = main.querySelector('.inbox-filters')
      const firstCard = main.querySelector('.inbox-card')
      return {
        pageWidth: document.documentElement.scrollWidth,
        mainWidth: main.clientWidth,
        scrollWidth: main.scrollWidth,
        stickyBottom: top.getBoundingClientRect().bottom,
        filterWrap: getComputedStyle(filters).flexWrap,
        filterScroll: getComputedStyle(filters).overflowX,
        filterScrollBar: getComputedStyle(filters).scrollbarWidth,
        filterTop: filters.getBoundingClientRect().top,
        cardTop: firstCard.getBoundingClientRect().top,
      }
    })
    assert.ok(scan.pageWidth <= width && scan.scrollWidth <= scan.mainWidth, `${width}: no horizontal page overflow`)
    assert.ok(scan.stickyBottom <= scan.cardTop, `${width}: first card clears the sticky area`)
    assert.ok((await header.boundingBox()).height <= scan.filterTop, `${width}: filters clear the title row`)
    if (mobile) {
      assert.equal(scan.filterWrap, 'nowrap')
      assert.equal(scan.filterScroll, 'auto')
      assert.equal(scan.filterScrollBar, 'none')
      const scroll = await page.locator('main').evaluate(main => {
        main.scrollTop = main.scrollHeight
        return [main.scrollTop, main.querySelector('.inbox-top').getBoundingClientRect().top]
      })
      assert.ok(scroll[0] > 0 && scroll[1] === 0, `${width}: scrolling the list leaves its title and filters pinned`)
      await page.locator('main').evaluate(main => { main.scrollTop = 0 })
    } else if (width >= 1024) {
      await expect(nav).toHaveCount(0)
      await expect(header.getByText('跨项目待你决策、验收与处理的事项')).toBeVisible()
      const mark = header.getByRole('button', { name: '全部标为已读' })
      await expect(mark).toBeVisible()
      await expect(mark.locator('svg')).toHaveCount(0)
      // T-613 C5 moved the PC PageHeader of the three tab pages to the h-14 step.
      assert.equal((await header.boundingBox()).height, 56, `${width}: desktop retains the target branch header`)
      // T-614 C6 gives PC the same filter set as phones and a non-empty 已处理 group in the demo data.
      assert.deepEqual((await filters.getByRole('button').allTextContents()).map(label => label.replace(/ \(\d+\)$/, '')),
        ['全部', '需你拍板', '异常与卡住', '其他通知', '已处理'])
      assert.deepEqual(await page.locator('.inbox-content section.inbox-group h2').evaluateAll(headings =>
        headings.map(heading => heading.textContent.replace(/\s*\(\d+\)$/, ''))),
      ['需你拍板 / 确认', '异常与卡住', '其他通知', '已处理'])
      await expect(firstCard.locator('.inbox-card-meta')).toBeVisible()
      await expect(firstCard.locator('.inbox-project')).toHaveText('雾汐标本馆')
      await expect(firstCard.getByRole('heading', { name: /^T-91022/ })).toBeVisible()
      await expect(page.locator('.inbox-card').filter({ hasText: 'T-91099 跨多端公共收件箱' })
        .locator('.inbox-project')).toHaveText('cadora')
      await expect(firstCard.locator(':scope > .inbox-card-title-row > .inbox-card-title')).toBeVisible()
      await expect(firstCard.locator('.inbox-card-heading')).toHaveCount(0)
      const notices = page.getByRole('region', { name: '其他通知' })
      const toggle = notices.getByRole('button', { name: /^其他通知/ })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.click()
      await expect(notices.locator('.inbox-card')).toHaveCount(2)
      await toggle.click()
      const exceptions = page.getByRole('region', { name: /^异常与卡住/ })
      await expect(exceptions).toBeVisible()
      await filters.getByRole('button', { name: /^异常与卡住 / }).click()
      await expect(page.getByRole('region', { name: /^需你拍板/ })).toHaveCount(0)
      await expect(exceptions.locator('.inbox-card').first()).toBeVisible()
      await filters.getByRole('button', { name: /^全部 / }).click()
      await expect(firstCard).toBeVisible()
    }

    await page.close()
  }
  console.log('ok t609-inbox-layout')
} finally {
  await browser.close()
}
