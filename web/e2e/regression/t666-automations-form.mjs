// cadora: T-690 C1 C2 C3 C4
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { build } from 'vite'

const base = process.argv[2]
if (!base) throw new Error('用法：node web/e2e/regression/t666-automations-form.mjs "$BASE_URL"')

const path = '/#/p/cadora/automations'
const name = '每天 09:00 晨报'
const prompt = '汇总项目进展\n列出需要跟进的任务'
const artifacts = join(process.env.CADORA_EVIDENCE_DIR || tmpdir(), 'artifacts', 'T-666')
let browser

before(async () => {
  await mkdir(artifacts, { recursive: true })
  browser = await chromium.launch()
})
after(async () => { await browser?.close() })

const fieldControl = (dialog, label) => dialog.getByRole('combobox', { name: label, exact: true })
const selectedValue = control => control.locator('[data-slot="select-value"]')

async function selectField(dialog, label, option) {
  const control = fieldControl(dialog, label)
  await control.click()
  await dialog.page().getByRole('option', { name: option, exact: true }).click()
  await expect(selectedValue(control)).toHaveText(option)
}

async function checkDialog(page, dialog, filename) {
  const save = dialog.getByRole('button', { name: /^(创建自动化|保存修改)$/ })
  const cancel = dialog.getByRole('button', { name: '取消', exact: true })
  await expect(save).toBeInViewport({ ratio: 1 })
  await expect(cancel).toBeInViewport({ ratio: 1 })
  await save.click({ trial: true })
  await cancel.click({ trial: true })
  expect(await dialog.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const documentWidth = document.documentElement.clientWidth
    return document.documentElement.scrollWidth <= documentWidth && rect.left >= 0 &&
      rect.right <= documentWidth && element.scrollWidth <= element.clientWidth
  })).toBe(true)
  await page.screenshot({ path: join(artifacts, filename) })
}

for (const width of [390, 1280]) {
  test(`C1, C2, C4: create and edit at ${width}px`, async () => {
    const page = await browser.newPage({
      viewport: { width, height: 844 }, hasTouch: width === 390, reducedMotion: 'reduce', serviceWorkers: 'block',
    })
    try {
      await page.goto(new URL(path, base).href)
      const list = page.getByRole(width === 390 ? 'list' : 'table', { name: '项目自动化' })
      const rows = width === 390 ? list.getByRole('listitem') : list.locator('tbody tr')
      const rowFor = text => rows.filter({ has: page.getByText(text, { exact: true }) })
      await expect(list).toBeVisible()
      await expect(rowFor('每周复盘').getByRole('button')).toHaveCount(0)
      await expect(rowFor('系统巡检').getByRole('button')).toHaveCount(0)
      await expect(rowFor('每日进度汇报').getByRole('button', { name: '编辑' })).toBeVisible()
      await expect(rowFor('每日进度汇报').getByRole('button', { name: '删除', exact: true })).toHaveCount(0)

      const create = page.getByRole('button', { name: '新建自动化' })
      await expect(create).toHaveCount(1)
      await create.click()
      const creation = page.getByRole('dialog', { name: '新建自动化' })
      await creation.getByLabel('名称').fill(name)
      await selectField(creation, '周期', '每天')
      await creation.getByLabel('时间').fill('09:00')
      await creation.getByLabel('要做什么').fill(prompt)
      await checkDialog(page, creation, `new-${width}.png`)
      await creation.getByRole('button', { name: /^(创建自动化|保存修改)$/ }).click()
      await expect(creation).toBeHidden()
      const created = rowFor(name)
      await expect(created.getByText('每天 09:00', { exact: true })).toBeVisible()
      const nextRun = created.locator('time')
      await expect(nextRun).toHaveText(/^\d+\/\d+ 09:00$/)
      const nextAt = Date.parse(await nextRun.getAttribute('datetime'))
      expect(nextAt).toBeGreaterThan(Date.now())

      await created.getByRole('button', { name: '编辑' }).click()
      const editing = page.getByRole('dialog', { name: '编辑自动化' })
      await expect(editing.getByLabel('名称')).toHaveValue(name)
      await expect(editing.getByLabel('要做什么')).toHaveValue(prompt)
      await selectField(editing, '周期', '每周')
      await editing.getByRole('button', { name: '周一' }).click()
      await editing.getByRole('button', { name: '周三' }).click()
      await editing.getByRole('button', { name: '周三' }).click()
      await expect(editing.getByLabel('时间')).toHaveValue('09:00')
      await selectField(editing, '发送到', '项目群聊')
      await checkDialog(page, editing, `edit-${width}.png`)
      await editing.getByRole('button', { name: /^(创建自动化|保存修改)$/ }).click()
      await expect(editing).toBeHidden()
      await expect(created.getByText('每周一 09:00', { exact: true })).toBeVisible()
      await expect(nextRun).toHaveText(/^\d+\/\d+ 09:00$/)
      const monday = Date.parse(await nextRun.getAttribute('datetime')) + 8 * 60 * 60 * 1000
      expect(new Date(monday).getUTCDay()).toBe(1)

      await page.reload()
      await expect(created.getByText('每周一 09:00', { exact: true })).toBeVisible()
      await created.getByRole('button', { name: '编辑' }).click()
      await expect(selectedValue(fieldControl(editing, '发送到'))).toHaveText('项目群聊')
      await editing.getByRole('button', { name: '取消' }).click()
      await created.getByRole('button', { name: '删除', exact: true }).click()
      const confirmation = page.getByRole('alertdialog', { name: '删除自动化' })
      await confirmation.getByRole('button', { name: '取消' }).click()
      await expect(created).toBeVisible()
      await created.getByRole('button', { name: '删除', exact: true }).click()
      await confirmation.getByRole('button', { name: '删除自动化' }).click()
      await expect(created).toHaveCount(0)
      await page.reload()
      await expect(list).toBeVisible()
      await expect(created).toHaveCount(0)
    } finally {
      await page.close()
    }
  })
}

