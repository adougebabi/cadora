// cadora: T-728 C1
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { previewUrl } from './support/preview-url.mjs'

const target = fileURLToPath(new URL('./plan-card-questions.mjs', import.meta.url))
const base = previewUrl()

execFileSync(process.execPath, [target, base], { stdio: 'inherit' })
console.log('t728-plan-card-regression: ok')
