import type { KnowledgeDoc, KnowledgeView } from '../lib/types.ts'

const now = Date.now()
const minutes = (n: number) => now - n * 60000
const days = (n: number) => minutes(n * 1440)

const board = `## 1. 拖动手柄与手势交互（Drag Handles & Gesture）

- 待开发列提供独立拖动手柄，沿用按钮的触控热区与焦点样式（C-01、U-39、U-45、U-71）。
- 鼠标拖动手柄即可移动卡片。触屏长按 350 毫秒后激活拖动，长按前滑动页面仍可滚动。

## 2. 样式与视觉标准（Visual Standards）

- 拖动时在原列保留等高的占位，显示「放到第 N 位」。
- 占位与卡片边缘对齐，避免相邻卡片重叠或错位。

## 3. 触发时机与逻辑（Triggering & Logic）

- 仅待开发列支持拖动，跨列放下时取消排序。
- 键盘按空格拿起或放下，方向键移动，按 Esc 取消。

---

由 PM 与设计 Bot 共同提议，详见 T-41。`

const cleanup = `自动或手动清理空间资源时，进程、分支、工作目录和缓存都要遵守以下三条规则。

**1. 只清理明确归属的资源**

- 进程必须能追溯到启动它的任务。登记表里同时有 PID 和任务号，才允许回收，不能按进程名批量清理。

**2. 明确清理范围**

- 只回收临时构建缓存和超时的孤立工作目录，不动基础环境与共享卷。

**3. 先记录，再删除**

- 删除前记下任务号、路径、清理原因和时间。写日志失败时停止清理，并通知空间管理员。`

const tone = `项目群的动态是一段对话。所有新增或修改群聊消息的地方都按以下规则处理。

- 每条动态必须有发言人。使用执行动作的 bot 或用户本人的头像和名字，用第一人称一句话说清进展。
- 交接时直接提及下一位负责人。例如「@Codex Bot，请按验收意见修改任务卡片」。
- 完成工作时说明结果和下一步，附上关联任务。验收未通过时说清要改哪里，交还原开发者。
- 合并完成后，由负责合并的成员说明改动落在哪个分支。不要把相同的状态再作为系统通知发送一次。`

function rule(id: number, category: NonNullable<KnowledgeDoc['category']>, section: string, file: string, title: string,
  taskId: string, age: number, commit: string, summary: string, body: string): KnowledgeDoc {
  return { id: 'K-' + id, category, section, title, taskId, commit, summary, body, updated: days(age),
    author: 'Alex', paths: [], group: category === 'design' ? 'design' : category === 'ops' ? 'spec' : 'rule',
    path: '.cadora/rules/' + file + '.md', status: 'current' }
}

