// T-818 C2: API engine settings explain that concurrency comes from space slots.
import assert from 'node:assert/strict'
import { previewBase } from '../preview-base.mjs'

const preview = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const evidence = process.env.CADORA_EVIDENCE_DIR
if (!evidence) throw new Error('需要 CADORA_EVIDENCE_DIR 中的 browser.cjs')
const launch = require(evidence + '/browser.cjs')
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
