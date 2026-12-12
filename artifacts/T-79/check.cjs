// cd web && VITE_DATA=mock pnpm build && node ../artifacts/T-79/check.cjs
const assert = require('node:assert/strict')
const { chromium } = require('../../web/node_modules/@playwright/test')

async function check(width) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width, height: 812 } })
    await page.route('http://mock/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: 'dist' + (path === '/' ? '/index.html' : path) })
    })
    await page.goto('http://mock/#/p/cc/task/T-21')
    const more = page.getByRole('button', { name: '更多操作', exact: true })
    await more.waitFor()
    const tip = page.getByRole('tooltip')
    const over = el => el.evaluate(node => node.dispatchEvent(
      new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })
    ))
    const escape = async () => {
      await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
      await tip.waitFor({ state: 'hidden' })
    }

    // C1 / C5 · C-09, P-08, U-38
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const { root } = await cdp.send('DOM.getDocument')
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId, selector: 'button[aria-label="更多操作"]',
    })
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
    await over(more)
    await page.waitForTimeout(200)
    assert.equal(await tip.count(), 0)
    await tip.waitFor({ timeout: 300 })
    assert.equal(await tip.textContent(), '更多操作')
    await more.evaluate(el => el.getAnimations().forEach(animation => animation.finish()))
    const box = await more.boundingBox()
    assert.equal(box.width, box.height)
    assert.deepEqual(await more.evaluate(el => {
      const s = getComputedStyle(el)
      return [s.borderRadius, s.cursor, s.transitionDuration, document.documentElement.scrollWidth <= innerWidth]
    }), ['50%', 'pointer', '0.15s', true])
    await escape()

    // C2 / C3 / C4 · U-25, U-38, U-16, C-09
    await page.evaluate(() => {
      const host = document.createElement('div')
      host.style.cssText = 'position:fixed;top:120px;width:90px'
      host.innerHTML = `
        <button disabled data-disabled-reason="先输入内容">发送</button>
        <div role="tab">进度</div><a href="#/">全部任务</a><p>说明</p>
        <p class="truncate"></p><p class="line-clamp-2"></p>`
      host.id = 'sample'
      document.body.append(host)
    })
    const sample = page.locator('#sample')
    const disabled = sample.locator('button')
    assert(await disabled.isDisabled())
    assert.equal(await disabled.evaluate(el => getComputedStyle(el).pointerEvents), 'auto')
    assert.deepEqual(await sample.locator('[role=tab], a, p:first-of-type').evaluateAll(
      nodes => nodes.map(el => getComputedStyle(el).cursor === 'pointer')
    ), [true, true, false])
    await over(disabled)
    await tip.waitFor()
    assert.equal(await tip.textContent(), '先输入内容')
    await escape()
    for (const cls of ['truncate', 'line-clamp-2']) {
      const full = '这是一段需要显示完整内容的文字'.repeat(6)
      const line = sample.locator('.' + cls)
      await line.evaluate((el, text) => { el.textContent = text }, full)
      await over(line)
      await tip.waitFor()
      assert.equal(await tip.textContent(), full)
      await escape()
    }
    console.log(width, 'OK')
  } finally {
    await browser.close()
  }
}
check(375).then(() => check(768))
