// cadora: T-728 C1
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const target = fileURLToPath(new URL('./plan-card-questions.mjs', import.meta.url))
const base = process.argv[2] || process.env.BASE_URL_PREVIEW

execFileSync(process.execPath, [target, ...(base ? [base] : [])], { stdio: 'inherit' })
console.log('t728-plan-card-regression: ok')
