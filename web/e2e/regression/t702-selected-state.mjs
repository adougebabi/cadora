// cadora: T-703 C2
import assert from 'node:assert/strict'
import { access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const previewURL = process.argv[2] || process.env.BASE_URL_PREVIEW || process.env.BASE_URL
const baseURL = previewURL || 'http://cadora.test'
const dist = new URL('../../dist/', import.meta.url)
if (!previewURL) {
  await access(new URL('index.html', dist)).catch(() => {
    throw new Error('Build the mock preview with VITE_DATA=mock pnpm build or set BASE_URL_PREVIEW')
  })
}

async function checkSelection(button, surface) {
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await expect(button).not.toHaveAttribute('data-button-variant', 'primary')
  await expect(surface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(surface).toHaveCSS('text-decoration-line', 'underline')
  const outlined = await surface.evaluate(el => {
    const style = getComputedStyle(el)
    const probe = document.createElement('span')
    probe.style.color = 'var(--ui-border-primary)'
    el.append(probe)
    const expected = getComputedStyle(probe).color
    probe.remove()
    return style.borderTopColor === expected && style.borderTopStyle === 'solid'
  })
  assert.ok(outlined, 'The selected option should have a visible token-colored outline')
}

const browser = await chromium.launch()
try {
  for (const [width, colorScheme] of [[390, 'light'], [1280, 'dark']]) {
    const page = await browser.newPage({
      baseURL, viewport: { width, height: 900 }, hasTouch: width < 768, colorScheme, serviceWorkers: 'block',
    })
    try {
      if (!previewURL) {
        await page.route(`${baseURL}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(file, dist)) })
        })
      }
      await page.addInitScript(theme => localStorage.setItem('theme', theme), colorScheme)
      await page.goto('/#/projects/new')
      const spaces = page.getByRole('region', { name: '在哪些空间上干活' })
      const selectedSpace = spaces.locator('button[aria-pressed="true"]').first()
      await checkSelection(selectedSpace, selectedSpace)

      const merge = page.getByRole('group', { name: '合并方式' })
      const pr = merge.getByRole('button', { name: '开 PR', exact: true })
      const direct = merge.getByRole('button', { name: '直接推送', exact: true })
      await checkSelection(pr, pr.locator('[data-ui-chip-capsule]'))
      await direct.dispatchEvent('click')
      await expect(pr).toHaveAttribute('aria-pressed', 'false')
      await expect(pr.locator('[data-ui-chip-capsule]')).toHaveCSS('text-decoration-line', 'none')
      await checkSelection(direct, direct.locator('[data-ui-chip-capsule]'))

      await page.getByRole('textbox', { name: '仓库地址' }).evaluate(input => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setValue.call(input, 'https://github.com/example/new-project.git')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const submit = page.getByRole('button', { name: '建好，去检查' })
      await expect(submit).toBeEnabled()
      await expect(submit).toHaveAttribute('data-button-variant', 'primary')
      await expect(submit).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
