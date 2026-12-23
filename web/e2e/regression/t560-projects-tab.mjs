// cadora: T-560 C4
// Verify the global settings "项目" tab displays connected projects with accurate status, bot/space counts,
// no "未知" placeholders, and working navigation to each project's settings page.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const projectsUrl = `${base}/#/settings?section=projects`

const expected = [
  { id: 'cadora', name: 'cadora', repo: 'repo.cadora.example/demo/cadora', status: '运行中', counts: '10 个 Bot · 2 个空间' },
  { id: 'mist-tide', name: '雾汐标本馆', repo: 'repo.mist-tide.example/demo/exhibits', status: '运行中', counts: '5 个 Bot · 2 个空间' },
  { id: 'sand-bell', name: '砂铃巡星台', repo: 'repo.sand-bell.example/demo/observatory', status: '空闲', counts: '2 个 Bot · 1 个空间' },
]

const layout = page => page.evaluate(() => ({
  scrollers: [...document.querySelectorAll('body *')].filter(el => {
    const style = getComputedStyle(el)
    return /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0
  }).map(el => el.tagName.toLowerCase()),
  overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
}))

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const step = waitDiagnostics(page)
  await step(projectsUrl, url => page.goto(url))
  await step(page.getByRole('heading', { name: '已接入项目' }), heading => heading.waitFor({ state: 'visible' }))

  const addLink = page.getByRole('link', { name: '接入新项目' })
  await step(addLink, link => link.waitFor({ state: 'visible' }))
  assert.match((await step(addLink, link => link.getAttribute('href'))) || '', /#\/projects\/new/, '接入新项目 links to /projects/new')

  const section = page.locator('section[aria-labelledby="connected-projects"]')
  const items = section.locator('ul > li')
  await step(items.first(), item => item.waitFor({ state: 'visible' }))
  assert.equal(await items.count(), expected.length, 'renders all 3 mock projects')
  assert.equal((await step(section, target => target.innerText())).includes('未知'), false, 'never shows 未知 placeholder')

  for (let i = 0; i < expected.length; i++) {
    const item = items.nth(i)
    const exp = expected[i]
    const text = await step(item, target => target.innerText())
    assert.ok(text.includes(exp.name), `row ${i} shows project name ${exp.name}`)
    assert.ok(text.includes(exp.repo), `row ${i} shows repo ${exp.repo}`)
    assert.ok(text.includes(exp.status), `row ${i} shows status ${exp.status}`)
    assert.ok(text.includes(exp.counts), `row ${i} shows counts ${exp.counts}`)
    const link = item.getByRole('link', { name: `进入项目设置 · ${exp.name}` })
    assert.match((await step(link, target => target.getAttribute('href'))) || '', new RegExp(`#/p/${exp.id}/settings`), `row ${i} links to /p/${exp.id}/settings`)
  }

  // Click "进入项目设置" for mist-tide and verify navigation to project settings.
  const projectLink = section.getByRole('link', { name: '进入项目设置 · 雾汐标本馆' })
  await step(projectLink, link => link.click())
  await step('雾汐标本馆项目设置 URL', () => page.waitForURL(/#\/p\/mist-tide\/settings/))
  await step(page.getByRole('heading', { level: 1 }), heading => heading.waitFor({ state: 'visible' }))
  await page.close()

  for (const width of [375, 768]) {
    const mobile = await browser.newPage({ viewport: { width, height: 812 } })
    const mobileStep = waitDiagnostics(mobile)
    await mobileStep(projectsUrl, url => mobile.goto(url))
    await mobileStep(mobile.getByRole('heading', { name: '已接入项目' }), heading => heading.waitFor({ state: 'visible' }))
    await mobileStep(mobile.locator('section[aria-labelledby="connected-projects"] ul > li').first(),
      item => item.waitFor({ state: 'visible' }))
    const { scrollers, overflowX } = await layout(mobile)
    assert.ok(scrollers.length <= 1, `single vertical scroller at ${width}: ${scrollers}`)
    assert.equal(overflowX, false, `no horizontal overflow at ${width}`)
    await mobile.close()
  }

  console.log('t560-projects-tab: ok')
} finally {
  await browser.close()
}
