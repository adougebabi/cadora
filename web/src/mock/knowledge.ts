import type { KnowledgeDoc, KnowledgeView } from '../lib/types.ts'

const now = Date.now()
const minutes = (n: number) => now - n * 60_000
const days = (n: number) => minutes(n * 1440)

function rule(id: number, category: NonNullable<KnowledgeDoc['category']>, section: string, file: string, title: string,
  taskId: string, age: number, commit: string, summary: string, body: string): KnowledgeDoc {
  return { id: 'K-' + id, category, section, title, taskId, commit, summary, body, updated: days(age),
    author: '纸鲸演示员', paths: [], group: category === 'design' ? 'design' : category === 'ops' ? 'spec' : 'rule',
    path: '.cadora/rules/' + file + '.md', status: 'current' }
}

const docs = [
  rule(8, 'design', '交付看板', 'sample-board-groups', '待交付列的批次分组', 'T-91041', 2, 'c5ea921',
    '按交付批次聚合卡片，组标题显示剩余任务数。',
    '## 排列顺序\n- 优先展示最早交付的批次。\n- 没有批次的卡片放进「未分组」。\n\n## 空组\n折叠空组时保留组标题，可通过键盘重新展开。'),
  rule(7, 'workflow', '流程规范', 'sample-review-lanes', '交付草稿的送审路径', 'T-91049', 3, '505afcc',
    '草稿根据预览确认情况进入对应审核入口。',
    '开启预览的草稿需要确认后送审。直接送审的草稿同时保存送审前的版本，便于比较结果。'),
  rule(6, 'workflow', '流程规范', 'sample-handoff-notes', '交接线索保留来源', 'T-91078', 4, 'd1fe390',
    '每条线索附上来源会话和产生时间。',
    '## 来源\n条目链接指向原记录。来源已归档时显示原会话名称，并保留可复制的摘录文本。'),
  rule(5, 'design', '预览面板', 'sample-preview-grid', '窄屏预览网格断点', 'T-91045', 4, 'c10a5d7',
    '边栏宽度变化时同步重算预览网格。',
    '视口变窄时由三列收为两列。卡片标题在两列模式下可折行，操作区保持对齐。'),
  rule(4, 'ops', '发布记录', 'sample-delivery-record', '交付记录模板', 'T-91050', 6, '11c29e2',
    '交付记录汇总批次、验证结果和归档位置。',
    '每份记录至少包含批次编号、对应任务和验证结论。与后续批次共享的材料可通过归档索引回查。'),
  rule(3, 'workflow', '归档策略', 'sample-retention', '过期预览进入归档索引', 'T-91108', 7, 'a8238cb',
    '归档索引保留摘要与有效期。',
    '## 索引字段\n包含批次、生成时间和到期日。\n\n## 回查\n在任务详情打开对应条目，定位到最近一次可用的预览。'),
  rule(2, 'design', '响应式适配', 'sample-batch-filter', '交付批次切换规范', 'T-91048', 8, '7a0fbda',
    '各工作区独立维护批次选择。',
    '切换工作区后显示目标工作区的默认批次。筛选没有结果时在列表内提供清除入口。'),
  rule(1, 'ops', '审核日志', 'sample-check-output', '送审检查保留退出信息', 'T-91049', 9, 'b1227ca',
    '失败记录可展开查看命令、退出码与末尾输出。',
    '记录触发场景、检查编号和结论。可从审核队列的失败条目打开相应的日志。'),
]
docs[0].tags = ['交付看板']

const unreadablePath = '.cadora/rules/sample-export-window.md'

export const projectKnowledge: KnowledgeView = {
  sha: '33d1c8a', at: minutes(1),
  issues: [{ path: unreadablePath, code: 'INVALID_FRONT_MATTER', message: 'yaml: line 3: invalid indentation in sample export window' }],
  docs: [
    ...docs,
    { ...docs[3], id: 'K-9', status: 'archived', title: '旧版单列预览说明', path: '.cadora/rules/sample-preview-grid-v1.md',
      summary: '早期版本将预览排成单列。', body: '归档版本仅适用于初版预览器。后续版本按可用宽度重新排列卡片。', updated: days(12), commit: 'e083ad2' },
    { id: 'unreadable/' + unreadablePath, group: 'spec', category: 'ops', section: 'rules', title: '预览导出时段',
      path: unreadablePath, status: 'unreadable', summary: '', paths: [], body: '' },
  ],
  proposals: [
    { id: 'KP-12', projectId: 'cadora', title: '预览归档保留索引', taskId: 'T-91102', originTaskId: 'T-91102', source: 'pm', state: 'open',
      category: 'ops', section: '归档策略', path: '.cadora/rules/sample-preview-index.md', kind: '规则', created: minutes(22),
      reason: '预览到期后仍可通过交付批次定位历史记录。',
      content: '## 保留字段\n- 记录交付批次、预览摘要和到期时间。\n- 索引保留 14 个演示日，可在到期前续期。' },
    { id: 'KP-11', projectId: 'cadora', title: '归档来源显示会话名称', taskId: 'T-91078', originTaskId: 'T-91078', source: 'pm', state: 'open',
      path: docs[2].path, kind: '规则', created: minutes(33), reason: '线索回查时先显示可读的会话名称。', content: docs[2].body },
    ...docs.map((d, i) => ({ id: 'KP-' + (8 - i), projectId: 'cadora', title: d.title, path: d.path, taskId: d.taskId, originTaskId: d.taskId,
      content: d.body, reason: d.summary, kind: '规则', source: 'pm' as const, state: 'approved' as const,
      created: d.updated! - 3600000, reviewed: d.updated, reviewer: '纸鲸演示员' })),
    { id: 'KP-10', projectId: 'cadora', title: '归档索引纳入草稿预览', taskId: 'T-91108', originTaskId: 'T-91108', source: 'pm', state: 'rejected',
      path: '.cadora/rules/sample-draft-index.md', kind: '规则', created: days(4), reviewed: days(3.5), reviewer: '纸鲸演示员',
      reason: '草稿变动过于频繁，纳入后难以定位正式交付记录。', content: '草稿预览与已确认预览共用索引。' },
  ],
}
