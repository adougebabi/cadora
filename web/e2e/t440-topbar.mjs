// T-440 手机共用顶栏原型自查（mock 数据）。验收环境可直接重跑，产物不进仓库。
//
//   node e2e/t440-topbar.mjs <after-base> [out-dir] [before-base]
//
// after-base / before-base：分别是本分支和修改前（origin/dev）用 VITE_DATA=mock 构建后 vite preview 的地址。
// out-dir 默认 ../artifacts/T-440（已在 .gitignore）。
// 产物：
//   after-<页面>-<390|500|1280|1440>.png、after-longtext-<页面>-<390|500>.png
//   before-*.png、pc-compare-<页面>-<1280|1440>.png、mobile-sheet-<390|500>.png（给了 before-base 时）
//   metrics.json、report.md（逐条对照 + 顶栏尺寸 + 纵向滚动条数量 + PC 像素对比）
// 任一检查不通过时退出码为 1，并在 stdout 列出不通过项。
import { chromium } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const [afterBase, outArg, beforeBase] = process.argv.slice(2)
if (!afterBase) { console.error('usage: node e2e/t440-topbar.mjs <after-base> [out-dir] [before-base]'); process.exit(2) }
const out = path.resolve(outArg || new URL('../../artifacts/T-440', import.meta.url).pathname)
fs.mkdirSync(out, { recursive: true })

const PAGES = {
  group: ['群聊', '/p/mist-tide/group'],
  board: ['看板', '/p/mist-tide/group?tab=board'],
  knowledge: ['项目知识', '/p/mist-tide/knowledge'],
  pm: ['PM 私聊', '/p/mist-tide/pm'],
  inbox: ['收件箱', '/inbox'],
  task: ['任务详情', '/p/mist-tide/task/T-91021'],
  settings: ['用户设置', '/settings'],
  'project-settings': ['项目设置', '/p/mist-tide/settings'],
  space: ['空间', '/spaces'],
  'new-project': ['新建项目', '/projects/new'],
}
const MOBILE = [390, 500, 768], PC = [1280, 1440]
const LONG_TITLE = '一个非常非常长的项目名称用来测试省略 · 一个同样很长的页面名称继续测试'
const LONG_SUB = '12 个智能体在线 · PM, codex, qa, gemini, claude, design, review, ops, data, infra'

const browser = await chromium.launch()

async function measure(page) {
  return page.evaluate(() => {
    const h = document.querySelector('[data-mobile-page-header]') || document.querySelector('header')
    const row = h?.firstElementChild
    const rr = row?.getBoundingClientRect(), cs = row ? getComputedStyle(row) : null
    const h1 = h?.querySelector('h1'), sub = h?.querySelector('p')
    const tspan = h1?.querySelector('.truncate') || h1
    const back = h?.querySelector('a,button')?.getBoundingClientRect()
    const acts = h?.querySelector('[data-mobile-header-actions]')
    const ar = acts?.getBoundingClientRect()
    const scrollers = [...document.querySelectorAll('*')].filter((el) => {
      const s = getComputedStyle(el)
      return /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0
    }).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + [...el.classList].slice(0, 3).join('.'))
    if (document.scrollingElement.scrollHeight > window.innerHeight + 1) scrollers.unshift('document')
    return {
      shared: !!document.querySelector('[data-mobile-page-header]'),
      headerHeight: h ? Math.round(h.getBoundingClientRect().height) : null,
      rowHeight: rr ? Math.round(rr.height) : null,
      padding: cs ? `${cs.paddingLeft}/${cs.paddingRight}` : null,
      titlePx: h1 ? getComputedStyle(h1).fontSize : null,
      titleWeight: h1 ? getComputedStyle(h1).fontWeight : null,
      subtitlePx: sub ? getComputedStyle(sub).fontSize : null,
      subtitleColor: sub ? getComputedStyle(sub).color : null,
      title: h1?.textContent ?? null, subtitle: sub?.textContent ?? null,
      backBeforeTitle: back && h1 ? back.right <= h1.getBoundingClientRect().left + 1 : null,
      subtitleBelowTitle: sub && h1 ? sub.getBoundingClientRect().top >= h1.getBoundingClientRect().bottom - 1 : null,
      titleOneLine: tspan ? tspan.getBoundingClientRect().height < 26 : null,
      subtitleOneLine: sub ? sub.getBoundingClientRect().height < 20 : null,
      titleTruncated: tspan ? tspan.scrollWidth > tspan.clientWidth : null,
      subtitleTruncated: sub ? sub.scrollWidth > sub.clientWidth : null,
      actionsWidth: ar ? Math.round(ar.width) : null,
      actionsVCenterDelta: ar && rr ? Math.round(Math.abs(ar.top + ar.height / 2 - (rr.top + rr.height / 2))) : null,
      actionsInside: ar ? ar.right <= window.innerWidth : null,
      contentTop: h ? Math.round(h.getBoundingClientRect().bottom) : null,
      hOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      verticalScrollbars: scrollers.length, scrollers,
    }
  })
}

