// Shared server for the motion regression scripts so each one runs on its own:
// with a base URL argument it uses that server; without one it builds web with VITE_DATA=mock into a
// temp directory and serves it with vite preview on a free port, then closes it when the script ends.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = new URL('../../', import.meta.url).pathname

export async function motionServer(arg = process.argv[2]) {
  if (arg) return { base: arg.replace(/\/$/, ''), close: async () => {} }
  process.env.VITE_DATA = 'mock'
  // The mock build's task-detail plugin resolves its pages from the working directory.
  process.chdir(root)
  const { build, preview } = await import('vite')
  const outDir = mkdtempSync(join(tmpdir(), 'motion-preview-'))
  await build({ root, logLevel: 'warn', build: { outDir, emptyOutDir: true } })
  const server = await preview({ root, logLevel: 'warn', build: { outDir }, preview: { host: '127.0.0.1', port: 0, strictPort: false, open: false } })
  const { port } = server.httpServer.address()
  return {
    base: `http://127.0.0.1:${port}`,
    close: async () => {
      await server.close()
      rmSync(outDir, { recursive: true, force: true })
    },
  }
}
