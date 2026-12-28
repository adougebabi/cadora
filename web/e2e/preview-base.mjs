// Base URL for regression scripts. Uses the address passed on the command line; with none, uses
// http://127.0.0.1:4173 when something already answers there, otherwise builds the mock site into a
// temp directory and serves it with `vite preview` until close() is called.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const web = new URL('..', import.meta.url).pathname
const vite = join(web, 'node_modules', '.bin', 'vite')
const fallbackForPort = port => `http://127.0.0.1:${port}`

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok
  } catch {
    return false
  }
}

export async function previewBase(arg = process.argv[2], port = 4173) {
  if (arg) return { base: arg.replace(/\/$/, ''), close() {} }
  const fallback = fallbackForPort(port)
  if (await reachable(fallback)) return { base: fallback, close() {} }

  const outDir = mkdtempSync(join(tmpdir(), 'cadora-preview-'))
  const env = { ...process.env, VITE_DATA: 'mock' }
  const build = spawnSync(vite, ['build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error', '--bypass-lock'], { cwd: web, env, stdio: 'inherit' })
  if (build.status !== 0) throw new Error(`mock build failed (exit ${build.status})`)
  const server = spawn(vite, ['preview', '--outDir', outDir, '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'], { cwd: web, env, stdio: 'ignore' })
  const close = () => {
    server.kill()
    rmSync(outDir, { recursive: true, force: true })
  }
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    if (await reachable(fallback)) return { base: fallback, close }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  close()
  throw new Error(`vite preview did not start on ${fallback}`)
}
