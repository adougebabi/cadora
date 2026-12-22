// cadora: T-702 C1
// cadora: T-702 C2
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
let browser
before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

async function withPage(run) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 800 }, reducedMotion: 'reduce' })
  try {
    await run(page)
  } finally {
    await page.close()
  }
}

async function openEngine(page) {
  await page.goto(base + '/#/settings?section=engines')
  await page.getByRole('button', { name: '添加 API 引擎', exact: true }).click()
  return page.getByRole('dialog', { name: '添加 API 引擎' })
}

async function expectFieldError(input, text) {
  const field = input.locator('..')
  const error = field.getByRole('alert')
  await expect(error).toBeVisible()
  await expect(error).toContainText(text)
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  const errorId = await error.getAttribute('id')
  assert.ok(errorId && (await input.getAttribute('aria-describedby')).split(/\s+/).includes(errorId))
  await expect(error.locator('svg[aria-hidden="true"]')).toBeVisible()
  const { border, danger } = await input.evaluate(element => {
    const style = getComputedStyle(element)
    const probe = document.createElement('span')
    probe.style.color = 'var(--ui-danger-ink)'
    element.parentElement.append(probe)
    const danger = getComputedStyle(probe).color
    probe.remove()
    return { border: style.borderTopColor, danger }
  })
  assert.equal(border, danger, '错误输入框使用危险色描边')
  const inputBox = await input.boundingBox()
  const errorBox = await error.boundingBox()
  assert.ok(errorBox.y >= inputBox.y + inputBox.height, '错误提示位于相应输入框下方')
}

test('C1 新建项目在仓库地址或项目 ID 失焦时显示错误，并拦截非法提交', () => withPage(async page => {
  await page.goto(base + '/#/projects/new')
  const repo = page.getByLabel('仓库地址')
  const id = page.getByLabel('项目 ID')
  const submit = page.getByRole('button', { name: '建好，去检查' })

  await repo.fill('abc')
  await expect(repo).not.toHaveAttribute('aria-invalid', 'true')
  await repo.press('Tab')
  await expectFieldError(repo, '请输入有效的 Git 仓库地址')
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect(page).toHaveURL(/\/projects\/new$/)
  await expectFieldError(repo, '请输入有效的 Git 仓库地址')
  await repo.fill('https:///team/repo')
  await repo.press('Tab')
  await expectFieldError(repo, '请输入有效的 Git 仓库地址')

  for (const valid of ['git@github.com:you/app.git', 'https://github.com/you/app.git', 'ssh://git@example.com:2222/team/app.git']) {
    await repo.fill(valid)
    await repo.press('Tab')
    await expect(repo).not.toHaveAttribute('aria-invalid', 'true')
  }
  await id.fill('invalid id')
  await id.press('Tab')
  await expectFieldError(id, '项目 ID 须以小写字母或数字开头')
  await id.fill('valid-id')
  await expect(id).not.toHaveAttribute('aria-invalid', 'true')
}))

test('C1 添加 API 引擎在接口地址失焦时显示错误，修正后可保存', () => withPage(async page => {
  const dialog = await openEngine(page)
  const address = dialog.getByLabel('接口地址')

  await address.fill('abc')
  await expect(address).not.toHaveAttribute('aria-invalid', 'true')
  await address.press('Tab')
  await expectFieldError(address, '请输入不含登录信息的 HTTP 或 HTTPS 接口地址')

  await dialog.getByLabel('名称', { exact: true }).fill('T-702 API')
  await dialog.getByLabel('密钥').fill('mock-secret')
  await dialog.getByLabel('模型', { exact: true }).fill('mock-model')
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await expect(dialog).toBeVisible()
  await expectFieldError(address, '请输入不含登录信息的 HTTP 或 HTTPS 接口地址')

  await address.fill('https://api.example.com/v1')
  await expect(address).not.toHaveAttribute('aria-invalid', 'true')
  await save.click()
  await expect(dialog).toBeHidden()
}))

async function expectDisabledHint(button, input, text) {
  await expect(button).toBeDisabled()
  await expect(button).toHaveAccessibleDescription(text)
  const hintId = await button.getAttribute('aria-describedby')
  assert.ok(hintId, '提交按钮关联禁用提示')
  const hint = button.page().locator(`[id=${JSON.stringify(hintId)}]`)
  await expect(hint).toHaveText(text)
  await expect(hint).toBeVisible()
  await expect(hint.locator('svg[aria-hidden="true"]')).toBeVisible()

  const hintStyle = await hint.evaluate(element => {
    const style = getComputedStyle(element)
    return { tag: element.tagName, color: style.color }
  })
  assert.equal(hintStyle.tag, 'P', '禁用原因在独立提示文字中')
  assert.notEqual(hintStyle.color, 'rgb(71, 85, 105)', '禁用提示与原来的灰色文字区分')
  assert.notEqual(hintStyle.color, await input.evaluate(element => getComputedStyle(element, '::placeholder').color))
  const contrasts = await hint.evaluate(element => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d')
    const luminance = () => {
      const pixel = ctx.getImageData(0, 0, 1, 1).data
      const [r, g, b] = Array.from(pixel.subarray(0, 3), channel => {
        const v = channel / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const root = document.documentElement
    const originalDark = root.classList.contains('dark')
    try {
      return [false, true].map(dark => {
        root.classList.toggle('dark', dark)
        const layers = []
        for (let layer = element; layer; layer = layer.parentElement) {
          layers.unshift(getComputedStyle(layer).backgroundColor)
        }
        ctx.clearRect(0, 0, 1, 1)
        for (const color of layers) {
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 1, 1)
        }
        const background = luminance()
        ctx.fillStyle = getComputedStyle(element).color
        ctx.fillRect(0, 0, 1, 1)
        const foreground = luminance()
        return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
      })
    } finally {
      root.classList.toggle('dark', originalDark)
    }
  })
  assert.ok(contrasts.every(ratio => ratio >= 4.5), '亮色和暗色的禁用提示对比度均需 ≥ 4.5:1，实测 ' + contrasts.join(' / '))
  const hintBox = await hint.boundingBox()
  const buttonBox = await button.boundingBox()
  assert.ok(hintBox.y + hintBox.height <= buttonBox.y && buttonBox.y - hintBox.y - hintBox.height <= 32,
    '禁用提示紧邻提交按钮')
}

test('C2 必填项为空时，项目和引擎的提交操作旁均有独立提示', () => withPage(async page => {
  await page.goto(base + '/#/projects/new')
  const repo = page.getByLabel('仓库地址')
  const submit = page.getByRole('button', { name: '建好，去检查' })
  // Wait for the mock online spaces so the only remaining prerequisite is the repository.
  await expect(page.locator('[aria-labelledby="np-spaces"] button[aria-pressed="true"]').first()).toBeVisible()
  await expectDisabledHint(submit, repo, '请填写仓库地址。')
  await repo.fill('https://github.com/you/app.git')
  await expect(submit).toBeEnabled()
  await expect(page.getByText('请填写仓库地址。', { exact: true })).toHaveCount(0)

  const dialog = await openEngine(page)
  const name = dialog.getByLabel('名称', { exact: true })
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await expectDisabledHint(save, name, '请填写名称、接口地址、密钥、模型后保存。')
  await name.fill('示例引擎')
  await expectDisabledHint(save, name, '请填写接口地址、密钥、模型后保存。')
}))