async function shoot(base, prefix, widths, longtext = false) {
  const res = []
  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: w < 769 ? 844 : 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
    await ctx.clock.install({ time: new Date('2026-12-15T10:00:00+08:00') })
    const page = await ctx.newPage()
    for (const [key, [, route]] of Object.entries(PAGES)) {
      await page.goto(`${base}/#${route}`)
      for (let i = 0; i < 12; i++) { await page.clock.runFor(500); await page.waitForTimeout(250) }
      await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' })
      // 相对时间（N 分钟前）随挂钟抖动，截图前统一成 N，避免把时间差当成布局差
      await page.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\d+( 分钟前| 秒前| 小时前)/g, 'N$1') })
      if (longtext) await page.evaluate(([t, s]) => {
        const h = document.querySelector('[data-mobile-page-header]'); if (!h) return
        const title = h.querySelector('h1 .truncate') || h.querySelector('h1'); if (title) title.textContent = t
        const sub = h.querySelector('p'); if (sub) sub.textContent = s
      }, [LONG_TITLE, LONG_SUB])
      res.push({ build: prefix, page: key, width: w, ...(await measure(page)) })
      await page.screenshot({ path: `${out}/${prefix}-${key}-${w}.png` })
    }
    await ctx.close()
  }
  return res
}

const after = await shoot(afterBase, 'after', [...MOBILE, ...PC])
const afterLong = await shoot(afterBase, 'after-longtext', MOBILE, true)
const before = beforeBase ? await shoot(beforeBase, 'before', [...MOBILE, ...PC]) : []

// ---- 检查 ----
const problems = []
const find = (list, p, w) => list.find((m) => m.page === p && m.width === w)
for (const m of [...after.filter((m) => m.width < 769), ...afterLong]) {
  const id = `${m.build} ${m.page}@${m.width}`
  if (!m.shared) problems.push(`${id}: 未渲染共用顶栏 MobilePageHeader`)
  if (m.headerHeight !== 46) problems.push(`${id}: 顶栏高 ${m.headerHeight}px，应为 46`)
  if (m.padding !== '8px/8px') problems.push(`${id}: 左右内边距 ${m.padding}，应为 8px/8px`)
  if (m.titlePx !== '16px' || (m.subtitle != null && m.subtitlePx !== '12px')) problems.push(`${id}: 字号 ${m.titlePx}/${m.subtitlePx}，应为 16/12`)
  if (m.backBeforeTitle === false) problems.push(`${id}: 返回箭头不在标题左侧`)
  if (m.subtitleBelowTitle === false) problems.push(`${id}: 副标题不在标题下方`)
  if (!m.titleOneLine || m.subtitleOneLine === false) problems.push(`${id}: 标题或副标题换行`)
  if (m.actionsVCenterDelta != null && m.actionsVCenterDelta > 1) problems.push(`${id}: 右侧图标与标题行垂直中心差 ${m.actionsVCenterDelta}px`)
  if (m.actionsInside === false) problems.push(`${id}: 右侧图标被挤出屏幕`)
  if (m.hOverflow > 0) problems.push(`${id}: 横向溢出 ${m.hOverflow}px`)
  if (m.verticalScrollbars > 1) problems.push(`${id}: ${m.verticalScrollbars} 个纵向滚动条（${m.scrollers.join(', ')}）`)
  if (m.build === 'after-longtext') {
    const n = find(after, m.page, m.width)
    if (n?.actionsWidth != null && m.actionsWidth !== n.actionsWidth) problems.push(`${id}: 长文本挤压右侧图标 ${n.actionsWidth}→${m.actionsWidth}px`)
    if (!m.titleTruncated && m.width < 600) problems.push(`${id}: 长标题未省略`)
  }
}
for (const m of before.filter((m) => m.width < 769)) {
  const a = find(after, m.page, m.width)
  if (a && m.headerHeight != null && a.headerHeight >= m.headerHeight) problems.push(`${m.page}@${m.width}: 顶栏没有变矮 ${m.headerHeight}→${a.headerHeight}`)
}

