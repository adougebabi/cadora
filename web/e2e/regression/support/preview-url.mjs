// What every browser regression script needs from its environment: the preview address, a time limit and a browser.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = basename(process.argv[1] ?? '回归脚本')

// The preview address without a trailing slash: argv[2], else BASE_URL, else BASE_URL_PREVIEW. With none it prints
// what is missing and exits 1. Also starts the script's time limit: E2E_TEST_TIMEOUT seconds (180, as in
// run-regression.mjs) less 5, so the script names itself before the runner kills it.
export function previewUrl() {
  const url = [process.argv[2], process.env.BASE_URL, process.env.BASE_URL_PREVIEW].map(value => value?.trim()).find(Boolean)
  if (!url) {
    console.error(`${script}：缺少预览地址。用法：node web/e2e/regression/${script} <预览地址>，或设置环境变量 BASE_URL / BASE_URL_PREVIEW`)
    process.exit(1)
  }
  if (!/^https?:\/\//.test(url) || !URL.canParse(url)) {
    console.error(`${script}：预览地址无效「${url}」，要写完整的 http(s) 地址`)
    process.exit(1)
  }
  const seconds = (Number(process.env.E2E_TEST_TIMEOUT) || 180) - 5
  setTimeout(() => {
    console.error(`${script}：超时，${seconds} 秒内没有跑完`)
    process.exit(1)
  }, seconds * 1000).unref()
  return url.replace(/\/$/, '')
}

// The space's own Chromium. Dev runs get browser.cjs in CADORA_EVIDENCE_DIR; recipe checks (e2e-regression) do not
// have that variable, so they use the same launcher from the repository, which finds web's Playwright.
export function launchBrowser(options) {
  const provided = process.env.CADORA_EVIDENCE_DIR && join(process.env.CADORA_EVIDENCE_DIR, 'browser.cjs')
  const launcher = provided && existsSync(provided) ? provided
    : fileURLToPath(new URL('../../../../internal/space/browser.cjs', import.meta.url))
  return createRequire(import.meta.url)(launcher)(options)
}
