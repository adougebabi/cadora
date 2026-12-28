// T-818 C2: API engine settings explain that concurrency comes from space slots.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { previewBase } from '../preview-base.mjs'

const preview = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW, 4177)
const require = createRequire(import.meta.url)
const launcher = process.env.CADORA_EVIDENCE_DIR
  ? require(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs')
  : require('../../../internal/space/browser.cjs')
const launch = launcher.default ?? launcher
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
try {
  await page.goto(preview.base + '/#/settings?section=engines', { waitUntil: 'domcontentloaded' })
  const note = page.getByText('API 引擎的任务占用空间槽位，同时跑几个由空间槽位决定。', { exact: true })
  await note.waitFor()
  assert.ok(await note.isVisible(), 'API 引擎空间槽位说明应可见')
} finally {
  await page.close()
  await browser.close()
  preview.close()
}
