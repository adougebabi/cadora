import type { DecisionCardMessage, InboxItem, Message, Task } from '../lib/types.ts'

export const emptyInbox: InboxItem[] = []

const dispatchDecisionTitle = '「T-745」反复出问题，按上面说的做法继续吗？'

/** The PM write-up the question refers to. As on the server, only the inbox item carries it with the card. */
const dispatchDecisionContext = `**复盘：为什么反复失败**

第一次验收在页面外壳出现后就开始截图，这时详情还在加载，脚本把加载中的空白当成了布局问题。第二次虽然多等了两秒，但手机端的消息列表比桌面端晚返回，截图里仍然只有标题和一句推荐语。

两次失败都没有指向真正的代码缺陷：分支上的类型检查、单元测试和本地预览全部通过，人工打开同一条决策时，正文和选项也能正常显示。继续按原来的顺序重跑，大概率会得到第三次同样的结果。

**新做法**

1. 先等问题正文和全部选项出现，再开始截图和测量。
2. 桌面和手机各验收一次，失败时同时保留截图和当时的页面内容。
3. 长内容要滚动到底部再截一张，确认最后一个选项的说明和当前选择都能读到。
4. 如果第三次仍失败，停止派工，由 PM 带着两端截图来找你。

**影响范围**

只调整验收脚本的等待条件和截图顺序，不改产品代码，也不影响正在排队的其他任务。预计多占用一个验收槽位约二十分钟。

复盘结尾：两种选择都会保留现有分支和失败记录，之后可以随时改主意。`

export function dispatchDecisionMessage(now: number): DecisionCardMessage {
  return {
    id: 'cad-dispatch-decision', conversationId: 'pm:cadora', author: 'pm',
    kind: 'decision', decisionId: 'D-745', at: now - 5 * 60_000,
    question: 'T-745 连续两次在详情加载完成前被判失败。是暂停派工等人工核对，还是调整验收顺序后再派一次？',
    situation: '两次验收都读到了尚未渲染的详情。分支和失败截图已保留，需复验才能判断是否存在布局问题。',
    options: [
      { id: 'pause', label: '先别派了', detail: `暂停本轮派工，保留分支和两次失败记录。由 PM 先人工核对页面，再决定何时恢复。
核对时会在桌面和手机上各打开一次这条决策，逐项比对正文、选项说明和当前选择，并把结果写回任务。
代价是依赖这项改动的后续任务要一起等待，今天内大概率无法合并；好处是不再消耗运行额度，也不会产生第三条误判记录。
暂停说明结尾：恢复派工前会再来问你一次。` },
      { id: 'continue', label: '按新做法继续', detail: `沿用现有分支再派一次。等正文和选项完整显示后再验收；若仍失败，保留截图交 PM 复核。
开发 bot 不需要重写代码，只更新验收脚本的等待条件，再补上手机端滚动到底部的截图。
代价是多用一次运行额度；好处是通过后可以直接进入合并队列，后续任务不用等待人工核对。
继续说明结尾：第三次仍失败就自动停下，不会再重试。`, recommended: true },
    ],
  }
}

/** A decision whose question and option details are each longer than one screen, with unbreakable strings. */
export function longDecisionInboxItem(now: number): InboxItem {
  const findings = Array.from({ length: 12 }, (_, index) =>
    `${index + 1}. 第 ${index + 1} 批交付核对：说明、截图和验收记录来自不同时间的分支，合并前需要逐项确认哪一份是最新结果，并把已经失效的记录移出本批，避免后续任务继续引用旧结论。`)
  const steps = (action: string) => Array.from({ length: 6 }, (_, index) =>
    `第 ${index + 1} 步：${action}，完成后把结果写回对应任务，并在群聊里说明影响范围、剩余风险和下一步负责人。`).join('\n')
  const decision: DecisionCardMessage = {
    id: 'cad-long-decision', conversationId: 'pm:cadora', author: 'pm', kind: 'decision', decisionId: 'D-833-long', at: now,
    question: '交付批次的核对结果互相矛盾，要先逐项核对，还是按最新分支继续合并？',
    situation: '正文开头：12 批交付记录里有互相矛盾的结论，继续合并可能把旧结果带进正式版本。',
    context: `**逐批核对结果**\n\n${findings.join('\n')}\n\n涉及分支：cadora/${'delivery-batch-reconciliation-'.repeat(6)}final\n\n完整记录：https://example.com/${'reports/delivery/'.repeat(10)}latest\n\n正文结尾：以上 12 批都核对完，才能恢复自动合并。`,
    options: [
      { id: 'hold', label: '先核对', detail: `${steps('核对一批交付记录')}\n核对说明结尾：全部核对完再恢复合并。`, recommended: true },
      { id: 'merge', label: '继续合并', detail: `${steps('以最新分支为准合并一批')}\n继续说明结尾：发现冲突时再单独处理。` },
      { id: 'split', label: '拆开处理', detail: `${steps('把有矛盾的批次拆成单独任务')}\n拆分说明结尾：没有矛盾的批次先合并。` },
    ],
  }
  return {
    id: `decision:${decision.decisionId}`, kind: 'decision', projectId: 'cadora', at: now, decision,
    title: '交付批次核对结果互相矛盾，先逐项核对吗？', detail: '推荐：先核对。逐项核对后再合并。',
    actions: decision.options.map(({ id, label, recommended }) => ({ id, label, primary: recommended })),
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
      id: 'failure:cad-update-anomaly', kind: 'failure', projectId: 'cadora', title: '群聊动态：dev 收到一笔额外推送',
      source: { kind: 'proposal', conversationId: 'group:cadora', messageId: 'cad-update-anomaly' },
      detail: '已对未关联任务的提交 7d35703 启动自动巡检，并安排 T-91048 重跑检查。', at: hr(3),
      actions: [{ id: 'view', label: '查看详情' }, { id: 'ok', label: '知道了', primary: true }],
    },
    {
      id: 'merge:T-91031', kind: 'merge', projectId: 'mist-tide', taskId: 'T-91031', title: 'T-91031 任务卡：发布巡展登记改动',
      detail: '两个子任务都已完成，等合并', at: hr(3), read: true,
      actions: [{ id: 'view', label: '看证据' }, { id: 'merge', label: '合并', primary: true }],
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
