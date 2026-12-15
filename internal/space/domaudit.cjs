// Shared by capture.cjs (verification) and auditpages.cjs (prototypes).
// A DOM check of the page as shot (no model): nested scroll areas that both overflow (the double-scrollbar
// symptom: a region taking at least half of a scrolling ancestor scrolls inside it), and the page wider
// than the viewport. The control plane compares it with the same place before the change.
module.exports = (view) => view.evaluate(() => {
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
