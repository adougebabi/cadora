// cadora: T-749 C3
// 守护型：PC 端（1024 / 1280 / 1440）的公共收件箱不受手机端底部安全区改动影响。
// 断言：没有手机端 tab 外壳与底部悬浮导航；<main> 铺到视口底边、底部内边距为 0（不出现裁切接缝，也不留多余空白）；
// 滚到底时收件箱页面的底边贴住 <main> 底边（列表后面没有为导航预留的空白）。
// 用法：node web/e2e/regression/t749-inbox-pc-unchanged.mjs <预览地址>
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const WIDTHS = [1024, 1280, 1440]
const HEIGHT = 900
const failures = []

const browser = await chromium.launch()
try {
  for (const width of WIDTHS) {
    for (const path of ['/#/inbox', '/#/inbox?inbox=long-history']) {
      const label = `${width}px ${path}`
      const context = await browser.newContext({ viewport: { width, height: HEIGHT }, reducedMotion: 'reduce', serviceWorkers: 'block' })
      try {
        const page = await context.newPage()
        await page.goto(base + path)
        try {
          await page.locator('main .inbox-page .inbox-history > li').first().waitFor({ state: 'visible', timeout: 20_000 })
        } catch {
          failures.push(`${label}: 没命中「已处理」列表行 main .inbox-page .inbox-history > li`)
          continue
        }
        const m = await page.evaluate(async () => {
          const main = document.querySelector('main')
          main.scrollTop = main.scrollHeight
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const inbox = main.querySelector('.inbox-page')
          return {
            vh: window.innerHeight,
            tabShell: !!document.querySelector('.tab-shell'),
            nav: !!document.querySelector('nav[aria-label="主导航"]'),
            mainBottom: main.getBoundingClientRect().bottom,
            mainPaddingBottom: getComputedStyle(main).paddingBottom,
            atBottom: Math.abs(main.scrollTop - (main.scrollHeight - main.clientHeight)) <= 1,
            scrolls: main.scrollHeight > main.clientHeight,
            inboxBottom: inbox?.getBoundingClientRect().bottom ?? null,
          }
        })
        if (m.tabShell) failures.push(`${label}: 出现了手机端外壳 .tab-shell`)
        if (m.nav) failures.push(`${label}: 出现了底部悬浮导航 nav[aria-label="主导航"]`)
        if (Math.abs(m.mainBottom - m.vh) > 0.5) failures.push(`${label}: main bottom=${m.mainBottom} 没铺到视口底边 ${m.vh}（底部出现接缝或空白）`)
        if (m.mainPaddingBottom !== '0px') failures.push(`${label}: main 底部内边距变成 ${m.mainPaddingBottom}（改动前为 0px）`)
        if (m.inboxBottom === null) failures.push(`${label}: 没命中 main .inbox-page`)
        else if (m.scrolls && m.atBottom && Math.abs(m.inboxBottom - m.mainBottom) > 1) {
          failures.push(`${label}: 滚到底后 .inbox-page bottom=${m.inboxBottom} 与 main bottom=${m.mainBottom} 之间多出空白`)
        }
        console.log(`${label}: main bottom=${m.mainBottom}/${m.vh}，padding-bottom=${m.mainPaddingBottom}，inbox bottom=${m.inboxBottom}，可滚动=${m.scrolls}`)
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}

if (failures.length) {
  console.error(`t749-inbox-pc-unchanged 失败：\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('t749-inbox-pc-unchanged 通过')
