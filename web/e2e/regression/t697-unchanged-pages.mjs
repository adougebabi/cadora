// cadora: T-697 C4
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const base = process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173'
const guard = fileURLToPath(new URL('./t695-unchanged-layout.mjs', import.meta.url))
execFileSync(process.execPath, [guard, base], { stdio: 'inherit' })
