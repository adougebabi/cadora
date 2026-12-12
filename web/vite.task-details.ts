import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Plugin } from 'vite'
import type { Task } from './src/lib/types.ts'
import { tasks } from './src/mock/data.ts'
import { detailTasks } from './src/mock/task-detail.ts'

const status = { pass: '通过', fail: '失败', error: '出错', baseline_fail: '基线失败', skip: '跳过', suggested: '建议通过' }

// Give static preview links a readable task summary before the interactive app loads.
function summary(task: Task, project: string) {
  return renderToStaticMarkup(h('main', { className: 'mx-auto max-w-3xl space-y-4 p-4' },
    h('nav', null, h('a', { href: `#/p/${project}/group?tab=board` }, '← 任务列表'), ' / ', task.id),
    h('h1', { className: 'text-xl font-semibold' }, task.title),
    h('h2', { className: 'font-semibold' }, '设计方案 & 判断依据'),
    h('p', null, task.designReason || task.summary || '—'),
    h('h2', { className: 'font-semibold' }, '验收标准'),
    task.criteria.length ? h('ol', { className: 'space-y-3' }, task.criteria.map(c =>
      h('li', { key: c.id }, h('strong', null, c.id), ' ', c.text, ' · ', c.status ? status[c.status] : '待验证'),
    )) : h('p', null, '还没有验收标准'),
  ))
}

export function taskDetails(): Plugin {
  return {
    name: 'task-detail-preview',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const index = bundle['index.html']
      if (index?.type !== 'asset') this.error('找不到预览入口 index.html')
      for (const task of [...tasks, ...detailTasks]) {
        const project = encodeURIComponent(task.projectId)
        const id = encodeURIComponent(task.id)
        // Restore the canonical hash URL before loading relative assets, including on mounted sites.
        const entry = `<base href="../"><script>history.replaceState(null, '', new URL("#/p/${project}/task/${id}", document.baseURI));document.querySelector('base').remove()</script>`
        const html = String(index.source)
          .replace('<head>', `<head>${entry}`)
          .replace('<div id="root"></div>', () => `<div id="root">${summary(task, project)}</div>`)
        this.emitFile({ type: 'asset', fileName: `tasks/${id}.html`, source: html })
      }
    },
  }
}
