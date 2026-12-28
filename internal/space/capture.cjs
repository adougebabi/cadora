// Loaded by the verifier's Playwright script, alongside its run-local evidence directory.
const fs = require('node:fs')
const path = require('node:path')
const targets = []
const save = () => fs.writeFileSync(path.join(__dirname, 'screenshots.json'), JSON.stringify(targets))

const audit = require('./domaudit.cjs')

module.exports = async function capture({ page, component, state, fix, compare }, locate) {
  const target = { page, component, state, fix, compare, images: [] }
  const id = targets.push(target)
  save()
  for (const width of fix ? [390, 500, 768, 1024, 1280, 1440] : [375, 768, 1280]) {
    for (const before of fix || compare ? [true, false] : [false]) {
      if (before && process.env.VISUAL_BEFORE_UNAVAILABLE === '1') continue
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
