// Loaded by the verifier's Playwright script, alongside its run-local evidence directory.
const fs = require('node:fs')
const path = require('node:path')
const targets = []
const save = () => fs.writeFileSync(path.join(__dirname, 'screenshots.json'), JSON.stringify(targets))

// A DOM check of the page as shot (no model): nested scroll areas that both overflow (the double-scrollbar
// symptom: a region taking at least half of a scrolling ancestor scrolls inside it), and the page wider
// than the viewport. The control plane compares it with the same place before the change.
const audit = (view) => view.evaluate(() => {
  const describe = (el) => {
    if (el === document.scrollingElement) return '页面'
    let s = el.tagName.toLowerCase()
    if (el.id) s += '#' + el.id
    const c = [...el.classList].slice(0, 3).join('.')
    return c ? s + '.' + c : s
  }
  const exempt = '[role=dialog],[role=alertdialog],[role=listbox],[role=menu],[data-scroll-ok]'
  const scrollers = []
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el)
    if (!/(auto|scroll)/.test(cs.overflowY) || el.scrollHeight <= el.clientHeight + 1 || el.clientHeight < 80) continue
    if (!el.checkVisibility() || el.closest(exempt)) continue
    scrollers.push(el)
  }
  const page = document.scrollingElement
  if (page && page.scrollHeight > innerHeight + 1 && getComputedStyle(document.body).overflowY !== 'hidden') scrollers.push(page)
  const nested = []
  for (const inner of scrollers) {
    for (const outer of scrollers) {
      if (outer === inner || !(outer === page || outer.contains(inner))) continue
      if (inner.clientHeight * 2 >= outer.clientHeight) nested.push(describe(inner) + ' 在 ' + describe(outer) + ' 里也能滚')
      break
    }
  }
  return { overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), nested: [...new Set(nested)].slice(0, 6) }
}).catch(() => null)

module.exports = async function capture({ page, component, state, fix, compare }, locate) {
  const target = { page, component, state, fix, compare, images: [] }
  const id = targets.push(target)
  save()
  for (const width of fix ? [390, 500, 768, 1280, 1440] : [375, 768, 1280]) {
    for (const before of fix || compare ? [true, false] : [false]) {
      let view
      try {
        const locator = await locate({ width, before })
        view = locator.page()
        await locator.waitFor({ state: 'visible', timeout: 5000 })
        await locator.scrollIntoViewIfNeeded({ timeout: 5000 })
        await view.evaluate(() => document.fonts.ready)
        const visible = await locator.evaluate(el => {
          const rect = el.getBoundingClientRect()
          const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2
          const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2
          return el.checkVisibility({ opacityProperty: true }) && el.contains(document.elementFromPoint(x, y))
        })
        if (!visible) throw Error('组件被遮挡或不在视口内')
        const url = view.url()
        const file = 'evidence/' + [id, width, before ? 'before' : 'after'].join('-') + '.png'
        await view.screenshot({ path: path.join(__dirname, file), animations: 'disabled', scale: 'css' })
        if (url !== view.url()) throw Error('截图期间页面发生跳转')
        const dom = await audit(view)
        target.images.push({ width, before, url, file, revision: before ? process.env.VISUAL_BASE : process.env.VISUAL_HEAD, audit: dom })
      } catch (err) {
        target.error ||= String(err.message || err).split('\n')[0]
      } finally {
        save()
        await view?.close().catch(() => {})
      }
    }
  }
}
