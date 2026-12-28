// T-14 browser self-check: paste a screenshot (real Ctrl/Cmd+V from the system clipboard), drop images, paste an
// over-size image, paste plain text, view the original, and the "model cannot read images" failure.
// Usage: node e2e/t14-images-browser.mjs <baseURL> <outDir> <user> <password>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, user, password] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const problems = []
const fail = (m) => {
  problems.push(m)
  console.log('  ✖ ' + m)
}
const ok = (m) => console.log('  ✔ ' + m)
const check = (cond, m) => (cond ? ok(m) : fail(m))

const browser = await chromium.launch()

/** Draws a phone-screenshot-like PNG in the page and returns it as a File (w×h, optional noise to make it big). */
const makeImage = (page, name, w, h, noise = false) =>
  page.evaluateHandle(
    async ({ name, w, h, noise }) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d')
      g.fillStyle = '#eef0ff'
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#5b5bd6'
      g.fillRect(0, 0, w, h * 0.08)
      g.fillStyle = '#fff'
      g.font = `${Math.round(h * 0.03)}px sans-serif`
      g.fillText('每日签到', w * 0.05, h * 0.055)
      g.fillStyle = '#d0d4ff'
      for (let i = 0; i < 6; i++) g.fillRect(w * 0.05, h * (0.12 + i * 0.12), w * 0.9, h * 0.09)
      g.strokeStyle = '#e5484d'
      g.lineWidth = Math.max(3, w / 150)
      g.strokeRect(w * 0.04, h * 0.23, w * 0.5, h * 0.12)
      if (noise) {
        const d = g.getImageData(0, 0, w, h)
        for (let i = 0; i < d.data.length; i++) if (i % 4 !== 3) d.data[i] = (Math.random() * 256) | 0
        g.putImageData(d, 0, 0)
      }
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      return new File([blob], name, { type: 'image/png' })
    },
    { name, w, h, noise },
  )

/** Real paste: put the image on the system clipboard, focus the textarea, press Ctrl/Cmd+V. */
async function realPaste(page, fileHandle) {
  const wrote = await page.evaluate(async (file) => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })])
      return true
    } catch (e) {
      return String(e)
    }
  }, fileHandle)
  await page.getByRole('textbox').focus()
  await page.keyboard.press('ControlOrMeta+V')
  return wrote
}

