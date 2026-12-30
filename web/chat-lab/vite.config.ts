import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

// Only this separate Vite instance wires the experimental seams. Fail on drift.
function lab(): Plugin {
  return {
    name: 'cadora-chat-lab',
    enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/') {
          res.writeHead(302, { Location: '/chat-lab/' })
          res.end()
          return
        }
        if (req.url?.startsWith('/api/')) {
          res.writeHead(403)
          res.end()
          return
        }
        next()
      })
    },
    transform(source, id) {
      const file = id.split('?')[0]
      let code = source
      function patch(before: string, after: string) {
        if (code.split(before).length !== 2) throw Error('消息实验室接入点发生变化 ' + file + ' ' + before)
        code = code.replace(before, () => after)
      }
      if (file.endsWith('/src/mock/data.ts')) {
        code = "import { opts } from '/chat-lab/options.ts'\n" + code
        patch(
          'export const demoNow = Date.now()',
          "export const demoNow = Number(opts.get('at')) || Date.now()",
        )
      } else if (file.endsWith('/src/mock/coverage-chat.ts')) {
        code = code.replaceAll('Date.now()', 'now')
      } else if (file.endsWith('/src/mock/api.ts')) {
        code = "import { install as installLab } from '/chat-lab/install.ts'\n" + code
        patch('const scenario = isDemoEntry', 'installLab(db, seed.demoNow)\nconst scenario = isDemoEntry')
        patch('    startVerification(conversationId)', '')
        patch('    startPreviewInvestigation(conversationId)', '')
        patch(
          'return respond(withPmStreamFixture(conversationId, fixtures), [])',
          'return respond(fixtures, [])',
        )
      } else return null
      return { code, map: null }
    },
  }
}
const root = path.resolve(import.meta.dirname, '..')
const headers = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob:; object-src 'none'; form-action 'none'",
}
export default defineConfig({
  root,
  base: '/',
  plugins: [lab(), react(), tailwindcss()],
  cacheDir: 'node_modules/.vite-chat-lab',
  resolve: {
    alias: {
      '@/components/chat/presentation': path.join(root, 'chat-lab/options.ts'),
      '@': path.join(root, 'src'),
    },
  },
  define: { 'import.meta.env.VITE_DATA': JSON.stringify('mock') },
  server: { host: '127.0.0.1', port: 5186, strictPort: true, headers, open: false },
  preview: { host: '127.0.0.1', port: 5186, strictPort: true, headers },
  build: {
    outDir: '../artifacts/chat-lab',
    emptyOutDir: true,
    rolldownOptions: {
      input: { lab: path.join(root, 'chat-lab/index.html'), frame: path.join(root, 'chat-lab/frame.html') },
    },
  },
})