const docs = [
  rule(8, 'design', '看板交互', 'design-kanban', '设计规范更新（设计：看板拖动排序与置顶）', 'T-41', 2, 'b30fe2d',
    '待开发列提供独立拖动手柄，沿用按钮的触控热区与焦点样式。', board),
  rule(7, 'workflow', '流程规范', 'rules-limits', '自动限制要说明依据并给解除入口', 'T-49', 3, 'd8182c1',
    '触发限制时说明判定依据、恢复时间和解除方式。', '## 限制提示\n- 写清用量、上限和恢复时间的计算方式。\n- 在运行记录中保留原始报错与额度。\n## 解除限制\n在拦截处提供解除入口，记录操作人、时间和有效期。解除只跳过拦截，实际失败仍需报错。'),
  rule(6, 'workflow', '流程规范', 'chat-stream-tone', '群聊消息使用发言人头像', 'T-78', 4, 'ea1fc20',
    '群聊动态由执行动作的成员发出。', '每条动态显示发言人的头像和名字。交接时附上任务号，方便接手人查看上下文。'),
  rule(5, 'design', 'ChatCard 组件', 'chat-card-spec', '设计规范更新（聊天卡片视觉整理）', 'T-45', 4, 'cf560bd',
    '派活、结果、待决策与原型卡片共用一套外框。', '## 卡片层级\n- 编号放在标题上方，正文超过三行时提供展开入口。\n- 链接和操作区使用柔和底色，按钮靠右排列。'),
  rule(4, 'ops', '任务计数', 'task-count', '父子任务与看板计数规则', 'T-50', 6, 'a4086d2',
    '看板只统计直接展示的任务。', '父任务折叠时只计一次，展开后在父任务内显示子任务进度。子任务完成后更新父任务的已完成数量。'),
  rule(3, 'workflow', '任务生命周期', 'prototype-first', '大框架改版先出一份原型', 'T-61', 7, 'ec71fa3',
    '整体框架调整先确认设计，再接数据。', '## 设计范围\n同一次改版共用一份设计。\n## 交付\n在真实页面上用模拟数据验证，附上手机与桌面的浅色、暗色截图。'),
  rule(2, 'design', '响应式适配', 'task-labels', '任务标签在窄屏下自动换行', 'T-48', 8, 'a8970fe',
    '任务标题和标签分行展示，保留完整标签。', '标签按添加顺序排列。放不下时整枚换到下一行，超长单词允许在标签内折行。'),
  rule(1, 'ops', '错误处理', 'run-errors', '运行失败保留原始报错', 'T-49', 9, '83b4eee',
    '运行详情显示失败原因和重试入口。', '保留引擎返回的原始错误。界面给出简短说明，允许展开并复制完整日志。'),
]
docs[0].tags = ['UI 规范']
export const projectKnowledge: KnowledgeView = {
  sha: '813b4fb', at: minutes(1),
  issues: [{ path: '.cadora/rules/deploy-window.md', code: 'INVALID_FRONT_MATTER', message: 'yaml: line 2: field owner not found in type knowledge.Meta' }],
  docs: [...docs, { ...docs[3], id: 'K-9', status: 'archived', title: '旧版聊天卡片布局', path: '.cadora/rules/chat-card-v1.md',
    summary: '卡片底部单独展示任务入口。', body: '任务编号和详情入口并排放在底部。此版本已由统一聊天卡片规范替代。', updated: days(12), commit: 'e7c192a' },
    // A file the server could not parse: listed with an empty body, the issue above explains why (T-120 C7).
    { id: 'unreadable/.cadora/rules/deploy-window.md', group: 'spec', category: 'ops', section: 'rules', title: 'deploy-window',
      path: '.cadora/rules/deploy-window.md', status: 'unreadable', summary: '', paths: [], body: '' }],
  proposals: [
    { id: 'KP-12', projectId: 'cadora', title: '空间资源清理：归属、边界与日志', taskId: 'T-102', originTaskId: 'T-102', source: 'pm', state: 'open',
      category: 'ops', section: '资源清理', path: '.cadora/rules/resource-cleanup.md', kind: '规则', created: minutes(22),
      reason: '只清理能追溯到任务的资源，删除前先写日志，避免误删共享环境。', content: cleanup },
    { id: 'KP-11', projectId: 'cadora', title: '群聊消息一律由发言人用第一人称说', taskId: 'T-78', originTaskId: 'T-78', source: 'pm', state: 'open',
      path: docs[2].path, kind: '规则', created: minutes(33), reason: '把群聊动态从事件日志改成「谁做事谁说话」的对话消息。', content: tone },
    ...docs.map((d, i) => ({ id: 'KP-' + (8-i), projectId: 'cadora', title: d.title, path: d.path, taskId: d.taskId, originTaskId: d.taskId,
      content: d.body, reason: d.summary, kind: '规则', source: 'pm' as const, state: 'approved' as const,
      created: d.updated! - 3600000, reviewed: d.updated, reviewer: 'Alex' })),
    { id: 'KP-10', projectId: 'cadora', title: '默认关闭非核心环境日志', taskId: 'T-49', originTaskId: 'T-49', source: 'pm', state: 'rejected',
      path: '.cadora/rules/ops-log.md', kind: '规则', created: days(4), reviewed: days(3.5), reviewer: 'Alex', reason: '减少日志占用', content: '非核心环境只保留错误日志。' },
  ],
}
