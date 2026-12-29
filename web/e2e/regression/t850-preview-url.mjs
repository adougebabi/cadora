// cadora: T-850 C2
// Every browser regression script, started with neither an address argument nor BASE_URL / BASE_URL_PREVIEW, says
// the preview address is missing and exits 1 before it opens anything. Playwright and Vite are replaced by stubs:
// loading them 80 times takes over a minute, and a script that gets past the address must not start a browser.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const first = 't847-page-headers-and-scroll.mjs'
// Source checks that open no page, and modules other scripts import.
const withoutPreview = new Set([
  't520-color-scope.mjs', 't520-ui-tokens.mjs', 't669-header-constraints.mjs', 't788-reconnect-notice.mjs',
  'coverage-chat-cases.mjs', 'coverage-page-cases.mjs', 'mock-coverage-preview.mjs', 't850-preview-url.mjs',
])

const stub = 'data:text/javascript,' + encodeURIComponent(`
const reached = () => { throw new Error('没有预览地址却走到了启动浏览器或构建') }
export const chromium = { launch: reached }
export const expect = Object.assign(reached, { configure: () => expect })
export const build = reached
`)
const hooks = 'data:text/javascript,' + encodeURIComponent(`
import { registerHooks } from 'node:module'
registerHooks({ resolve: (name, context, next) => /(^|\\/)(playwright|@playwright\\/test|vite)$/.test(name)
  ? { url: ${JSON.stringify(stub)}, shortCircuit: true } : next(name, context) })
`)

function run(args, extra = {}) {
  const env = { ...process.env, ...extra }
  for (const name of ['BASE_URL', 'BASE_URL_PREVIEW', 'CADORA_EVIDENCE_DIR', 'NODE_TEST_CONTEXT']) {
    if (!(name in extra)) delete env[name]
  }
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { out += chunk })
    child.on('close', (code, signal) => resolve({ code, signal, out: out.trim() }))
  })
}

async function checkMissing(file) {
  const { code, signal, out } = await run(['--import', hooks, join(dir, file)])
  assert.ok(code === 1 && out.includes('缺少预览地址') && out.includes('BASE_URL'),
    `${file}：没有预览地址时应打印「缺少预览地址」并以 1 退出，实际退出码 ${code ?? signal}，输出：\n${out.slice(0, 800)}`)
}

// Alone and first: on code without this convention it fails here, before scripts that would start a browser or a build.
await checkMissing(first)

const rest = readdirSync(dir).filter(file => file.endsWith('.mjs') && file !== first && !withoutPreview.has(file)).sort()
let next = 0
await Promise.all(Array.from({ length: 3 }, async () => {
  while (next < rest.length) await checkMissing(rest[next++])
}))

// CADORA_EVIDENCE_DIR can be set without a browser.cjs in it (a verification run): launchBrowser() then uses the
// repository's launcher, and no script builds the path itself. t697 checks that the file exists on its own.
for (const file of [first, ...rest]) {
  if (file === 't697-merge-slot-count.mjs') continue
  assert.ok(!readFileSync(join(dir, file), 'utf8').includes('browser.cjs'), `${file}：浏览器要用 launchBrowser() 启动，不要自己拼 browser.cjs`)
}
const launchUrl = pathToFileURL(join(dir, 'support/preview-url.mjs')).href
const emptyDir = mkdtempSync(join(tmpdir(), 't850-'))
try {
  const launched = await run(['--import', hooks, '--input-type=module', '-e', `import { launchBrowser } from ${JSON.stringify(launchUrl)}; await launchBrowser()`], { CADORA_EVIDENCE_DIR: emptyDir })
  assert.ok(!launched.out.includes(emptyDir), `目录里没有 browser.cjs 时应改用仓库的启动器，实际输出：\n${launched.out.slice(0, 800)}`)
  assert.ok(launched.out.includes(join('internal', 'space', 'browser.cjs')), `应走到仓库的启动器（桩在那里报错），实际输出：\n${launched.out.slice(0, 800)}`)
} finally {
  rmSync(emptyDir, { recursive: true })
}

// The order of the sources: argument, BASE_URL, BASE_URL_PREVIEW; an empty value counts as not given.
const helper = pathToFileURL(join(dir, 'support/preview-url.mjs')).href
const print = `import { previewUrl } from ${JSON.stringify(helper)}; console.log(previewUrl())`
const read = async (arg, env) => (await run(['--input-type=module', '-e', print, 'script', ...arg], env)).out
const both = { BASE_URL: 'http://base.test/', BASE_URL_PREVIEW: 'http://preview.test/' }
assert.equal(await read(['http://arg.test/'], both), 'http://arg.test')
assert.equal(await read([''], both), 'http://base.test')
assert.equal(await read([], both), 'http://base.test')
assert.equal(await read([], { BASE_URL_PREVIEW: both.BASE_URL_PREVIEW }), 'http://preview.test')

console.log(`T-850 C2：${rest.length + 1} 个脚本缺预览地址时都明确报错并以 1 退出`)