test('C3: blocks invalid inputs and shows the HTTP 400 message verbatim', async () => {
  // The preview uses mock data. Load the HTTP build at an intercepted origin for the error path.
  const dist = await mkdtemp(join(tmpdir(), 't666-automations-'))
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  const origin = 'http://t666.cadora.test'
  const projectPath = '/api/v1/projects/cadora'
  const collection = projectPath + '/automations'
  const project = { id: 'cadora', name: 'Cadora', settings: {} }
  const knowledge = { sha: '', at: 0, docs: [], issues: [], proposals: [] }
  const serverError = '这条自动化的名称已被占用，请换一个名称。'
  const writes = []
  try {
    process.env.VITE_DATA = 'http'
    await build({
      root: fileURLToPath(new URL('../../', import.meta.url)),
      build: { outDir: dist, emptyOutDir: true },
      logLevel: 'error',
    })
    await page.route(`${origin}/**`, async route => {
      const request = route.request()
      const { pathname } = new URL(request.url())
      if (pathname === '/api/v1/me') return route.fulfill({ json: { user: 't690', csrf: 't690-session' } })
      if (pathname === '/api/v1/projects') return route.fulfill({ json: [project] })
      if (pathname === projectPath) return route.fulfill({ json: project })
      if (pathname === projectPath + '/knowledge') return route.fulfill({ json: knowledge })
      if (pathname === collection) {
        if (request.method() === 'GET') return route.fulfill({ json: { items: [] } })
        writes.push({ method: request.method(), body: request.postDataJSON() })
        return route.fulfill({ status: 400, json: { error: { code: 'INVALID', message: serverError } } })
      }
      if (pathname === '/api/v1/events') return route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' })
      if (pathname.startsWith('/api/v1/')) return route.fulfill({ json: [] })
      return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
    })
    await page.goto(origin + path)
    await expect(page.getByText('项目还没有登记自动化')).toBeVisible()
    await page.getByRole('button', { name: '新建自动化' }).click()
    const dialog = page.getByRole('dialog', { name: '新建自动化' })
    const save = dialog.getByRole('button', { name: /^(创建自动化|保存修改)$/ })
    await selectField(dialog, '周期', '每隔')
    await dialog.getByLabel('间隔分钟数').fill('29')
    await save.click()
    await expect(dialog.getByRole('alert').filter({ hasText: '30–10080 分钟之间的整数' })).toBeVisible()
    await expect(dialog.getByLabel('间隔分钟数')).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.getByText('请填写名称')).toBeVisible()
    await expect(dialog.getByText('请填写要做什么')).toBeVisible()
    expect(writes).toEqual([])

    await dialog.getByLabel('间隔分钟数').fill('30')
    await dialog.getByLabel('名称').fill(name)
    await dialog.getByLabel('要做什么').fill(prompt)
    await save.click()
    await expect(dialog.getByRole('alert')).toHaveText(serverError)
    await expect(dialog.getByLabel('名称')).toHaveValue(name)
    expect(writes).toEqual([{ method: 'POST', body: { name, schedule: { kind: 'interval', minutes: 30 }, prompt, target: 'pm', enabled: true } }])
  } finally {
    await page.close()
    await rm(dist, { recursive: true, force: true })
  }
})
