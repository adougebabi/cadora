import type { DecisionCardMessage, InboxItem, Message, Task } from '../lib/types.ts'

export const emptyInbox: InboxItem[] = []

const dispatchDecisionTitle = '「T-745」反复出问题，按上面说的做法继续吗？'

/** The PM write-up the question refers to. As on the server, only the inbox item carries it with the card. */
const dispatchDecisionContext = `**复盘：为什么反复失败**

验收脚本在页面外壳出现后就开始截图，这时详情还在加载，两次都把加载中的空白当成了布局问题。

**新做法**

1. 先等问题正文和全部选项出现，再开始截图和测量。
2. 桌面和手机各验收一次，失败时同时保留截图和当时的页面内容。
3. 如果第三次仍失败，停止派工，由 PM 带着两端截图来找你。`

export function dispatchDecisionMessage(now: number): DecisionCardMessage {
  return {
    id: 'cad-dispatch-decision', conversationId: 'pm:cadora', author: 'pm',
    kind: 'decision', decisionId: 'D-745', at: now - 5 * 60_000,
    question: 'T-745 连续两次在详情加载完成前被判失败。是暂停派工等人工核对，还是调整验收顺序后再派一次？',
    situation: '两次验收都读到了尚未渲染的详情。分支和失败截图已保留，需复验才能判断是否存在布局问题。',
    options: [
      { id: 'pause', label: '先别派了', detail: '暂停本轮派工，保留分支和两次失败记录。由 PM 先人工核对页面，再决定何时恢复。' },
      { id: 'continue', label: '按新做法继续', detail: '沿用现有分支再派一次。等正文和选项完整显示后再验收；若仍失败，保留截图交 PM 复核。', recommended: true },
    ],
  }
}

export function inboxMode(): string {
  const loc = (globalThis as { location?: { hash?: string; search?: string } }).location
  if (!loc) return ''
  const hashQuery = (loc.hash ?? '').split('?')[1] ?? ''
  return new URLSearchParams(hashQuery).get('inbox') ?? new URLSearchParams(loc.search ?? '').get('inbox') ?? ''
}

export function investigationProposalInbox(now = Date.now()): InboxItem[] {
  return [{
    id: 'decision:D-investigation-proposal', kind: 'decision', decisionKind: 'investigate_proposal',
    projectId: 'mist-tide', taskId: 'T-91015', at: now,
    source: { kind: 'proposal', conversationId: 'pm:mist-tide', messageId: 'mist-proposal-card' },
    title: 'T-91015 建议调整展签批量套用流程',
    detail: '推荐：先不做。调查发现不同展区使用的展签格式不一致，需要先核对现有模板、确认兼容范围，再安排批量套用流程的调整。',
    actions: [{ id: 'create', label: '建任务' }, { id: 'skip', label: '先不做', primary: true }],
  }]
}

/** The PM card the proposal above was raised in; 查看详情 lands on it. */
export function investigationProposalMessage(now = Date.now()): Message {
  return {
    id: 'mist-proposal-card', conversationId: 'pm:mist-tide', author: 'pm', at: now - 60_000, kind: 'decision',
    decisionId: 'D-investigation-proposal', taskId: 'T-91015',
    question: 'T-91015 建议「调整展签批量套用流程」，但把握不大：不同展区使用的展签格式不一致。要建任务吗？',
    situation: '同一批标本同时更新两个展区时，旧模板的展签会多出空白说明行，目前还没有核对所有在用模板。',
    options: [
      { id: 'create', label: '建任务', detail: '按这个建议建任务，交给开发 bot' },
      { id: 'skip', label: '先不做', detail: '记在调查报告里，不建任务', recommended: true },
    ],
  }
}

export function createInboxItems(tasks: Task[], now = Date.now()): InboxItem[] {
  const min = (n: number) => now - n * 60_000
  const hr = (n: number) => now - n * 3_600_000
  const dispatchDecision = dispatchDecisionMessage(now)

  return [
    {
      id: `decision:${dispatchDecision.decisionId}`, kind: 'decision', projectId: 'cadora', at: dispatchDecision.at,
      title: dispatchDecisionTitle, detail: '推荐：按新做法继续。按复盘里的改法再派一次。',
      decision: { ...dispatchDecision, context: dispatchDecisionContext },
      actions: dispatchDecision.options.map(({ id, label, recommended }) => ({ id, label, primary: recommended })),
    },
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
      id: 'decision:D-draft', kind: 'decision', projectId: 'cadora',
      source: { kind: 'plan', conversationId: 'pm:cadora', messageId: 'cad-draft' },
      title: 'T-91099 跨多端公共收件箱超长标题单行省略与窄屏宽屏边界截断自动化回归验证在移动端和桌面端均应稳定触发省略号而不是撑破卡片容器',
      detail: '该条目用于验证长标题在 390px 与 1280px 宽度下触发单行截断，同时保留完整 title 提示', at: min(25), read: true,
      actions: [{ id: 'skip', label: '稍后处理' }, { id: 'approve', label: '确认方案', primary: true }],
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
  const hr = (n: number) => now - n * 3_600_000
  const entry = (item: Omit<InboxItem, 'read' | 'actions'>, outcome: string) => ({ item: { ...item, read: true, actions: [] }, outcome, at: item.at })
  return [
    entry({ id: 'merge:archive-index', kind: 'merge', projectId: 'mist-tide', title: '展区归档索引已更新', detail: '新索引已合并到发布分支。', at: hr(4) }, '已合并'),
    entry({ id: 'prototype:T-91012', kind: 'prototype', projectId: 'mist-tide', taskId: 'T-91012', title: 'T-91012 展柜标签排版原型（第 3 版）', detail: '第三版统一了展柜标签的字号与留白。', at: hr(6) }, '已批准'),
    entry({ id: 'decision:D-5', kind: 'decision', projectId: 'cadora', title: 'T-91090 草稿保存失败时保留本地副本', detail: '选择先保留本地副本，再排查同步接口。', at: hr(9) }, '已选择：保留本地副本'),
    // ?inbox=long-history fills 已处理 to its 30-entry cap, so the list runs well past one phone screen.
    ...(inboxMode() === 'long-history' ? Array.from({ length: 27 }, (_, index) => entry({
      id: `merge:T-749-${index + 1}`, kind: 'merge', projectId: 'cadora', taskId: `T-${7490 + index}`,
      title: `T-${7490 + index} 收件箱历史条目 ${index + 1}`,
      detail: '23 项检查通过，但 2 条验收标准未验证；其中一条依赖手机端截图，需要人工复核。', at: hr(10 + index),
    }, '已合并')) : []),
  ]
}
