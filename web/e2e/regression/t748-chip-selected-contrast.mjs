// cadora: T-748 C1
// cadora: T-748 C2
// cadora: T-748 C3
// Every text inside a selected choice (inbox tab with its count, chosen space, merge mode) must read at ≥ 4.5:1
// against the background actually painted under it, in light and dark themes, at five widths.
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()

const WIDTHS = [375, 390, 768, 1280, 1440]
const MIN_RATIO = 4.5

const PAGES = [
  {
    name: '收件箱',
    // Mock scene with unread items waiting on the person; 「待处理」 is selected and carries its count.
    path: '/#/inbox?mock-scenario=inbox-unread',
    ready: '.inbox-group article',
    groups: [{
      name: '筛选收件箱',
      chips: page => page.getByRole('tablist', { name: '筛选收件箱' }).getByRole('tab', { selected: true }),
      expect: () => ({ label: '待处理', note: /^\d+$/ }),
    }],
  },
  {
    name: '接入新项目（选择在线空间 / 合并方式）',
    path: '/#/projects/new',
    ready: '#np-spaces',
    groups: [
      {
        name: '选择在线空间',
        chips: page => page.getByRole('region', { name: '选择在线空间' }).getByRole('checkbox', { checked: true }),
        expect: () => ({ note: /^已选$/ }),
      },
      {
        name: '合并方式',
        chips: page => page.getByRole('radiogroup', { name: '合并方式' }).getByRole('radio', { checked: true }),
        expect: () => ({ label: '开 PR' }),
      },
    ],
  },
]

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
const browser = await launchBrowser()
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
              failures.push(`${where} 「${group.name}」: 没命中选中项`)
              continue
            }
            const want = group.expect()
            for (const chip of await chips.all()) {
              if (!await chip.isVisible()) continue
              const { label, runs } = await chip.evaluate(measureChip)
              if (!runs.length) {
                failures.push(`${where} 「${group.name}」 选中项「${label}」: 没有取到可见文字元素`)
                continue
              }
              if (want.label && !label.startsWith(want.label)) failures.push(`${where} 「${group.name}」: 选中项是「${label}」，应为「${want.label}」`)
              if (want.note && !runs.some(run => want.note.test(run.text))) {
                failures.push(`${where} 「${group.name}」 选中项「${label}」: 没命中次要说明文字「${want.note}」`)
              }
              for (const run of runs) {
                const line = `${where} 「${group.name}」 选中项「${label}」 文字「${run.text}」 ${run.color} on ${run.background} = ${run.ratio}:1`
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
  console.error(`\n${failures.length} 处选中项文字对比度不达标或没命中：`)
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('\n所有选中项文字对比度 ≥ 4.5:1')
