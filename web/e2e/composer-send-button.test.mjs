// cadora: T-615 C1
// cadora: T-615 C2
// cadora: T-615 C3
// cadora: T-615 C4
// cadora: T-615 C5
import test from 'node:test'
import { createServer } from 'node:http'
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runComposerSendButtonTest } from './regression/t615-composer-send-button.mjs'

const webDir = fileURLToPath(new URL('..', import.meta.url))
const distDir = join(webDir, 'dist')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
}

async function withPreviewServer(fn) {
  if (process.env.BASE_URL_PREVIEW) {
    return fn(process.env.BASE_URL_PREVIEW)
  }
  if (!existsSync(join(distDir, 'index.html'))) {
    execSync('pnpm build', { cwd: webDir, env: { ...process.env, VITE_DATA: 'mock' }, stdio: 'inherit' })
  }
  const server = createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
    const target = resolve(distDir, pathname === '/' ? 'index.html' : `.${pathname}`)
    if (!target.startsWith(distDir) || !existsSync(target) || statSync(target).isDirectory()) {
      res.writeHead(404)
      res.end('Not found')
      return
    }
    res.writeHead(200, { 'content-type': MIME[extname(target)] || 'application/octet-stream' })
    res.end(readFileSync(target))
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
  }
}

test('T-615: composer send button fits inside capsule across all widths on group and PM chat', async () => {
  await withPreviewServer((baseUrl) => runComposerSendButtonTest(baseUrl))
})
