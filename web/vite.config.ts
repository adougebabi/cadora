import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { spaces } from './src/mock/data.ts'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { taskDetails } from './vite.task-details.ts'

// Preview runs in a separate process, so only serve data emitted by a mock build.
function spaceUsagePreview(): Plugin {
  const fileName = 'api/space/usage.json'
  return {
    name: 'space-usage-preview',
    generateBundle() {
      if (process.env.VITE_DATA !== 'mock') return
      const usage = Object.fromEntries(spaces.map(s => [s.id, s.state === 'online' ? s.resources ?? null : null]))
      this.emitFile({ type: 'asset', fileName, source: JSON.stringify(usage) })
    },
    configurePreviewServer({ config, middlewares }) {
      const file = path.resolve(config.root, config.build.outDir, fileName)
      if (!existsSync(file)) return
      const usage = readFileSync(file)
      middlewares.use((req, res, next) => {
        if (req.method !== 'GET' || req.url?.split('?')[0] !== '/api/space/usage') return next()
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(usage)
      })
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), spaceUsagePreview(), process.env.VITE_DATA === 'mock' && taskDetails()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: {
    rolldownOptions: {
      input: {
        index: path.resolve(import.meta.dirname, 'index.html'),
        demo: path.resolve(import.meta.dirname, 'demo.html'),
      },
    },
  },
  // `pnpm dev` talks to a local control plane (cadora server) for /api.
  server: { proxy: { '/api': { target: process.env.CADORA_API ?? 'http://127.0.0.1:8740', changeOrigin: false } } },
})
