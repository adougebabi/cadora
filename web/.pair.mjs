// node .pair.mjs out.png refDir appDir name... -> sheet with ref|app pairs
import { execFileSync } from 'node:child_process'
const [,, out, refDir, appDir, ...names] = process.argv
const files = names.flatMap(n => [`${refDir}/浅色_${n}.png`, `${appDir}/${n}.png`])
execFileSync('node', ['.sheet.mjs', out, '6', '260', ...files], { stdio: 'inherit' })
