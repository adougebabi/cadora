// cadora: T-748 C1
// cadora: T-748 C2
// cadora: T-748 C3
// Every text inside a pressed chip (the inbox 「全部」 chip's 「含已处理」 note included) must read at ≥ 4.5:1
// against the chip's actual background, in light and dark themes, at five widths.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { chromium } from '@playwright/test'

const base = (process.argv[2] ?? '').replace(/\/$/, '')
if (!base) {
  console.error('usage: node t748-chip-selected-contrast.mjs <preview base URL>')
  process.exit(2)
}

const WIDTHS = [375, 390, 768, 1280, 1440]
// The inbox shows 「含已处理」 only below its 768px desktop query (useIsDesktop("(min-width: 768px)")).
const NOTE_BELOW = 768
const MIN_RATIO = 4.5

const PAGES = [
  {
    name: '公共收件箱',
    // Mock scene with unread items waiting on the person; 「全部」 is selected and carries its 「含已处理」 note on phones.
    path: '/#/inbox?mock-scenario=inbox-unread',
    ready: '.inbox-card',
    groups: [{
      name: '筛选收件箱',
      chips: page => page.getByRole('group', { name: '筛选收件箱' }).locator('[aria-pressed="true"]'),
      expect: width => ({ label: '全部', note: width < NOTE_BELOW ? '含已处理' : null }),
    }],
  },
  {
    name: '新建项目（在哪些空间上干活 / 合并方式）',
    path: '/#/projects/new',
    ready: '#np-spaces',
    groups: [
      {
        name: '在哪些空间上干活',
        chips: page => page.locator('section[aria-labelledby="np-spaces"] [aria-pressed="true"]'),
        expect: () => ({}),
      },
      {
        name: '合并方式',
        chips: page => page.getByRole('group', { name: '合并方式' }).locator('[aria-pressed="true"]'),
        expect: () => ({ label: '开 PR' }),
      },
    ],
  },
]

async function launch() {
  const helper = process.env.CADORA_EVIDENCE_DIR && path.join(process.env.CADORA_EVIDENCE_DIR, 'browser.cjs')
  if (helper && existsSync(helper)) return createRequire(import.meta.url)(helper)()
  return chromium.launch()
}

/** Reads each visible text run inside the chip with its color and the background actually painted under it. */
function measureChip(chip) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const rgba = css => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#000'
    ctx.fillStyle = css
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const over = (top, under) => {
    const a = top[3]
    return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(1)
  }
  const backgroundOf = el => {
    const layers = []
    for (let node = el; node; node = node.parentElement) {
      const bg = rgba(getComputedStyle(node).backgroundColor)
      if (bg[3] > 0) layers.push(bg)
      if (bg[3] >= 1) break
    }
    let color = [255, 255, 255, 1]
    if (!layers.length || layers[layers.length - 1][3] < 1) {
      const dark = document.documentElement.classList.contains('dark')
      color = dark ? [0, 0, 0, 1] : color
    }
    for (const layer of layers.reverse()) color = over(layer, color)
    return color
  }
  const lum = ([r, g, b]) => {
    const [lr, lg, lb] = [r, g, b].map(v => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
  }
  const ratio = (fg, bg) => {
    const [l1, l2] = [lum(fg), lum(bg)]
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  }

  const runs = []
  for (const el of [chip, ...chip.querySelectorAll('*')]) {
    const own = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim()
    if (!own) continue
    const style = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    if (style.visibility === 'hidden' || style.display === 'none' || box.width === 0 || box.height === 0) continue
    if (el.closest('.sr-only')) continue
    let opacity = 1
    for (let node = el; node && node !== chip.parentElement; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
    const bg = backgroundOf(el)
    const fgRaw = rgba(style.color)
    const fg = over([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * opacity], bg)
    runs.push({ text: own, color: style.color, background: `rgb(${bg.slice(0, 3).map(Math.round).join(' ')})`, ratio: Math.round(ratio(fg, bg) * 100) / 100 })
  }
  return { label: chip.textContent.trim(), runs }
}

const failures = []
const browser = await launch()
try {
  for (const scheme of ['light', 'dark']) {
    for (const width of WIDTHS) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, reducedMotion: 'reduce' })
      try {
        const page = await context.newPage()
        for (const target of PAGES) {
          const where = `${scheme} ${width}px ${target.name}`
          await page.goto(`${base}${target.path}`)
          try {
            await page.locator(target.ready).first().waitFor({ state: 'visible', timeout: 20000 })
          } catch {
            failures.push(`${where}: 页面没就绪，等不到 ${target.ready}`)
            continue
          }
          const themed = await page.evaluate(() => document.documentElement.classList.contains('dark'))
          if (themed !== (scheme === 'dark')) failures.push(`${where}: 主题没切到 ${scheme}`)

          for (const group of target.groups) {
            const chips = group.chips(page)
            try {
              await chips.first().waitFor({ state: 'visible', timeout: 10000 })
            } catch {
              failures.push(`${where} 「${group.name}」: 没命中选中的胶囊（[aria-pressed="true"]）`)
              continue
            }
            const want = group.expect(width)
            for (const chip of await chips.all()) {
              if (!await chip.isVisible()) continue
              const capsule = chip.locator('[data-ui-chip-capsule]')
              const root = await capsule.count() ? capsule.first() : chip
              const { label, runs } = await root.evaluate(measureChip)
              if (!runs.length) {
                failures.push(`${where} 「${group.name}」 选中胶囊「${label}」: 没有取到可见文字元素`)
                continue
              }
              if (want.label && !label.startsWith(want.label)) failures.push(`${where} 「${group.name}」: 选中胶囊是「${label}」，应为「${want.label}」`)
              if (want.note && !runs.some(run => run.text === want.note)) {
                failures.push(`${where} 「${group.name}」 选中胶囊「${label}」: 没命中次要说明文字「${want.note}」`)
              }
              for (const run of runs) {
                const line = `${where} 「${group.name}」 选中胶囊「${label}」 文字「${run.text}」 ${run.color} on ${run.background} = ${run.ratio}:1`
                if (run.ratio < MIN_RATIO) failures.push(`${line} < ${MIN_RATIO}:1`)
                else console.log(`ok  ${line}`)
              }
            }
          }
        }
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}

if (failures.length) {
  console.error(`\n${failures.length} 处选中胶囊文字对比度不达标或没命中：`)
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('\n所有选中胶囊文字对比度 ≥ 4.5:1')
