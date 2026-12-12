import { createServer, type Plugin } from 'vite'
import type { Task } from './src/lib/types.ts'
import { tasks } from './src/mock/data.ts'
import { detailTasks } from './src/mock/task-detail.ts'

export function taskDetails(): Plugin {
  return {
    name: 'task-detail-preview',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      const index = bundle['index.html']
      if (index?.type !== 'asset') this.error('找不到预览入口 index.html')
      const renderer = await createServer({
        configFile: false,
        resolve: { alias: this.environment.config.resolve.alias },
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        optimizeDeps: { noDiscovery: true },
      })
      try {
        const { renderTask } = await renderer.ssrLoadModule('/src/pages/task-preview.tsx') as {
          renderTask: (task: Task) => Promise<string>
        }
        const previews = [...tasks, ...detailTasks]
        const pages = await Promise.all(previews.map(renderTask))
        for (const [i, task] of previews.entries()) {
          const project = encodeURIComponent(task.projectId)
          const id = encodeURIComponent(task.id)
          // Restore the canonical hash URL before loading relative assets, including on mounted sites.
          const entry = `<base href="../"><script>history.replaceState(null, '', new URL("#/p/${project}/task/${id}", document.baseURI));document.querySelector('base').remove()</script>`
          const html = String(index.source)
            .replace('<head>', `<head>${entry}`)
            .replace('<div id="root"></div>', () => `<div id="root">${pages[i]}</div>`)
          this.emitFile({ type: 'asset', fileName: `tasks/${id}.html`, source: html })
        }
      } finally {
        await renderer.close()
      }
    },
  }
}