/** Fallback for files the system clipboard refuses (e.g. very large): a paste event carrying the file. */
const syntheticPaste = (page, fileHandle) =>
  page.evaluate((file) => {
    const dt = new DataTransfer()
    dt.items.add(file)
    document.querySelector('[data-testid=composer-frame] textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, fileHandle)

async function login(page) {
  await page.goto(`${base}/`)
  await page.getByLabel('用户名').fill(user)
  await page.getByLabel('密码').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await page.getByText('companion-chat · 项目组').first().waitFor({ timeout: 8000 })
}

for (const [w, h, scheme] of [[1280, 860, 'light'], [375, 812, 'dark']]) {
  console.log(`\n== ${w}px ${scheme}`)
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail(`${w}: pageerror ${e.message}`))
  const uploads = []
  page.on('request', (r) => r.method() === 'POST' && r.url().includes('/images') && uploads.push(r.url()))
  await login(page)
  await page.goto(`${base}/#/p/cc/pm`)
  await page.getByRole('textbox').waitFor()
  const box = page.getByRole('textbox')
  const tray = page.getByTestId('attach-tray')
  const notice = page.getByTestId('attach-notice')
  const shot = (n) => page.screenshot({ path: `${out}/${w}-${n}.png` })

  // 1) Paste a screenshot with the real keyboard shortcut (C1).
  const s1 = await makeImage(page, 'image.png', 1170, 2532)
  const wrote = await realPaste(page, s1)
  console.log(`  clipboard.write: ${wrote}`)
  await tray.locator('li').first().waitFor({ timeout: 5000 }).catch(() => {})
  check((await tray.locator('li').count()) === 1, `${w}: pasted screenshot shows one 64px thumbnail`)
  const thumbBox = await tray.locator('li').first().boundingBox()
  check(thumbBox && Math.round(thumbBox.width) === 64 && Math.round(thumbBox.height) === 64, `${w}: thumbnail is 64×64 (${thumbBox?.width}×${thumbBox?.height})`)
  check((await box.inputValue()) === '', `${w}: no file name or image data went into the text`)
  await page.locator('[data-state=done]').first().waitFor({ timeout: 8000 })
  await page.waitForTimeout(200)
  check(await tray.locator('img').first().evaluate((i) => i.complete && i.naturalWidth > 0), `${w}: tray thumbnail image actually renders`)
  await shot('1-pasted')

  // Paste a second one, then remove it with its always-visible button: focus moves to the neighbour (U-73).
  await realPaste(page, await makeImage(page, '首页-改版后.png', 1280, 800))
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=attach-tray] li').length === 2)
  // The system clipboard drops file names: pasted images are named "截图 <time>.png".
  const names = await tray.getByRole('button', { name: /^移除 / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  console.log(`  tray: ${names.join(' | ')}`)
  await tray.getByRole('button', { name: /^移除 / }).last().focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=attach-tray] li').length === 1)
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  check(focused?.startsWith('移除 '), `${w}: after removing, focus is on the neighbouring remove button (${focused})`)
  ok(`${w}: removed one image before sending (C1)`)

  // 4) Plain text paste keeps the browser's own behaviour (no attachment, no notice).
  await page.evaluate(() => navigator.clipboard.writeText('签到页在 iPhone 15 上头像往左偏'))
  await box.focus()
  await page.keyboard.press('ControlOrMeta+V')
  await page.waitForTimeout(200)
  check((await box.inputValue()) === '签到页在 iPhone 15 上头像往左偏', `${w}: plain text paste went into the textarea as text`)
  check((await tray.locator('li').count()) === 1 && (await notice.count()) === 0, `${w}: plain text paste added no attachment and no notice`)

  // 3) Paste an over-size image: readable inline notice, not added, nothing uploaded (C3).
  const before = uploads.length
  const big = await makeImage(page, '屏幕截图 2026-12-11 全屏 5K.png', 2600, 2600, true)
  const bigSize = await page.evaluate((f) => f.size, big)
  const bigWrote = await realPaste(page, big)
  await page.waitForTimeout(500)
  if ((await notice.count()) === 0) {
    console.log(`  system clipboard did not deliver the ${(bigSize / 1048576).toFixed(1)} MB image (${bigWrote}); sending it as a paste event`)
    await syntheticPaste(page, big)
  }
  await notice.waitFor({ timeout: 3000 }).catch(() => {})
  const noticeText = (await notice.textContent()) ?? ''
  console.log(`  notice: ${noticeText}`)
  check(bigSize > 10 * 1048576, `${w}: test image is over 10 MB (${(bigSize / 1048576).toFixed(1)} MB)`)
  check(noticeText.includes('超过单张 10 MB 上限') && (await notice.getAttribute('role')) === 'alert', `${w}: over-size paste shows a role=alert notice with the reason`)
  check((await tray.locator('li').count()) === 1 && uploads.length === before, `${w}: over-size image was not added or uploaded`)
  await shot('3-oversize')

  // A non-image file (PDF) pasted or picked is refused the same way.
  const pdf = await page.evaluateHandle(() => new File(['%PDF-1.4'], '签到页需求说明-v3-最终版.pdf', { type: 'application/pdf' }))
  await syntheticPaste(page, pdf)
  await page.waitForFunction(() => document.querySelector('[data-testid=attach-notice]')?.textContent?.includes('不是图片'))
  ok(`${w}: non-image file refused with "不是图片…" notice`)
  await page.getByRole('button', { name: '关闭提示' }).click()

  // 2) Drag images onto the chat area: overlay, then the same tray (C6).
  const dropFiles = await page.evaluateHandle(async () => {
    const mk = async (name, hue) => {
      const c = document.createElement('canvas')
      c.width = 800
      c.height = 600
      const g = c.getContext('2d')
      g.fillStyle = `hsl(${hue} 70% 80%)`
      g.fillRect(0, 0, 800, 600)
      return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], name, { type: 'image/png' })
    }
    const dt = new DataTransfer()
    dt.items.add(await mk('首页-改版前.png', 200))
    dt.items.add(await mk('设置页.png', 30))
    return dt
  })
  const zone = page.getByTestId('chat-drop-zone')
  await zone.dispatchEvent('dragenter', { dataTransfer: dropFiles })
  await page.getByTestId('drop-overlay').waitFor({ timeout: 2000 }).catch(() => {})
  check((await page.getByTestId('drop-overlay').count()) === 1, `${w}: dragging files over the chat shows the dashed drop overlay`)
  await shot('2-drag-over')
  await zone.dispatchEvent('drop', { dataTransfer: dropFiles })
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=attach-tray] li').length === 3, null, { timeout: 5000 }).catch(() => {})
  check((await tray.locator('li').count()) === 3 && (await page.getByTestId('drop-overlay').count()) === 0, `${w}: dropped images joined the same tray (3 waiting)`)
  await page.waitForFunction(() => !document.querySelector('[data-testid=attach-tray] [data-state=uploading]'), null, { timeout: 8000 })
  await shot('2-dropped')

  // Send: bubble shows the thumbnails; clicking one opens the original (C2).
  await page.getByRole('button', { name: '发送' }).click()
  // PM's reply may quote the text, so pick the user's message by its image area.
  const bubble = page.locator('[role=log] li').filter({ hasText: '签到页在 iPhone 15 上头像往左偏' }).filter({ has: page.getByTestId('bubble-images') }).last()
  await bubble.getByTestId('bubble-images').waitFor({ timeout: 5000 })
  await page.waitForFunction(() => {
    const li = [...document.querySelectorAll('[role=log] li')].reverse().find((l) => l.textContent.includes('签到页在 iPhone 15'))
    return li && !li.getAttribute('data-message-id').startsWith('local-')
  }, null, { timeout: 8000 })
  const thumbs = bubble.getByRole('button', { name: /^查看大图：/ })
  check((await thumbs.count()) === 3, `${w}: sent bubble shows 3 thumbnails`)
  await page.waitForTimeout(300)
  check((await thumbs.locator('img').evaluateAll((els) => els.every((i) => i.complete && i.naturalWidth > 0))), `${w}: bubble thumbnails actually render`)
  check((await tray.count()) === 0 && (await box.inputValue()) === '', `${w}: composer cleared after sending`)
  await shot('5-sent')
  await thumbs.nth(1).click()
  const viewer = page.getByTestId('image-viewer')
  await viewer.waitFor({ timeout: 3000 })
  await viewer.locator('img').first().evaluate((img) => img.complete || new Promise((r) => (img.onload = r)))
  const natural = await viewer.locator('img').first().evaluate((img) => `${img.naturalWidth}×${img.naturalHeight}`)
  check(natural === '800×600', `${w}: viewer shows the original image (${natural})`)
  check((await viewer.textContent()).includes('2 / 3'), `${w}: viewer shows the index 2 / 3`)
  await page.keyboard.press('ArrowRight')
  const moved = await page.waitForFunction(() => document.querySelector('[data-testid=image-viewer]')?.textContent.includes('3 / 3'), null, { timeout: 2000 }).then(() => true, () => false)
  check(moved, `${w}: → moves to the next image (${(await viewer.textContent()).match(/\d \/ \d/)?.[0]})`)
  await shot('6-viewer')
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {})
  const back = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  check((await viewer.count()) === 0 && back?.startsWith('查看大图：'), `${w}: Esc closes the viewer and focus returns to the thumbnail (${back})`)

  // C4: a configured model that cannot read images. Text and images stay; "仅发文字" sends the text.
  if (w === 1280) {
    const csrf = await page.evaluate(async () => (await (await fetch('/api/v1/me')).json()).csrf)
    const call = (method, path, body) => page.evaluate(async ({ method, path, body, csrf }) => {
      const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: body && JSON.stringify(body) })
      return { status: res.status, body: await res.json().catch(() => null) }
    }, { method, path, body, csrf })
    // PM's model is an API engine instance on its bot card: point the PM at one that cannot read images.
    const pmBot = (await call('GET', '/api/v1/bots')).body.find((b) => b.projectId === 'cc' && b.role === 'pm' && !b.deleted)
    const inst = await call('POST', '/api/v1/api-engines', { name: 'e2e 无图模型', protocol: 'openai', baseUrl: 'http://127.0.0.1:9/v1', key: 'sk-test', model: 'text-only-model', vision: false })
    const setPM = async (engineKey, fallbackEngine) => (await call('PATCH', `/api/v1/bots/${pmBot.id}`, { engineKey, fallbackEngine })).status
    check(inst.status === 200 && (await setPM(inst.body.key, '')) === 200, 'switched PM to a model without image support')
    await realPaste(page, await makeImage(page, 'image.png', 900, 1600))
    await page.locator('[data-testid=attach-tray] [data-state=done]').waitFor({ timeout: 8000 })
    await box.fill('头像压到了连续签到那行字上')
    await page.getByRole('button', { name: '发送' }).click()
    const failedLi = page.locator('[role=log] li[data-send-status=failed]').last()
    await failedLi.waitFor({ timeout: 5000 })
    // Cadora Iris 发送失败 (B 22): the refusal asks first; closing it leaves the inline actions under the bubble.
    const asked = page.getByRole('alertdialog', { name: '发送失败' })
    await asked.waitFor({ timeout: 5000 })
    check(((await asked.textContent()) ?? '').includes('文字和 1 张附件已保留'), 'C4: the dialog says the text and attachment are kept')
    await page.keyboard.press('Escape')
    const alertText = await failedLi.getByRole('alert').textContent()
    console.log(`  alert: ${alertText}`)
    check(alertText.includes('不支持图片') && alertText.includes('文字已保留'), 'C4: readable error says the model cannot read images and the text is kept')
    check((await failedLi.textContent()).includes('头像压到了连续签到那行字上') && (await failedLi.getByTestId('bubble-images').count()) === 1, 'C4: failed bubble keeps the text and the thumbnail')
    const actions = await failedLi.getByRole('button').allTextContents()
    check(['返回编辑', '仅发文字', '重试发送'].every((a) => actions.some((x) => x.includes(a))), `C4: actions ${actions.filter((a) => a.trim()).join(' / ')}`)
    await shot('4-no-vision')
    await failedLi.getByRole('button', { name: '仅发文字' }).click()
    await page.waitForFunction(() => !document.querySelector('[role=log] li[data-send-status=failed]'), null, { timeout: 5000 })
    const sent = page.locator('[role=log] li').filter({ hasText: '头像压到了连续签到那行字上' }).last()
    check((await sent.getByTestId('bubble-images').count()) === 0, 'C4: "仅发文字" sent the text without the image')
    check((await tray.locator('li').count()) === 1 && ((await notice.textContent()) ?? '').includes('文字已发出，图片没有发'), 'C4: the image went back to the composer with a notice')
    await shot('4-text-only')
    // Back to edit: draft and image return to the composer.
    await box.fill('再试一次带图')
    await page.getByRole('button', { name: '发送' }).click()
    const failed2 = page.locator('[role=log] li[data-send-status=failed]').last()
    await failed2.waitFor({ timeout: 5000 })
    await page.getByRole('alertdialog', { name: '发送失败' }).getByRole('button', { name: '返回编辑' }).click()
    await page.waitForTimeout(200)
    check((await box.inputValue()) === '再试一次带图' && (await tray.locator('li').count()) === 1 && (await page.locator('[role=log] li[data-send-status=failed]').count()) === 0, 'C4: "返回编辑" put text and image back into the composer')
    if (pmBot.engineKey) check((await setPM(pmBot.engineKey, pmBot.fallbackEngine ?? '')) === 200, 'switched PM back to its own model')
    else await call('PATCH', `/api/v1/bots/${pmBot.id}`, { fallbackEngine: '' })
    check((await call('DELETE', `/api/v1/api-engines/${inst.body.id}`)).status < 300 || !pmBot.engineKey, 'removed the e2e instance')
  }

  // Phone: send one more pasted screenshot so the single-image bubble layout is captured too.
  if (w === 375) {
    await realPaste(page, await makeImage(page, 'image.png', 1170, 2532))
    await page.locator('[data-testid=attach-tray] [data-state=done]').waitFor({ timeout: 8000 })
    await shot('1-pasted-phone-tray')
    await page.getByRole('button', { name: '发送' }).click()
    await page.waitForTimeout(800)
    const single = page.locator('[role=log] [data-testid=bubble-images]').last().getByRole('button')
    const sb = await single.boundingBox()
    check(sb && sb.width <= 220.5 && sb.height <= 240.5, `${w}: single image in bubble is ${sb?.width}×${sb?.height} (≤220×240 on phones)`)
    await shot('5-sent-single')
  }
  await ctx.close()
}

await browser.close()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall checks passed')
process.exit(problems.length ? 1 : 0)