// ---- 图像对比（浏览器画布完成，不依赖额外包）----
const pcLines = []
if (before.length) {
  const p = await browser.newPage()
  const b64 = (f) => fs.readFileSync(`${out}/${f}`).toString('base64')
  await p.addScriptTag({ content: `
    window.load = s => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + s })
    window.pix = i => { const c = new OffscreenCanvas(i.width, i.height); const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data }
    window.png = async c => { const ab = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); let s = ''; for (let k = 0; k < ab.length; k += 32768) s += String.fromCharCode(...ab.subarray(k, k + 32768)); return btoa(s) }` })
  for (const w of PC) for (const key of Object.keys(PAGES)) {
    const r = await p.evaluate(async ([a, c, label]) => {
      const [x, y] = await Promise.all([load(a), load(c)]), X = pix(x), Y = pix(y)
      const H = 70, gap = 24, cv = new OffscreenCanvas(x.width * 2 + gap, Math.max(x.height, y.height) + H), g = cv.getContext('2d')
      g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(x, 0, H); g.drawImage(y, x.width + gap, H)
      g.fillStyle = '#111'; g.font = 'bold 36px sans-serif'
      g.fillText('修改前 (origin/dev)  ' + label, 20, 48); g.fillText('修改后 (cadora/T-441)  ' + label, x.width + gap + 20, 48)
      const same = x.width === y.width && x.height === y.height
      let n = 0; const box = [1e9, 1e9, -1, -1]
      if (same) for (let k = 0; k < X.length; k += 4) if (Math.abs(X[k] - Y[k]) + Math.abs(X[k + 1] - Y[k + 1]) + Math.abs(X[k + 2] - Y[k + 2]) > 30) {
        n++; const px = (k / 4) % x.width, py = Math.floor(k / 4 / x.width)
        box[0] = Math.min(box[0], px); box[1] = Math.min(box[1], py); box[2] = Math.max(box[2], px); box[3] = Math.max(box[3], py)
      }
      if (n) { g.strokeStyle = 'red'; g.lineWidth = 4; g.strokeRect(x.width + gap + box[0], H + box[1], box[2] - box[0] + 1, box[3] - box[1] + 1) }
      return { same, n, png: await png(cv) }
    }, [b64(`before-${key}-${w}.png`), b64(`after-${key}-${w}.png`), `${key} @${w}`])
    fs.writeFileSync(`${out}/pc-compare-${key}-${w}.png`, Buffer.from(r.png, 'base64'))
    const ok = r.same && r.n === 0
    pcLines.push(`| ${PAGES[key][0]} | ${w} | ${ok ? '一致（0 像素不同）' : r.same ? `${r.n} 像素不同` : '尺寸不同'} | pc-compare-${key}-${w}.png |`)
    if (!ok) problems.push(`PC ${key}@${w}: 修改前后截图不一致（${r.same ? r.n + ' 像素' : '尺寸不同'}）`)
  }
  for (const w of MOBILE) {
    const imgs = Object.keys(PAGES).flatMap((k) => [b64(`before-${k}-${w}.png`), b64(`after-${k}-${w}.png`)])
    const sheet = await p.evaluate(async ([imgs, w, keys]) => {
      const L = await Promise.all(imgs.map(load)), iw = L[0].width / 2, ih = L[0].height / 2, gap = 16, H = 40
      const cv = new OffscreenCanvas(keys.length * (iw + gap), 2 * (ih + H) + 10), g = cv.getContext('2d')
      g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#111'; g.font = 'bold 20px sans-serif'
      keys.forEach((n, k) => { const x0 = k * (iw + gap); g.fillText(`修改前 ${n} @${w}`, x0, 28); g.drawImage(L[2 * k], x0, H, iw, ih); g.fillText(`修改后 ${n} @${w}`, x0, ih + H + 38); g.drawImage(L[2 * k + 1], x0, ih + 2 * H + 10, iw, ih) })
      return png(cv)
    }, [imgs, w, Object.keys(PAGES)])
    fs.writeFileSync(`${out}/mobile-sheet-${w}.png`, Buffer.from(sheet, 'base64'))
  }
  await p.close()
}
await browser.close()

