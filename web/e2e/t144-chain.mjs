// vite build && node e2e/t144-chain.mjs ../artifacts/T-144
import { chromium, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const fixture = join(await mkdtemp(join(tmpdir(), 'T-144-')), 'chain.json')
execFileSync('go', ['test', '-count=1', '../internal/store', '-run', '^TestDependencyChainBranches$'], {
  env: { ...process.env, T144_CHAIN_FIXTURE: fixture }, stdio: 'inherit',
})
const { task, tasks } = JSON.parse(await readFile(fixture, 'utf8'))
const origin = 'http://cadora.test'
const project = { id: 'demo', name: 'Cadora', settings: {} }
for (const width of [375, 768]) {
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [] })
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const api = {
      '/me': { user: 'demo', csrf: '' },
      '/projects': [project], '/projects/demo': project,
      [`/tasks/${task.id}`]: task, [`/tasks/${task.id}/verification`]: { checks: [], screenshots: [] },
      '/projects/demo/tasks': tasks,
      '/projects/demo/overview': { segments: {
        tasks: { data: tasks }, spaces: { data: [] }, inbox: { data: [] }, spend: { data: {} },
      } },
    }
    await page.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url())
      if (!pathname.startsWith('/api/v1/')) return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname) })
      return route.fulfill({ json: api[pathname.slice('/api/v1'.length)] ?? [] })
    })
    // C1, U-71. The existing waiting links stay accessible at both widths.
    await page.goto(origin + '/#/p/demo/task/' + task.id)
    const detail = page.getByRole('status').filter({ hasText: '排队原因' })
    await expect(detail).toContainText(task.waiting)
    for (const id of new Set(task.waiting.match(/T-\d+/g))) {
      const link = detail.getByRole('link', { name: id, exact: true }).first()
      await expect(link).toBeVisible()
      expect(await link.getAttribute('href')).toContain('/p/demo/task/' + id)
    }
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (out) await page.screenshot({ animations: 'disabled', path: join(out, 'chain-' + width + '.png') })
    expect(errors).toEqual([])
  } finally {
    await browser.close()
  }
}
