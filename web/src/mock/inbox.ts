import type { InboxItem, Task } from '../lib/types.ts'

export const emptyInbox: InboxItem[] = []

export function inboxMode(): string {
  const loc = (globalThis as { location?: { hash?: string; search?: string } }).location
  if (!loc) return ''
  const hashQuery = (loc.hash ?? '').split('?')[1] ?? ''
  return new URLSearchParams(hashQuery).get('inbox') ?? new URLSearchParams(loc.search ?? '').get('inbox') ?? ''
}

export function createInboxItems(tasks: Task[], now = Date.now()): InboxItem[] {
  const min = (n: number) => now - n * 60_000
  const hr = (n: number) => now - n * 3_600_000

  return [
    {
      id: 'failure:T-91049', kind: 'failure', projectId: 'cadora', taskId: 'T-91049', title: 'T-91049 给草稿增加直接送审选项',
      detail: '已达 11 次重试上限，送审路由检查仍未通过', at: hr(1),
      actions: [{ id: 'view', label: '查看任务' }, { id: 'retry', label: '再给 2 次机会', primary: true }],
    },
    {
      id: 'knowledge:KP-21', kind: 'knowledge', projectId: 'mist-tide', proposalId: 'KP-21', title: '标本草案应在同页确认',
      detail: '草案确认保留当前展区与滚动位置', at: min(40),
      actions: [{ id: 'reject', label: '不要' }, { id: 'view', label: '看内容' }, { id: 'approve', label: '写入', primary: true }],
    },
    {
      id: 'prototype:T-91022', kind: 'prototype', projectId: 'mist-tide', taskId: 'T-91022', prototypeId: 'P-9', title: 'T-91022 标本摘录原型（第 2 版）',
      detail: '第二版将摘录操作移入记录菜单', at: min(12),
      actions: [{ id: 'view', label: '查看原型' }, { id: 'approve', label: '通过', primary: true }],
    },
    {
      id: 'decision:T-91099', kind: 'decision', projectId: 'mist-tide', taskId: 'T-91022',
      title: 'T-91022 确认展签摘录在离线期间的保存方案：本地保留尚未提交的编辑，网络恢复后按修改时间同步，遇到多人同时编辑时提示核对冲突，并在切换展区或重新打开页面后恢复编辑位置',
      detail: '同步冲突交给编辑者确认，原稿和修改记录都保留。', at: min(8), read: true,
      actions: [{ id: 'view', label: '查看详情' }, { id: 'approve', label: '确认方案', primary: true }],
    },
    {
      id: 'merge:T-91021', kind: 'merge', projectId: 'mist-tide', taskId: 'T-91021', title: 'T-91021 展签插图已补占位，等待合并',
      detail: '8 项检查通过 · 1 项基线失败（与本次无关）', at: min(38), read: true,
      actions: [{ id: 'view', label: '看证据' }, { id: 'merge', label: '合并', primary: true }],
    },
    {
      id: 'decision:D-7', kind: 'decision', projectId: 'mist-tide', taskId: 'T-91016', title: 'T-91016 标本缩略图队列无法释放',
      detail: '已打回 3 次，PM 建议先调研渲染器的超时机制', at: hr(2), read: true,
      actions: [{ id: 'cancel', label: '取消任务' }, { id: 'skip', label: '跳过这一步' }, { id: 'spike', label: '先调研', primary: true }],
    },
    {
      id: 'quota:demo-node-amber:Codex', quotaTarget: { spaceId: 'demo-node-amber', name: 'Codex', localPause: true }, kind: 'quota', affectedTasks: tasks.filter(t => t.id === 'T-91018'), title: '琥珀演示节点 Codex 本地暂停',
      detail: '两次运行提前退出，45 分钟后恢复派工；任务详情支持改派', at: min(40),
      actions: [{ id: 'ok', label: '等它恢复', primary: true }],
    },
    {
      id: 'space:demo-node-slate', kind: 'space', title: '灰岩演示节点已离线两天',
      detail: '没有分配给任何项目，不影响任务', at: hr(50), read: true,
      actions: [{ id: 'disable', label: '停用' }, { id: 'ok', label: '知道了', primary: true }],
    },
    {
      id: 'debt:mist-tide', kind: 'debt', projectId: 'mist-tide', taskId: 'T-91020', title: '2 条欠账',
      detail: 'T-91020 的 C2 没有验收脚本；T-91015 的设计规范没写回', at: hr(1),
      actions: [{ id: 'later', label: '稍后' }, { id: 'assign', label: '派给 bot 补上', primary: true }],
    },
  ]
}

export function createInboxHistory(now = Date.now()) {
  if (inboxMode() === 'empty') return []
  const at = now - 4 * 3_600_000
  const item: InboxItem = {
    id: 'merge:archive-index',
    kind: 'merge',
    projectId: 'mist-tide',
    title: '展区归档索引已更新',
    detail: '新索引已合并到发布分支。',
    at,
    read: true,
    actions: [],
  }
  return [{ item, outcome: '已合并', at }]
}