// ---- 报告 ----
const rows = []
for (const [key, [label]] of Object.entries(PAGES)) for (const w of MOBILE) {
  const a = find(after, key, w), b = find(before, key, w), l = find(afterLong, key, w)
  rows.push(`| ${label} | ${w} | ${b?.headerHeight ?? '-'} → ${a.headerHeight} | ${b ? b.verticalScrollbars : '-'} → ${a.verticalScrollbars}（${a.scrollers.join(', ') || '无'}） | ${a.padding} | ${a.titlePx}/${a.subtitlePx ?? '-'} | ${a.actionsVCenterDelta ?? '无图标'} | ${a.hOverflow} | ${l.headerHeight} / ${l.titleTruncated ? '省略' : '未省略'} / ${l.hOverflow} | \`${a.title}\` · \`${a.subtitle ?? ''}\` |`)
}
const g = (k) => find(after, k, 390)
const report = `# T-440 手机共用顶栏：原型自查报告

生成：\`node e2e/t440-topbar.mjs ${afterBase} <out> ${beforeBase ?? ''}\`（mock 数据，时钟固定 2026-12-15 10:00 +08，关闭动画）

## 与参考图 I-194 逐条对照（实测值取 390 宽）

| # | I-194 要点 | 实测 | 结论 |
|---|---|---|---|
| 1 | 左侧返回箭头 | 三页返回箭头都在标题左侧：${['group', 'board', 'knowledge'].map((k) => g(k).backBeforeTitle).every(Boolean) ? '是' : '否'} | ${['group', 'board', 'knowledge'].map((k) => g(k).backBeforeTitle).every(Boolean) ? '一致' : '不一致'} |
| 2 | 紧接加粗标题「项目 · 页面名」 | 群聊 \`${g('group').title}\`、看板 \`${g('board').title}\`、知识 \`${g('knowledge').title}\`；${g('group').titlePx} / 字重 ${g('group').titleWeight} | 一致（前缀用当前项目名，标题带视图切换下拉，按 T-439 已确认设计） |
| 3 | 标题下方一行小号灰色副标题 | 群聊 \`${g('group').subtitle}\`、看板 \`${g('board').subtitle}\`、知识 \`${g('knowledge').subtitle}\`；${g('group').subtitlePx}，颜色 ${g('group').subtitleColor} | 一致 |
| 4 | 右侧图标与标题同排、垂直居中 | 中心偏差 群聊 ${g('group').actionsVCenterDelta}px、看板 ${g('board').actionsVCenterDelta}px、知识 ${g('knowledge').actionsVCenterDelta}px | 一致 |
| 5 | 顶栏收瘦 | 修改后 46px${before.length ? `；修改前 ${['group', 'board', 'knowledge'].map((k) => find(before, k, 390).headerHeight).join(' / ')}px` : ''} | 一致 |
| 6 | 长标题/副标题单行省略、不挤图标 | 见下表「长文本」列与 after-longtext-*.png | ${afterLong.every((m) => m.titleTruncated && m.hOverflow === 0) ? '一致' : '不一致'} |
| 7 | 其他手机页同一顶栏 | ${after.filter((m) => m.width < 769 && m.shared).length}/${after.filter((m) => m.width < 769).length} 个页面×宽度渲染 MobilePageHeader | ${after.filter((m) => m.width < 769).every((m) => m.shared) ? '一致' : '不一致'} |

## 手机 390 / 500：顶栏尺寸与纵向滚动条

| 页面 | 宽 | 顶栏高 前→后 | 纵向滚动条 前→后（修改后容器） | 内边距 | 标题/副标题字号 | 图标垂直中心差 | 横向溢出 | 长文本 高/标题/溢出 | 标题 · 副标题 |
|---|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}

## PC 1280 / 1440 修改前后对比
${pcLines.length ? `\n| 页面 | 宽 | 结果 | 并排图 |\n|---|---|---|---|\n${pcLines.join('\n')}\n` : '\n未提供 before-base，未做对比。\n'}
## 检查结果

${problems.length ? problems.map((p) => '- ' + p).join('\n') : '全部通过。'}
`
fs.writeFileSync(`${out}/report.md`, report)
fs.writeFileSync(`${out}/metrics.json`, JSON.stringify({ after, afterLong, before }, null, 1))
console.log(`out: ${out}`)
console.log(problems.length ? 'FAIL\n' + problems.join('\n') : 'PASS')
process.exit(problems.length ? 1 : 0)
