import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { taskDetails } from './vite.task-details.ts'

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), process.env.VITE_DATA === 'mock' && taskDetails()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  // `pnpm dev` talks to a local control plane (cadora server) for /api.
  server: { proxy: { '/api': { target: process.env.CADORA_API ?? 'http://127.0.0.1:8740', changeOrigin: false } } },
})
