import { projectKnowledge } from './knowledge.ts'
// Demo scenario: companion-chat is busy, ael is quiet. Every state the UI must show appears at least once.
import type { AcceptanceResult, Bot, InboxItem, Message, Project, Run, Space, Task, KnowledgeView } from '../lib/types.ts'

const now = Date.now()
const min = (n: number) => now - n * 60_000
const hr = (n: number) => now - n * 3_600_000

/** Mock code-mode design screenshots: phone and desktop shots of five pages (rendered by mock artifactUrl). */
function designShots(v: number) {
  const pages = ['聊天长按菜单', '收藏夹列表', '收藏夹空状态', '取消收藏撤销', '跳回原消息']
  return pages.flatMap((name, i) => [
    { name, viewport: 375, artifactId: `mock-shot-${v}-${i}-375` },
    { name, viewport: 1280, artifactId: `mock-shot-${v}-${i}-1280` },
  ])
}

export const projects: Project[] = [
  {
    id: 'cc',
    name: 'companion-chat',
    repo: 'github.com/you/companion-chat',
    targetBranch: 'master',
    settings: {
      designMode: 'prototype',
      mergeMode: 'pr',
      autoMerge: false,
      reworkCap: 3,
      humanWipCap: 4,
      approvalTimeout: 'wait',
      dailyBudget: 20,
      devSpaces: ['vps-a', 'mac'],
      verifySpaces: ['mac'],
    },
  },
  {
    id: 'ael',
    name: 'ael',
    repo: 'github.com/you/ael',
    targetBranch: 'main',
    settings: {
      designMode: 'off',
      mergeMode: 'direct',
      autoMerge: false,
      reworkCap: 3,
      humanWipCap: 3,
      approvalTimeout: 'wait',
      dailyBudget: 10,
      devSpaces: ['vps-a'],
      verifySpaces: [],
    },
  },
]

projects.unshift({ ...projects[0], id: 'cadora', name: 'cadora · 研发项目', repo: 'github.com/you/cadora', targetBranch: 'dev' })

export const bots: Bot[] = [
  { id: 'cc-pm', projectId: 'cc', role: 'pm', name: '小澄 PM', engine: 'DeepSeek', model: 'deepseek-chat', status: 'idle', lastSeen: min(2), costToday: 0.82, enabled: true, avatar: { seed: 7, shape: 'squircle' } },
  { id: 'cc-design-1', slotLimit: 1, projectId: 'cc', role: 'design', name: '阿绘', engine: 'Claude Code', engineKey: 'claude', spaceId: 'vps-a', status: 'waiting', currentTaskId: 'T-22', lastSeen: min(18), costToday: 0, enabled: true, avatar: { seed: 31, shape: 'blob' }, activity: '等你看原型' },
  { id: 'cc-dev-1', slotLimit: 2, projectId: 'cc', role: 'dev', name: '码头', engine: 'Codex', engineKey: 'codex', spaceId: 'vps-a', status: 'stuck', currentTaskId: 'T-18', lastSeen: min(40), costToday: 0, enabled: true, avatar: { seed: 12, shape: 'round' }, activity: '额度用尽，14:00 续跑' },
  { id: 'cc-dev-2', slotLimit: 2, projectId: 'cc', role: 'dev', name: '小克', engine: 'Claude Code', engineKey: 'claude', spaceId: 'mac', status: 'working', currentTaskId: 'T-19', lastSeen: min(1), costToday: 0.06, enabled: true, avatar: { seed: 5, shape: 'round' }, activity: '正在给换装请求加超时' },
  { id: 'cc-verify-1', slotLimit: 1, projectId: 'cc', role: 'verify', name: '验验', engine: '脚本 + Playwright', spaceId: 'mac', status: 'working', currentTaskId: 'T-20', lastSeen: min(1), costToday: 0.12, enabled: true, avatar: { seed: 44, shape: 'squircle' }, activity: '跑到第 7/9 项检查' },
  { id: 'ael-pm', projectId: 'ael', role: 'pm', name: 'PM', engine: 'DeepSeek', model: 'deepseek-chat', status: 'idle', lastSeen: hr(5), costToday: 0.05, enabled: true, avatar: { seed: 3, shape: 'squircle' } },
  { id: 'ael-dev-1', slotLimit: 2, projectId: 'ael', role: 'dev', name: '开发-1', engine: 'OpenCode', engineKey: 'opencode', model: 'glm-4.6', spaceId: 'vps-a', status: 'idle', lastSeen: hr(5), costToday: 0, enabled: true, avatar: { seed: 21, shape: 'blob' } },
  { id: 'cad-plan', projectId: 'cadora', role: 'plan', name: '方案师', engine: 'Claude Code', engineKey: 'claude', status: 'idle', lastSeen: min(4), costToday: 0.86, enabled: true, avatar: { seed: 12, shape: 'squircle' }, tiers: { large: { model: 'opus', effort: 'high' } } },
]

bots.unshift(
  { ...bots[0], id: 'cad-pm', costToday: 0.03, projectId: 'cadora', name: 'PM Bot' },
  { ...bots[3], id: 'cad-dev', spaceId: 'vps-a', projectId: 'cadora', name: 'Codex Bot', engine: 'Codex', engineKey: 'codex', currentTaskId: 'T-48', activity: '实现任务标签筛选' },
  { ...bots[2], id: 'cad-ops', projectId: 'cadora', name: 'DevOps Bot', currentTaskId: 'T-49', activity: '等你增加运行次数' },
  { ...bots[1], id: 'cad-design', projectId: 'cadora', name: '阿绘', currentTaskId: 'T-248' },
  { ...bots[4], id: 'cad-qa', projectId: 'cadora', name: 'QA Bot', currentTaskId: 'T-48', activity: '验证任务筛选' },
)

const retryOutput = [
  '$ go test ./internal/api/queue_test.go -v',
  '=== RUN   TestQueueSkipDesign',
  "     queue_test.go:42: expected queue status 'skipped', got 'pending'",
  '--- FAIL: TestQueueSkipDesign (0.45s)',
  'FAIL',
  'exit status 1',
].join('\n')

const dispatchCriteria = [
  '关闭设计后，任务直接进入待开发队列',
  '开启设计后，任务仍需经过设计确认',
  '已有任务的队列状态保持一致',
  '队列测试通过并附上运行结果',
]

const knowledgeTask: Task & { areas: string[]; brief: string } = {
  id: 'T-193', projectId: 'cadora', parentId: 'T-189', kind: 'dev', state: 'done',
  title: 'PC 知识页标签顺序与分组限高', botId: 'cad-dev', botPinned: false,
  priority: 'medium', size: 'medium', labels: ['体验', '优化'],
  branch: 'cadora/T-193', targetBranch: 'dev', pushed: true, commitSha: '39ef058def3d6bf77ad38948cd3328e7b45b45dc',
  designReason: '沿用已有的 PC 原型，统一知识页的标签顺序。每组先展示 3 条规则，其余内容在当前页展开。',
  areas: ['web/src/pages/knowledge'],
  brief: '按桌面原型调整知识页，在 1280 和 1440 宽度下核对标签顺序、分组高度和展开交互。',
  criteria: [
    '首次打开知识页时，标签顺序为待审提案、生效知识库、变更历史，与移动端一致。',
    '知识列表按规范域分组，每组默认最多显示 3 条。',
    '超过 3 条时显示「查看全部」和总数，点击后就地展开。',
    '顶栏保持单行，不显示解释性副标题。',
  ].map((text, index) => ({ id: `C${index + 1}`, text, status: 'pass' })),
  deps: ['T-183'], reworkCount: 0, updatedAt: min(8), flags: [],
}

const modelPickerTask = {
  id: 'T-417', projectId: 'cadora', kind: 'dev', state: 'awaiting_merge',
  title: 'Bot 分档模型改用下拉选择', botId: 'cad-dev',
  branch: 'cadora/T-417', targetBranch: 'dev', pushed: true, commitSha: 'bd068115faab46bb9d6e0e872fb3f640d9911cf7',
  criteria: [
    { id: 'C1', status: 'pass', text: '设置页展示低、中、高三档模型下拉菜单。' },
    { id: 'C2', status: 'pass', text: '切换引擎后，每档选项只显示当前引擎可用的模型。' },
    { id: 'C3', status: 'pass', text: '保存后重新打开设置页，三档模型选择均保留。' },
    { id: 'C4', status: 'pass', text: '使用键盘可打开菜单、移动选项并确认选择。' },
    { id: 'C5', status: 'unverified', text: '切换分档模型后，历史任务保存的自定义参数仍能正确回填，缺失的参数使用该模型的默认值。' },
    { id: 'C6', status: 'unverified', text: '移动端窄屏下，下拉菜单及较长的模型名称不越过视口右侧边界。' },
    { id: 'C7', status: 'unverified', text: '接口返回未知分档值时，设置页显示降级提示，并保留已经保存的模型。' },
  ],
  deps: [], reworkCount: 0, updatedAt: now, flags: [],
} satisfies Task

const modelPickerReport = {
  state: 'passed', runId: 'R-417-verify', endedAt: now, targetBranch: modelPickerTask.targetBranch,
  total: modelPickerTask.criteria.length,
  unverified: modelPickerTask.criteria.filter(c => c.status === 'unverified').length,
  items: modelPickerTask.criteria.map((c, i) => ({
    no: i + 1, id: c.id, description: c.text, status: c.status,
    criteria: [c.id], passed: c.status === 'pass', reason: c.status === 'unverified' ? '本次验收没有覆盖该项' : '',
  })),
} satisfies AcceptanceResult

const investigation = {
  id: 'T-246', title: '切换项目后仍保留标签筛选',
  conclusion: '两个项目共用了同一组筛选条件，切换项目时需自动清空旧标签。',
}

const favoritesPlanSummary = '新增收藏表及 2 个读写接口'

export const tasks: Task[] = [
  modelPickerTask,
  knowledgeTask,
  ...['收藏夹批量导出', '收藏消息自动同步到相册', '收藏夹封面自定义'].map((title, index): Task => ({
    id: 'T-' + (291 + index), projectId: 'cc', kind: 'dev', title, state: 'canceled',
    parentId: index === 1 ? undefined : 'T-28', botId: 'cc-dev-1',
    labels: index === 1 ? ['技术债', '手机'] : [],
    criteria: [], deps: [], reworkCount: 0, updatedAt: min(22 + index), flags: [],
  })),
  { labels: ['体验', 'PC', '手机'], id: 'T-248', projectId: 'cadora', kind: 'design', title: '群聊消息收藏和收藏夹', state: 'awaiting_approval', botId: 'cad-design',
    prototypeId: 'P-cad-favorites', criteria: [{ id: 'C1', text: '长按消息时显示收藏入口' }, { id: 'C2', text: '取消收藏后可撤销' }],
    deps: [], reworkCount: 0, updatedAt: min(2), flags: [] },
  { id: 'T-245', projectId: 'cadora', kind: 'design', title: '收藏夹列表与空状态', state: 'done', botId: 'cad-design',
    prototypeId: 'P-cad-favorites-empty', criteria: [{ id: 'C1', text: '收藏夹为空时可返回聊天', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: min(3), flags: [] },
  { id: investigation.id, projectId: 'cadora', kind: 'investigate', title: investigation.title, summary: investigation.conclusion,
    state: 'done', botId: 'cad-dev', criteria: [], deps: [], reworkCount: 0, updatedAt: min(0.006), flags: [] },
  { id: 'T-189', projectId: 'cadora', kind: 'parent', state: 'done', title: 'PC 端 UI 改版',
    criteria: [], deps: [], reworkCount: 0, updatedAt: min(8), flags: [] },
  { id: 'T-183', projectId: 'cadora', kind: 'dev', state: 'done', title: '统一知识页的规则分组',
    botId: 'cad-dev', branch: 'cadora/T-183', targetBranch: 'dev', labels: ['知识库'],
    criteria: [{ id: 'C1', text: '同一规范域的规则归入同一组。', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(2), flags: [] },
  {
    id: 'T-107', projectId: 'cadora', kind: 'dev', title: '合并前复核任务分支', state: 'awaiting_merge',
    branch: 'cadora/T-107', botId: 'cad-ops', parkedReason: '我发现任务分支与 dev 有冲突，等冲突解决后再合并。',
    flags: ['合并阻塞'], labels: ['优化'], criteria: [], deps: [], reworkCount: 0, updatedAt: min(10),
  },
  {
    id: 'T-92', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-92', labels: ['优化', '技术债', 'PC', '手机'], botId: 'cad-dev', title: '定位并优化慢接口与全量计算', state: 'ready',
    queuePos: 3, queueWait: 'dependency', waiting: '我在等 T-48 合并任务筛选的改动。这两个任务都要改任务列表查询，等合并后我会基于新的查询逻辑重新排队。', deps: ['T-48'],
    criteria: [], reworkCount: 0, updatedAt: min(4), flags: [],
  },
  {
    id: 'T-108', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-108', labels: ['新功能', 'PC'], botId: 'cad-dev', title: '空间资源自动清理', state: 'ready',
    queuePos: 1, pinned: true, queueRank: 1, priority: 'high', queueReason: '高优先级 · 手动置顶', waiting: '等待开发槽位空出', deps: [],
    criteria: [], reworkCount: 0, updatedAt: min(3), flags: [],
  },
  {
    id: 'T-119', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-119', labels: ['体验', '手机'], botId: 'cad-dev', title: '知识页页签与待审提案总览', state: 'ready',
    queuePos: 5, queueRank: 2, queueReason: '中优先级 · 按创建顺序', waiting: '等待开发槽位空出', deps: ['T-193'],
    criteria: [], reworkCount: 0, updatedAt: min(2), flags: [],
  },
  {
    id: 'T-60', projectId: 'cadora', kind: 'plan', title: '消息收藏后端技术方案', state: 'awaiting_approval', botId: 'cad-plan',
    priority: 'medium', size: 'large', queuePos: 6, designReason: '要加表和两个接口，改了不好回头',
    criteria: [{ id: 'C1', text: '当收藏一条消息时，应能在收藏夹里看到' }], deps: [], reworkCount: 0, updatedAt: min(4), flags: [],
    plan: {
      version: 2, runId: 'R-60-2', model: 'opus', effort: 'high', costUSD: 0.86, created: min(4),
      plan: {
        summary: favoritesPlanSummary,
        goal: '消息可以收藏、取消收藏，收藏夹按时间倒序列出', non_goals: ['不做收藏分组', '不做跨项目收藏'],
        approach: '新表 favorites(user, message_id, created)，(user, message_id) 唯一索引保证幂等。\n接口放在 internal/api/favorites.go，复用现有会话鉴权。',
        alternatives: [{ title: '在 messages 表加 starred 字段', why_not: '多用户时无法区分是谁收藏的' }],
        api: [
          { method: 'POST', path: '/api/v1/favorites', change: 'add', detail: '收藏一条消息，重复收藏返回原记录' },
          { method: 'GET', path: '/api/v1/favorites', change: 'add', detail: '按时间倒序，支持分页' },
        ],
        data: [{ entity: 'favorites', change: '新表', migration: 'schema_v58.sql 建表加索引', rollback: 'DROP TABLE favorites' }],
        areas: ['internal/store/', 'internal/api/'],
        risks: [
          { risk: '旧消息的收藏数据迁移需单独验证', level: 'medium' },
          { risk: '消息被删除后收藏悬空', level: 'medium', mitigation: '外键 ON DELETE CASCADE' },
        ],
        tasks: [
          { title: '收藏表和迁移', brief: '建表、索引、store 方法', size: 'small', criteria: ['当迁移跑完时，应有 favorites 表和唯一索引'], checks: [{ criterion: 1, run: 'go test ./internal/store -run TestFavorites' }] },
          { title: '收藏接口', brief: 'POST 和 GET 两个接口', size: 'medium', deps: ['收藏表和迁移'], criteria: ['当 POST 收藏时，应返回 201', '当重复收藏时，应返回同一条记录'], checks: [{ criterion: 1, url: '/api/v1/favorites', contains: ['id'] }] },
          { title: '删除消息时清理收藏', brief: '级联删除', size: 'small', deps: ['收藏表和迁移'], criteria: ['当消息被删除时，应同时删除它的收藏'] },
        ],
        questions: [{ question: '收藏夹要不要分页', options: [{ label: '要，每页 50 条', recommended: true }, { label: '先不分页' }] }],
      },
    },
  },
  {
    id: 'T-49', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-49', labels: ['体验'], title: '任务详情加跳过设计', state: 'parked', botId: 'cad-dev',
    priority: 'medium', size: 'medium', queuePos: 4, runLimit: 11, parkedReason: '已达 11 次运行上限 · 需介入',
    criteria: dispatchCriteria.map((text, i) => ({ id: 'C' + (i+1), text, status: 'pass' })),
    deps: [], reworkCount: 2, updatedAt: min(1), flags: [],
  },
  {
    id: 'T-48', projectId: 'cadora', kind: 'dev', title: '任务卡片与详情显示标签并筛选', state: 'developing', botId: 'cad-dev',
    priority: 'medium', size: 'medium', queuePos: 2,
    execution: { attempt: 2, total: 3, percent: 75, trace: 'bash test_dir=$(find /tmp -name cadora)\n✓ 加载项目配置\n✓ 生成任务标签\n✓ 渲染任务详情\n正在验证筛选结果' },
    criteria: [
      { id: 'C1', text: '点击标签时只显示匹配的任务。' },
      { id: 'C2', text: '切换项目后清空上一个项目的筛选条件。' },
      { id: 'C3', text: '移除最后一个标签后，恢复完整列表。' },
    ],
    deps: [], reworkCount: 1, branch: 'cadora/T-48', commitSha: '9a2f4c1e7b3d', pushed: false, updatedAt: min(3), flags: [],
  },
  {
    id: 'T-247', projectId: 'cadora', kind: 'dev', title: '切换项目清空旧标签筛选', state: 'verifying', botId: 'cad-dev',
    criteria: ['选择标签后只显示匹配的任务', '切换项目后已清空标签筛选', '取消筛选后恢复全部任务', '375px 下筛选栏未遮挡任务标题'].map((text, i) => ({ id: 'C' + (i + 1), text })),
    priority: 'medium', size: 'small', deps: [], reworkCount: 0, branch: 'cadora/T-247', updatedAt: min(0.5), flags: [],
  },
  {
    id: 'T-50', projectId: 'cadora', kind: 'dev', title: '写入任务规则模板', state: 'done',
    criteria: [], deps: [], reworkCount: 0, branch: 'cadora/T-50', commitSha: '7c4e1a90b2f8', pushed: true, pushedAt: min(8), updatedAt: min(8), flags: [],
  },
  {
    id: 'T-28', projectId: 'cc', kind: 'dev', title: '收藏功能上线', state: 'ready',
    priority: 'high', size: 'large', queuePos: 1, labels: ['新功能', '体验', '收藏'],
    summary: '拆成接口、收藏夹页面和长按入口三个子任务',
    criteria: [{ id: 'C1', text: '当子任务全部完成时，应能从聊天收藏消息并在收藏夹查看' }],
    deps: [], reworkCount: 0, updatedAt: min(15), flags: [],
  },
  {
    id: 'T-23', projectId: 'cc', kind: 'dev', title: '收藏功能：收藏 API 和存储', state: 'ready', parentId: 'T-28',
    priority: 'high', size: 'medium', queuePos: 2, labels: ['技术债', 'PC', '手机'],
    designReason: '有新页面（收藏夹）和新交互（长按收藏），先出原型确认交互再开发',
    summary: '实现消息收藏接口与本地持久化',
    queueWait: 'dependency',
    waiting: '依赖 T-22 还没完成，完成后自动重试',
    criteria: [{ id: 'C1', text: '当收藏一条消息时，系统应持久化并在 200ms 内返回' }],
    deps: ['T-22'], reworkCount: 0, updatedAt: min(18), flags: [],
  },
  {
    id: 'T-26', botId: 'cc-dev-2', projectId: 'cc', kind: 'dev', title: '导出聊天记录支持按日期筛选', state: 'ready',
    priority: 'medium', size: 'small', queuePos: 3, queueRank: 1, queueReason: '中优先级 · 按创建顺序', labels: ['优化'],
    summary: '在导出面板增加起止日期选择器',
    criteria: [{ id: 'C1', text: '当选择起止日期导出时，应只导出该区间内的聊天记录' }],
    deps: [], reworkCount: 0, updatedAt: min(25), flags: [],
  },
  {
    id: 'T-18', projectId: 'cc', kind: 'dev', title: '设置页保存后不刷新', queueWait: 'quota', quotaTarget: { spaceId: 'vps-a', name: 'Codex', localPause: true }, state: 'parked', parkedReason: 'Codex 本地暂停，连续 2 次在 3 分钟内失败且无提交', botId: 'cc-dev-1',
    priority: 'medium', size: 'small', queuePos: 4, labels: ['bug', '体验'],
    criteria: [{ id: 'C1', text: '当用户保存设置后，页面应立即显示新值' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-18', pushed: false, updatedAt: min(40), flags: [],
  },
  {
    id: 'T-16', projectId: 'cc', kind: 'dev', title: '照片生成队列卡死', state: 'parked', parkedReason: '打回 3 次，等你决定', botId: 'cc-dev-1',
    priority: 'low', size: 'large', queuePos: 5,
    criteria: [{ id: 'C1', text: '当 ComfyUI 无响应时，队列应在 60s 内放弃并通知角色' }],
    deps: [], reworkCount: 3, branch: 'cadora/T-16', commitSha: '4d8e2a19c0f3', pushed: true, pushedAt: hr(2), updatedAt: hr(2), flags: [],
  },
  {
    id: 'T-19', projectId: 'cc', kind: 'dev', title: '换装接口偶发超时', state: 'developing', botId: 'cc-dev-2',
    priority: 'high', size: 'large', queuePos: 6,
    summary: '给换装请求补充超时控制和可读错误',
    criteria: [
      { id: 'C1', text: '当连续请求换装 20 次时，P95 延迟应低于 1.5s' },
      { id: 'C2', text: '当本地模型不可用时，应在 3s 内返回可读错误', autoGenerated: true },
    ],
    deps: [], reworkCount: 0, branch: 'cadora/T-19', commitSha: 'a4c91e27b83f', pushed: false, updatedAt: min(6), flags: [],
  },
  {
    id: 'T-17', projectId: 'cc', kind: 'dev', title: '收藏夹页面和空状态', state: 'developing', botId: 'cc-dev-1', parentId: 'T-28',
    priority: 'medium', size: 'medium', queuePos: 7,
    criteria: [{ id: 'C1', text: '当收藏夹为空时，应显示说明和返回聊天的入口' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-17', pushed: false, updatedAt: min(14), flags: [],
  },
  {
    id: 'T-20', projectId: 'cc', kind: 'dev', title: '意图跟进排进日程', state: 'verifying', botId: 'cc-dev-2',
    priority: 'medium', size: 'medium', queuePos: 8,
    summary: '同步意图目标到日程并校验过期行为',
    criteria: [
      { id: 'C1', text: '当意图有目标时，Core 应把它排成一条日程并收尾', status: 'pass' },
      { id: 'C2', text: '当意图没有目标时，应只能过期结束', status: 'suggested' },
    ],
    deps: [], reworkCount: 0, branch: 'cadora/T-20', pushed: true, updatedAt: min(3), flags: ['C2 没有对应脚本，先由 LLM 判定'],
    execution: { attempt: 1, total: 3, percent: 40, trace: '验收 C2：意图没有目标时只能过期结束\n✓ C1 已通过\n正在判定 C2' },
  },
  {
    id: 'T-22', projectId: 'cc', kind: 'design', title: '收藏功能：消息收藏和收藏夹页面', state: 'awaiting_approval', botId: 'cc-design-1',
    priority: 'medium', size: 'medium', queuePos: 9,
    designReason: '有新页面（收藏夹）和新交互（长按收藏），先出原型确认交互再开发',
    summary: '长按收藏入口和收藏夹空状态原型待确认',
    criteria: [
      { id: 'C1', text: '当用户长按一条消息时，应出现「收藏」操作' },
      { id: 'C2', text: '当用户打开收藏夹时，应按时间倒序列出收藏的消息' },
      { id: 'C3', text: '当收藏夹为空时，应显示说明和返回聊天的入口', autoGenerated: true },
    ],
    deps: [], reworkCount: 0, updatedAt: min(18), prototypeId: 'P-9', milestone: '12 月第二周', flags: [],
  },
  {
    id: 'T-34', projectId: 'cc', kind: 'design', title: '设置页分组和搜索', state: 'designing', botId: 'cc-design-1',
    priority: 'low', size: 'medium', queuePos: 10,
    summary: '正在画设置页分组和搜索框两个方案',
    criteria: [{ id: 'C1', text: '当设置项超过 10 个时，应按分组展示并可搜索' }],
    deps: [], reworkCount: 0, updatedAt: min(25), flags: [],
  },
  {
    id: 'T-21', projectId: 'cc', kind: 'dev', title: '签到页头像不显示', state: 'awaiting_merge', botId: 'cc-dev-1',
    priority: 'high', size: 'small', queuePos: 10,
    criteria: [
      { id: 'C1', text: '当用户已上传头像时，签到页应显示该头像', status: 'pass' },
      { id: 'C2', text: '当头像加载失败时，签到页应显示首字母占位', status: 'pass' },
      { id: 'C3', text: '当屏幕宽度为 375px 时，头像不应遮挡签到按钮', status: 'pass' },
    ],
    deps: [], reworkCount: 1, branch: 'cadora/T-21', commitSha: '3f2a9c18d4e5', pushed: true, pushedAt: min(12), updatedAt: min(12), milestone: '12 月第二周',
    summary: '12 项检查通过，1 项基线失败（与本次改动无关）', flags: [],
  },
  {
    id: 'T-27', projectId: 'cc', kind: 'dev', title: '补充空收件箱提示', state: 'awaiting_merge', botId: 'cc-dev-2',
    priority: 'low', size: 'small', queuePos: 11,
    summary: '空列表和无筛选结果已验收',
    parkedReason: '与 dev 有冲突，已交回开发处理',
    criteria: [{ id: 'C1', text: '当收件箱为空时，应显示引导说明' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-27', commitSha: 'b7e3d901a6c2', pushed: false, updatedAt: min(30), flags: [],
  },
  {
    id: 'T-31', projectId: 'cc', kind: 'dev', title: '签到页体验打磨', state: 'awaiting_merge', botId: 'cc-dev-2',
    priority: 'medium', size: 'medium', queuePos: 12,
    summary: '两个子任务都已完成，等合并',
    criteria: [{ id: 'C1', text: '当用户连续点击签到时，应只记一次签到', status: 'pass' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-31', commitSha: 'e51b8f42c90d', pushed: true, pushedAt: min(9), updatedAt: min(9), flags: [],
  },
  {
    id: 'T-32', projectId: 'cc', kind: 'dev', title: '签到按钮防重复点击', state: 'done', botId: 'cc-dev-2', parentId: 'T-31',
    priority: 'medium', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当用户 1 秒内点两次签到时，应只发一次请求', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: min(50), flags: [],
  },
  {
    id: 'T-33', projectId: 'cc', kind: 'dev', title: '签到成功后的反馈文案', state: 'done', botId: 'cc-dev-1', parentId: 'T-31',
    priority: 'low', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当签到成功时，应显示连续签到天数', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(1), flags: [],
  },
  {
    id: 'T-25', projectId: 'cc', kind: 'dev', title: '消息长按菜单加收藏入口', state: 'done', botId: 'cc-dev-2', parentId: 'T-28',
    priority: 'medium', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当用户长按一条消息时，应出现「收藏」操作', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(3), flags: [],
  },
  {
    id: 'T-15', projectId: 'cc', kind: 'dev', title: '衣柜整套换装', state: 'done', botId: 'cc-dev-2',
    priority: 'low', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当换上一件单品时，应换成包含它的整套', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(2), flags: [], engineKey: 'api', instanceId: 'api:1', instanceName: 'OpenAI 主力', branch: 'cadora/T-15', pushed: true, pushedAt: hr(2), commitSha: '8b3e0ad', targetBranch: 'dev',
  },
  {
    id: 'T-4', projectId: 'ael', kind: 'dev', title: 'context 输出加上规范来源', state: 'done', botId: 'ael-dev-1',
    priority: 'medium', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当输出一条规范时，应标注它的文件路径', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(5), flags: [],
  },
]

export const apiStops = [
  { id: 'T-104', title: '收藏列表支持按时间排序', spaceId: 'vps-a', failure: 'rate', raw: 'HTTP 429 · rate_limit_exceeded · Retry-After: 1800',
    reason: 'API 引擎已限流。每分钟最多 60 次请求，剩余 0 次。服务商要求等待 30 分钟。' },
  { id: 'T-105', title: '衣柜搜索支持同义词', spaceId: 'mac', failure: 'auth', raw: 'HTTP 401 · invalid_api_key',
    reason: 'API 引擎鉴权失败。请在设置里替换无效的 API Key，再重试。' },
  { id: 'T-106', title: '修复头像上传进度显示', spaceId: 'mac', failure: 'balance', raw: 'HTTP 402 · insufficient_balance · balance=0',
    reason: 'API 引擎余额不足。服务商返回余额为 0，未提供恢复时间。充值后可解除限制并重试。' },
  { id: 'T-107', title: '缩短图片加载等待时间', spaceId: 'mac', failure: 'network', raw: 'ETIMEDOUT · 30s',
    reason: 'API 引擎连接超时，已停止请求。请检查网络和 Base URL 后重试。' },
  { id: 'T-109', title: '优化相册空状态', spaceId: 'mac', failure: 'configuration', raw: '',
    reason: 'API 引擎缺少 API Key 或模型，尚未发送请求。请先补全配置。' },
] as const

const apiRunName = (failure: string) => failure === 'rate' ? 'DeepSeek 编程' : failure === 'balance' ? '智谱开发' : 'OpenAI 主力'
export const apiResetAt = now + 20 * 60_000
for (const item of apiStops) {
  const limited = item.failure === 'rate' || item.failure === 'balance'
  tasks.push({
    id: item.id, title: item.title, projectId: 'cc', kind: 'dev', state: 'parked', engineKey: 'api',
    instanceId: item.failure === 'rate' ? 'api:2' : item.failure === 'balance' ? 'api:4' : 'api:1',
    instanceName: apiRunName(item.failure), engineFailure: item.failure, parkedReason: item.reason, botId: 'cc-dev-2', botPinned: true,
    queueWait: limited ? 'quota' : undefined, quotaTarget: limited ? { instanceId: item.failure === 'rate' ? 'api:2' : 'api:4', spaceId: item.spaceId, name: 'API 引擎' } : undefined,
    branch: 'cadora/' + item.id, targetBranch: 'dev', pushed: false, updatedAt: min(10),
    criteria: [], deps: [], flags: [], reworkCount: 0,
  })
}

export const runs: Run[] = [
  ...apiStops.filter(item => item.raw).map((item): Run => ({
    id: 'R-' + item.id.slice(2), taskId: item.id, kind: 'dev', botId: 'cc-dev-2', spaceId: item.spaceId,
    // Like the server, a run records the instance's engine account; the page shows the instance name.
    engine: item.failure === 'rate' ? 'API 引擎#2' : item.failure === 'balance' ? 'API 引擎#4' : 'API 引擎#1', state: 'failed', startedAt: min(11), endedAt: min(10), summary: item.reason, minutes: 1,
  })),
  { id: 'R-100', taskId: 'T-15', kind: 'dev', botId: 'cc-dev-2', spaceId: 'mac', engine: 'API 引擎#1', state: 'succeeded',
    startedAt: min(128), endedAt: min(120), summary: '模型 API 已完成换装逻辑，提交 8b3e0ad 已推送到 cadora/T-15。', minutes: 8,
    usage: { input: 24600, output: 3200, cached: 14760, cacheWrite: 0, model: 'gpt-5', cost: 0.06, costSource: 'engine', known: true } },
  { id: 'R-193-dev', taskId: 'T-193', kind: 'dev', botId: 'cad-dev', spaceId: 'vps-a', engine: 'Codex', state: 'succeeded', startedAt: min(30), endedAt: min(14), minutes: 16,
    summary: '已调整标签顺序，补充分组展开的回归测试。', usage: { known: true, input: 906312, cached: 865280, output: 3588, cacheWrite: 0, cost: 0 } },
  { id: 'R-193-qa', taskId: 'T-193', kind: 'verify', botId: 'cad-qa', spaceId: 'vps-a', engine: 'Playwright', state: 'succeeded', startedAt: min(13), endedAt: min(9), minutes: 4, summary: '4 项检查全部通过' },
  { id: 'R-193-merge', taskId: 'T-193', kind: 'integrate', botId: 'cad-dev', spaceId: 'vps-a', engine: 'Git', state: 'succeeded', startedAt: min(9), endedAt: min(8), minutes: 1, summary: '已将 cadora/T-193 合并到 dev。知识页在 1280 和 1440 宽度下均通过验收。' },
  { id: 'R-48-dev', taskId: 'T-48', kind: 'dev', botId: 'cad-dev', spaceId: 'vps-a', engine: 'Codex', state: 'running', startedAt: min(7), minutes: 7, summary: '已完成标签筛选，正在修复切换项目后筛选条件未清空的问题。' },
  { id: 'R-90', taskId: 'T-21', kind: 'dev', botId: 'cc-dev-1', spaceId: 'vps-a', engine: 'Codex', state: 'succeeded', startedAt: hr(3), endedAt: hr(2.6), summary: '改了 3 个文件：头像组件、签到页、占位逻辑', minutes: 24, usage: { input: 1_240_000, output: 18_400, cached: 1_050_000, cacheWrite: 0, model: 'gpt-5.3-codex', cost: 0.77, costSource: 'price', known: true } },
  { id: 'R-91', taskId: 'T-21', kind: 'verify', botId: 'cc-verify-1', spaceId: 'mac', engine: '脚本 + Playwright', state: 'failed', startedAt: hr(2.5), endedAt: hr(2.4), summary: 'C3 失败：375px 下头像遮挡签到按钮', minutes: 6 },
  { id: 'R-92', taskId: 'T-21', kind: 'dev', botId: 'cc-dev-1', spaceId: 'vps-a', engine: 'Codex', state: 'succeeded', startedAt: hr(1.5), endedAt: hr(1.2), summary: '按失败报告调整头像尺寸', minutes: 11, usage: { input: 420_000, output: 6_100, cached: 380_000, cacheWrite: 0, model: 'gpt-5.3-codex', cost: 0.22, costSource: 'price', known: true } },
  { id: 'R-93', taskId: 'T-21', kind: 'verify', botId: 'cc-verify-1', spaceId: 'mac', engine: '脚本 + Playwright', state: 'succeeded', startedAt: min(20), endedAt: min(12), summary: '12 项通过，1 项基线失败', minutes: 8, cost: 0 },
  { id: 'R-95', taskId: 'T-19', kind: 'dev', botId: 'cc-dev-2', spaceId: 'mac', engine: 'Claude Code', state: 'running', startedAt: min(6), summary: '正在给换装请求加超时和缓存', minutes: 6 },
  { id: 'R-96', taskId: 'T-20', kind: 'verify', botId: 'cc-verify-1', spaceId: 'mac', engine: '脚本 + Playwright', state: 'running', startedAt: min(3), summary: '跑到第 7/9 项检查', minutes: 3 },
  { id: 'R-88', taskId: 'T-18', kind: 'dev', botId: 'cc-dev-1', spaceId: 'vps-a', engine: 'Codex', state: 'suspended', startedAt: min(42), endedAt: min(40), summary: '连续 2 次运行不足 3 分钟且无提交，Codex 本地暂停 1 小时', minutes: 2, usage: { input: 0, output: 0, cached: 0, cacheWrite: 0, cost: 0, known: false } },
]

export const codexPause = {
  localPause: true, until: now + 20 * 60_000,
  limitReason: '连续 2 次运行在 3 分钟内失败，均无提交。按本地规则暂停 1 小时，详见 R-88 日志。',
}

export const spaces: Space[] = [
  {
    id: 'vps-a', name: 'VPS-A', state: 'online', lastSeen: min(0), labels: ['linux', 'arm64'], slots: 3, slotsUsed: 1,
    resources: {
      memoryBytes: 9_200_000_000, diskBytes: 2_282_000_000,
      largest: [
        { path: 'work/R-88', bytes: 790_000_000 },
        { path: 'work/R-91', bytes: 620_000_000 },
        { path: 'work/R-86', bytes: 460_000_000 },
        { path: 'repos/closet-companion-mobile-client-android.git', bytes: 310_000_000 },
        { path: 'repos/ael.git', bytes: 102_000_000 },
      ],
    },
    cpu: '4 核', memory: '24 GB', workBytes: 1_870_000_000, repoBytes: 412_000_000,
    engines: [
      { name: 'Codex', state: 'limited', ...codexPause, limitReason: codexPause.limitReason + '只暂停 码头，同引擎其他 bot 照常派工', limitBot: 'cc-dev-1', limitBotName: '码头', probeAt: now + 40_000, probeNote: '14:02 探测仍失败' },
      { name: 'cage', state: 'ok', resets: [{ id: 1, user: 'me', at: hr(5) }] },
      { name: 'Claude Code', state: 'ok' },
      { name: 'OpenCode', state: 'ok' },
      { instanceId: 'api:2', name: 'API 引擎', state: 'limited', limitReason: apiStops[0].reason, until: apiResetAt, limitReset: true },
    ],
    projects: ['cc', 'ael', 'cadora'],
  },
  {
    id: 'mac', name: 'Mac', state: 'online', lastSeen: min(0), labels: ['macos', 'local-model', 'browser'], slots: 2, slotsUsed: 2,
    resources: { memoryBytes: null, diskBytes: 736_000_000, largest: null },
    cpu: 'M2 Pro', memory: '32 GB', workBytes: 640_000_000, repoBytes: 96_000_000,
    engines: [
      { name: 'Claude Code', state: 'ok' },
      { name: 'Gemini', state: 'missing' },
      { instanceId: 'api:4', name: 'API 引擎', state: 'limited', limitReason: apiStops[2].reason },
    ],
    projects: ['cc', 'cadora'],
  },
  {
    id: 'vps-b', name: 'VPS-B', state: 'offline', lastSeen: hr(50), labels: ['linux', 'x64'], slots: 1, slotsUsed: 0,
    cpu: '1 核', memory: '1 GB', workBytes: 0, repoBytes: 25_000_000,
    engines: [{ name: 'Codex', state: 'ok' }],
    projects: [],
  },
]

export const inbox: InboxItem[] = [
  { id: 'decision:T-49', kind: 'decision', projectId: 'cadora', taskId: 'T-49', title: 'T-49 已达运行上限', detail: '查看任务后决定是否继续运行', at: min(1), actions: [{ id: 'view', label: '查看任务' }] },
  {
    id: 'knowledge:KP-21', kind: 'knowledge', projectId: 'cc', proposalId: 'KP-21', title: 'PM提议新规则：不要用系统弹窗',
    detail: '你说以后都不要用系统弹窗，写成规则后每次派工都会带上', at: min(40),
    actions: [{ id: 'reject', label: '不要' }, { id: 'view', label: '看内容' }, { id: 'approve', label: '写入', primary: true }],
  },
  {
    id: 'prototype:T-22', kind: 'prototype', projectId: 'cc', taskId: 'T-22', prototypeId: 'P-9', title: 'T-22 收藏功能原型（第 2 版）',
    detail: '阿绘 按你的意见把收藏入口改成了长按菜单', at: min(18),
    actions: [{ id: 'view', label: '查看原型' }, { id: 'approve', label: '通过', primary: true }],
  },
  {
    id: 'merge:T-21', kind: 'merge', projectId: 'cc', taskId: 'T-21', title: 'T-21 签到页头像不显示',
    detail: '12 项检查通过 · 1 项基线失败（与本次无关）', at: min(12),
    actions: [{ id: 'view', label: '看证据' }, { id: 'merge', label: '合并', primary: true }],
  },
  {
    id: 'decision:D-7', kind: 'decision', projectId: 'cc', taskId: 'T-16', title: 'T-16 已打回 3 次',
    detail: 'PM 推荐：先做一次调研，确认 ComfyUI 的超时机制', at: hr(2),
    actions: [{ id: 'cancel', label: '取消任务' }, { id: 'skip', label: '跳过这一步' }, { id: 'spike', label: '先调研', primary: true }],
  },
  {
    id: 'quota:vps-a:Codex', quotaTarget: { spaceId: 'vps-a', name: 'Codex', localPause: true }, kind: 'quota', affectedTasks: tasks.filter(t => t.id === 'T-18'), title: 'VPS-A 上 Codex 本地暂停',
    detail: '连续 2 次快速失败，暂停 1 小时，可在任务详情改派', at: min(40),
    actions: [{ id: 'ok', label: '等它恢复', primary: true }],
  },
  {
    id: 'space:vps-b', kind: 'space', title: 'VPS-B 离线 2 天',
    detail: '没有分配给任何项目，不影响任务', at: hr(50),
    actions: [{ id: 'disable', label: '停用' }, { id: 'ok', label: '知道了', primary: true }],
  },
  {
    id: 'debt:cc', kind: 'debt', projectId: 'cc', taskId: 'T-20', title: '2 条欠账',
    detail: 'T-20 的 C2 没有验收脚本；T-15 的设计规范没写回', at: hr(1),
    actions: [{ id: 'later', label: '稍后' }, { id: 'assign', label: '派给 bot 补上', primary: true }],
  },
]

function favoriteDesign(conversationId: string, at: number): Message {
  return { id: conversationId + '-design', conversationId, author: 'bot:cad-design', at, kind: 'prototype', taskId: 'T-248',
      prototypeId: 'P-cad-favorites', version: 2, state: 'draft', branch: 'cadora/T-248', commitSha: '9f3b2c41d8e6',
      site: true, screenshots: designShots(2), note: '收藏入口位于长按菜单，取消收藏后 5 秒内可以撤销。' }
}

function reviewMessages(conversationId: string): Message[] {
  return [
    { id: conversationId + '-report', conversationId, author: 'bot:cad-dev', at: min(conversationId.startsWith('group:') ? 0.006 : 1.69),
      kind: 'investigation', taskId: investigation.id, title: investigation.title,
      report: { conclusion: investigation.conclusion, evidence_level: 'code',
        evidence: [{ file: 'web/src/pages/group.tsx', note: '现象复现：切换项目时可稳定复现旧标签残留' }] },
      routed: { tasks: ['T-247'], decisions: [], memories: [] } },
    { id: conversationId + '-commit', conversationId, author: 'bot:cad-dev', at: min(1.6), kind: 'result', phase: 'result', taskId: 'T-48',
      headline: '已提交标签筛选的修改。', commit: { count: 2, branch: 'cadora/T-48', sha: 'af04c12',
        ...(conversationId === 'group:cadora' && {
          verifierId: 'cad-qa', verifierLabel: '验收-1', cleanup: { directories: 1, releasedMB: 1095.5 },
        }),
        files: [
        { path: 'web/src/pages/group.tsx', added: 12, deleted: 4 }, { path: 'web/src/router.tsx', added: 6, deleted: 1 },
      ] } },
  ]
}

const knowledgeChecks = [
  '首次打开 PC 知识页，标签顺序与移动端一致',
  '每组默认最多显示 3 条，超出时显示“查看全部”',
  '点击“查看全部”后展开组内所有条目',
  '顶部标题保持单行，没有重复副标题',
].map((description, i) => ({ no: i + 1, id: 'C' + (i + 1), description, passed: true, status: 'pass', reason: '' }))

const dispatchMinutes: Record<string, number> = { 'T-92': 12, 'T-108': 8, 'T-119': 6 }

const quotaReminder = inbox.find(item => item.kind === 'quota')!
const pausedRun = runs.find(run => run.state === 'suspended' && run.taskId === quotaReminder.affectedTasks?.[0]?.id)!

export const messages: Message[] = [
  { id: 'cad-offline', conversationId: 'pm:cadora', author: 'system', at: min(17), kind: 'event', text: 'T-50 的执行空间已离线' },
  { id: 'cad-p-stuck', conversationId: 'pm:cadora', author: 'pm', at: min(16), kind: 'text', taskId: 'T-50', text: '我没找到能接手 T-50 的在线空间。' },
  {
    id: 'cad-p-card', conversationId: 'pm:cadora', author: 'pm', at: min(16), kind: 'decision', decisionId: 'D-50', taskId: 'T-50',
    question: 'T-50 接下来怎么安排？', resolved: true, chosen: 'first',
    options: [{ id: 'first', detail: '', label: '我去接通或分配空间', recommended: true }, { id: 'second', detail: '', label: '先暂停这项任务' }],
  },
  { id: 'cad-p-recovered', conversationId: 'pm:cadora', author: 'pm', at: min(14), kind: 'text', taskId: 'T-50', text: '我已重新启动 T-50。' },
  { id: 'cad-p1', conversationId: 'pm:cadora', author: 'pm', at: min(8), kind: 'event', text: '我把 T-50 合并到了 dev。' },
  { id: 'cad-rule', conversationId: 'pm:cadora', author: 'pm', at: min(7), kind: 'event', text: '我把任务规则模板写入了仓库。' },
  { id: 'cad-batch', conversationId: 'group:cadora', author: 'pm', at: min(9), kind: 'dispatch_batch', items: [
    { taskId: 'T-49', title: '任务详情加跳过设计', to: 'cad-ops', reassignedTo: 'cad-dev', note: '', criteria: 3 },
    { taskId: 'T-50', title: '写入任务规则模板', to: 'cad-dev', note: '', criteria: 0 },
  ] },
  { id: 'cad-g1', conversationId: 'group:cadora', author: 'pm', at: min(8), kind: 'text', taskId: 'T-50', text: '我把任务规则模板合并到了 dev。' },
  { id: 'cad-dispatch', conversationId: 'group:cadora', author: 'pm', at: min(8), kind: 'dispatch', to: 'cad-dev', taskId: 'T-48', title: '任务卡片与详情显示标签并筛选', note: '在看板和任务详情中显示任务标签，点击标签可以筛选任务。请覆盖手机和桌面布局，并验证切换项目后筛选条件不会串到其他项目。', criteria: 1 },
  { id: 'cad-start', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(7), kind: 'event', text: '我开始在 oracle-vps 上处理 T-48。' },
  { id: 'cad-g2', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(7), kind: 'text', taskId: 'T-48', text: '我给任务卡片和详情加了标签，正在验证筛选结果。' },
  { id: 'cad-g3', live: true, reassignedTo: 'cad-dev', conversationId: 'group:cadora', author: 'pm', at: min(6), kind: 'dispatch', to: 'cad-ops', taskId: 'T-49', title: '添加跳过设计逻辑', rework: true, failure: '未通过（测试异常）', note: '任务第 2 次打回，已附上上次的失败报告。开发进程返回 exit status 1，请检查冲突文件并修复 internal/api/queue_test.go 中的测试用例。', criteria: dispatchCriteria.length, checklist: dispatchCriteria },
  { id: 'cad-g4', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(6), kind: 'event', taskId: 'T-49', text: '我在准备 T-49 的开发环境。' },
  { id: 'cad-g5', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(5), kind: 'text', taskId: 'T-49', retry: { attempt: 2, total: 3, failure: '单元测试失败 (Exit status 1)', output: retryOutput }, text: 'internal/api/queue_test.go 与 dev 分支的最新代码冲突。正在更新跳过设计的断言，准备第 3 次修复。' },
  { id: 'cad-g-refs', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(3), kind: 'text', taskId: 'T-48', text: '@QA Bot T-48 我改完了，提交在 3f9c2ab，PR #212 已开好；T-49 的断言修复等 @DevOps Bot 加完运行次数再接着跑。' },
  { id: 'cad-design-approved', conversationId: 'group:cadora', author: 'bot:cad-design', at: min(2.8), kind: 'prototype',
    taskId: 'T-245', prototypeId: 'P-cad-favorites-empty', version: 1, state: 'approved', branch: 'cadora/T-245', commitSha: 'b56ea120a4',
    handoffBotId: 'cad-dev', review: '已通过。收藏夹为空时可返回聊天，有收藏时可直接跳回原消息。',
    note: '已完成收藏夹列表和空状态设计。', screenshots: designShots(1).slice(2, 6), site: true },
  { id: 'cad-quota-released', conversationId: 'group:cadora', author: 'pm', at: min(2.4), kind: 'text', taskId: 'T-48',
    text: '额度已恢复，Codex Bot 已恢复派工。', quota: {
      reminderId: 'quota:cadora:cad-dev', target: { spaceId: 'vps-a', name: 'Codex', localPause: true }, botId: 'cad-dev',
      taskIds: ['T-48'], runId: 'R-48-dev', reason: '本地暂停已到期', released: { at: min(2.4), manual: false, requeued: ['T-48'] },
    } },
  { id: 'cad-assign', estimatedMinutes: 7, conversationId: 'group:cadora', author: 'pm', at: min(1.7), kind: 'dispatch', to: 'cad-dev', taskId: 'T-119', title: '调整知识页的标签顺序', note: '两端的标签顺序要一致。', criteria: 3 },
  ...reviewMessages('group:cadora'),
  { id: 'cad-kp', conversationId: 'group:cadora', author: 'pm', at: min(1.55), kind: 'text', text: '我把空间清理规则整理成了 KP-12，请你审阅。', detail: '- **清理范围**：只处理已合并任务的工作目录。\n- **日志记录**：我会保留任务号、路径和 `git worktree` 的清理结果。' },
  favoriteDesign('group:cadora', min(1.52)),
  { id: 'cad-user', conversationId: 'group:cadora', author: 'user', at: min(1.5), kind: 'text', text: '先验收 T-48 吧。' },
  { id: 'cad-wait', conversationId: 'group:cadora', author: 'user', at: min(1.45), kind: 'text', text: 'T-49 等我调整运行次数。' },
  { id: 'cad-acc-fail', conversationId: 'group:cadora', author: 'bot:cad-qa', at: min(1.4), kind: 'result', taskId: 'T-193', phase: 'result',
    outcome: 'fail', headline: '知识页的分组未按要求折叠。', evidence: [
      { kind: 'screenshot', label: '预期 · 默认显示 3 条', artifactId: 'knowledge-expected' },
      { kind: 'screenshot', label: '实际 · 直接显示 5 条', artifactId: 'knowledge-actual' },
    ],
    acceptanceResult: { runId: 'R-193-first', state: 'failed', summary: '1 项检查未通过，3 项通过', elapsedSec: 54,
      reworkCount: 1, botId: 'cad-dev', botName: 'Codex Bot',
      items: knowledgeChecks.map(item => item.no === 2 ? { ...item, passed: false, status: 'fail', reason: '页面直接显示了 5 条，缺少“查看全部”入口' } : item) } },
  { id: 'cad-fix', conversationId: 'group:cadora', author: 'bot:cad-dev', to: 'cad-qa', at: min(1.2), kind: 'text', text: '我修好了 T-193 的分组折叠，请再验收一次。' },
  { id: 'cad-acc-pass', conversationId: 'group:cadora', author: 'bot:cad-qa', at: min(0.9), kind: 'result', taskId: 'T-193', phase: 'result',
    outcome: 'pass', headline: 'T-193 已通过验收。',
    acceptanceResult: { runId: 'R-193-qa', state: 'passed', summary: '4 项检查全部通过', elapsedSec: 42,
      autoMerge: true, mergeSha: '39ef058def3d6bf77ad38948cd3328e7b45b45dc', targetBranch: 'dev', items: knowledgeChecks } },
  { id: 'cad-review', conversationId: 'group:cadora', author: 'bot:cad-dev', to: 'cad-qa', at: min(0.5), kind: 'text', text: '我改好了 T-247 的标签筛选，请开始验收。' },
  { id: 'cad-check', conversationId: 'group:cadora', author: 'bot:cad-qa', at: min(0.3), kind: 'result', taskId: 'T-247', phase: 'progress',
    headline: '正在验收 T-247。', acceptanceResult: { state: 'running', runId: 'R-247', current: 2, total: 4, spaceName: 'oracle-vps', summary: '运行 C1–C4 自动化测试及截图比对' } },
  { id: 'cad-p-clean', conversationId: 'pm:cadora', author: 'pm', system: true, at: min(6.5), kind: 'text', text: '我清理了 T-50 的构建缓存，释放了 75497472 字节空间。' },
  { id: 'cad-team', conversationId: 'group:cadora', author: 'bot:cad-design', at: min(0.2), kind: 'text', text: '我更新了大家的头像，请一起看看。\n\n@PM Bot@Codex Bot@QA Bot@设计@DevOps Bot' },
  { id: 'cad-running', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.15), kind: 'result', taskId: 'T-48', phase: 'progress',
    headline: '正在给任务详情加标签筛选。', development: { state: 'running', startedAt: min(7), runtime: 'Codex @ oracle-vps', attempt: 2 } },
  { id: 'cad-submitted', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.1), kind: 'result', taskId: 'T-247', phase: 'result',
    headline: '已提交切换项目时清空标签筛选的修改。', commit: { count: 4, branch: 'cadora/T-247', sha: 'c6d148e', verifierId: 'cad-qa', verifierLabel: '验收-1',
      cleanup: { directories: 1, releasedMB: 1095.5 }, files: [
        { path: 'web/src/pages/group.tsx', added: 12, deleted: 4 },
        { path: 'web/src/router.tsx', added: 6, deleted: 1 },
        { path: 'web/src/store/ui.ts', added: 3, deleted: 7 },
        { path: 'web/e2e/project-label-filter.spec.ts', added: 36, deleted: 0 },
      ] } },
  { id: 'cad-stopped', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.05), kind: 'result', taskId: 'T-49', phase: 'result', outcome: 'fail',
    headline: "web-typecheck 报错：Property 'tags' does not exist on type 'TaskItem'（已自动补推 1 次仍未通过，任务暂留进行中）",
    detail: "web/src/pages/group.tsx · TS2339: Property 'tags' does not exist on type 'TaskItem'.\nweb-typecheck 退出码 2",
    development: { state: 'stopped', reason: '完成前类型检查未通过', canSubmit: true } },
  { id: 'cad-queue', conversationId: 'group:cadora', author: 'pm', at: min(0.1), kind: 'dispatch_batch',
    items: tasks.filter(task => task.projectId === 'cadora' && task.state === 'ready').map(task => ({
      taskId: task.id, title: task.title, to: task.botId ?? '', note: '', criteria: task.criteria.length,
      estimatedMinutes: dispatchMinutes[task.id],
    })) },
  { id: 'cad-handoff', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.16), kind: 'text', text: 'T-48 我改好了，@QA Bot 帮我验收一下。' },
  { id: 'cad-merged', conversationId: 'group:cadora', author: 'pm', at: min(0.12), kind: 'text', text: `我把 ${knowledgeTask.id} 合并到 ${knowledgeTask.targetBranch} 了（${knowledgeTask.commitSha?.slice(0, 7)}）。` },
  { id: 'cad-summary', conversationId: 'group:cadora', author: 'pm', at: min(0.08), kind: 'text',
    text: '我同步一下收尾进度：\n\n- 已合并：T-193 知识页标签顺序与分组限高\n- 已交验：T-48 Codex Bot 完成了任务标签筛选\n- 等你确认：KP-12《空间资源清理：归属、边界与日志》' },
  {
    id: 'cad-g-progress-done', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.15), kind: 'progress', done: true,
    steps: [
      { label: '定位群聊筛选状态', state: 'done' },
      { label: '核对项目切换清理逻辑', state: 'done' },
      { label: '补充 390px 与 1280px 截图', state: 'done' },
      { label: '整理提交说明', state: 'done' },
    ],
  },
  { id: 'cad-g-reply', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.12), kind: 'text', text: '我已核对完项目切换后的筛选清理逻辑，@阿绘 思考态头像动画消失的问题我也在同步排查。' },
  {
    id: 'cad-g-progress', conversationId: 'group:cadora', author: 'bot:cad-design', at: min(0.05), kind: 'progress', done: false,
    steps: [
      { label: '复现思考态头像样式', state: 'done' },
      { label: '调查头像动画消失', state: 'active' },
      { label: '验证 390px 手机端单行截断', state: 'todo' },
      { label: '标注流光周期与头像动效幅度', state: 'todo' },
    ],
  },
  {
    id: 'cad-merge-confirmation', conversationId: 'group:cadora', author: 'pm', at: min(0.045),
    kind: 'result', taskId: modelPickerTask.id, phase: 'result', outcome: 'pass',
    unverified: modelPickerReport.unverified, acceptanceResult: modelPickerReport,
    taskTitle: modelPickerTask.title,
    unverifiedMerge: {
      runId: modelPickerReport.runId,
      totalChecks: modelPickerReport.total,
      passedChecks: modelPickerReport.items.filter(item => item.status === 'pass').length,
      unverifiedCriteria: modelPickerTask.criteria.filter(c => c.status === 'unverified').map(c => ({ id: c.id, description: c.text })),
      branch: modelPickerTask.branch,
      state: 'pending',
    },
    headline: `${modelPickerTask.title} 存在未覆盖的验收项，已暂缓自动合并`,
    detail: '检查通过，部分验收标准未验证',
    evidence: [{ kind: 'checks', label: '检查结果' }],
    actions: [{ id: 'back', label: '打回' }, { id: 'merge', label: '合并', primary: true }],
  },
  { id: 'cad-group-decision', conversationId: 'group:cadora', author: 'pm', at: min(0.06), kind: 'decision', decisionId: 'D-49-group', taskId: 'T-49',
    question: 'T-49 已达运行上限，接下来怎么处理？', context: '队列测试仍未通过，当前分支和运行记录已保留。',
    options: [
      { id: 'pause', label: '暂停排查', detail: '先核对队列测试的失败原因', recommended: true },
      { id: 'retry', label: '增加一次运行机会', detail: '由原开发 Bot 继续修复' },
    ] },
  {
    id: 'cad-update-anomaly', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.04),
    level: 'abnormal', statusSummary: '外部推送触发重跑', taskId: 'T-48', text: '检测到流程外推送 dev（22c7275），已自动触发 T-48 重跑检查',
  },
  {
    id: 'cad-update-merged', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.03),
    level: 'milestone', statusSummary: '合并成功', taskId: 'T-193', text: '我把 T-193 合并到 dev 了（39ef058）',
  },
  {
    id: 'cad-update-retry', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.025),
    level: 'process', statusSummary: '自动合并重试', taskId: 'T-50',
    text: '首次推送被拒（远端 cadora/T-50 有新提交），已自动拉取并发起第 2 次合并',
    detail: 'git push: exit status 1\nTo github.com/you/cadora\n ! [rejected] HEAD -> cadora/T-50 (fetch first)\nerror: failed to push some refs to github.com/you/cadora',
  },
  {
    id: 'cad-update-cleanup', conversationId: 'group:cadora', author: 'bot:cad-ops', kind: 'text', system: true, at: min(0.02),
    level: 'process', statusSummary: '清理工作目录 2201170739字节',
    text: '我清理了 8 个工作目录、1 个临时分支，释放了 2201170739 字节空间。',
  },
  {
    id: 'cad-update-legacy', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.015),
    taskId: 'T-50', text: '规则已写入：.cadora/rules/inbox-reminder-additive.md',
  },
  {
    id: 'cad-update-knowledge', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.01),
    level: 'milestone', statusSummary: '知识写入成功', taskId: 'T-50', text: 'T-50 知识已写入仓库并成功合并到 dev（a638b4a）',
  },
  { id: 'cad-plan-ready', conversationId: 'group:cadora', author: 'bot:cad-plan', at: min(0.003), kind: 'result',
    taskId: 'T-60', phase: 'result', outcome: 'info', headline: '方案 v2 已完成，待确认', detail: favoritesPlanSummary },
  { id: 'cad-p2', conversationId: 'pm:cadora', author: 'pm', at: min(6), kind: 'text', text: '我查了另外两项任务。\n\n1. T-49 已跑满 11 次，队列测试仍未通过。我会等你调整运行上限。\n2. T-48 正在验收，QA Bot 在检查切换项目后能否清空筛选条件。' },
  { id: 'cad-p3', conversationId: 'pm:cadora', author: 'user', at: min(2), kind: 'text', text: '先验收标签筛选，其他任务按顺序来。' },
  favoriteDesign('pm:cadora', min(1.71)),
  ...reviewMessages('pm:cadora'),
  { id: 'cad-p4', conversationId: 'pm:cadora', author: 'pm', at: min(1), kind: 'text', text: '我会跟进 T-48，也请你看一下清理规则提案 KP-12。' },
  {
    id: 'cad-progress-done', conversationId: 'pm:cadora', author: 'pm', at: min(0.16), kind: 'progress', done: true,
    steps: [
      { label: '理解你的需求', state: 'done' },
      { label: '查看任务和约束', state: 'done' },
      { label: '拆解任务、写验收标准', state: 'done' },
      { label: '派工', state: 'done' },
      { label: '写回复', state: 'done' },
    ],
  },
  { id: 'cad-p5', conversationId: 'pm:cadora', author: 'pm', at: min(0.12), kind: 'text', text: '我已按刚才的草案建好两个任务并派发下去，后续进展会同步在这里。' },
  { id: 'cad-p6', conversationId: 'pm:cadora', author: 'user', at: min(0.08), kind: 'text', text: '刚才发现 bot 思考时头像动画消失了，帮我查一下原因。' },
  {
    id: 'cad-progress', conversationId: 'pm:cadora', author: 'pm', at: min(0.04), kind: 'progress', done: false,
    steps: [
      { label: '读取头像组件与动效样式', state: 'done' },
      { label: '调查头像动画消失', state: 'active' },
      { label: '核对减少动态效果分支', state: 'todo' },
      { label: '整理修复方案', state: 'todo' },
    ],
  },
  {
    id: 'cad-built', conversationId: 'pm:cadora', author: 'pm', at: min(0.2), kind: 'decision', decisionId: 'D-built',
    question: '按这个草案建 2 个任务吗？', resolved: true, chosen: 'create',
    options: [{ id: 'create', label: '按这个建', detail: '' }],
    createdTasks: [{ id: 'T-48', assignee: 'Codex Bot' }, { id: 'T-49', assignee: 'Codex Bot' }],
  },
  {
    id: 'cad-limit', conversationId: 'pm:cadora', author: 'pm', at: min(0.3), kind: 'decision', decisionId: 'D-limit', taskId: 'T-49',
    question: '任务已达运行上限，怎么处理？',
    context: '我已运行 11 次，队列测试仍未通过。你可以加一次运行机会，或先暂停排查。',
    options: [
      { id: 'pause', label: '暂停任务，先排查', detail: '保留当前分支和运行记录', recommended: true },
      { id: 'retry', label: '增加一次运行机会', detail: '' },
    ],
  },
  {
    id: 'cad-draft', conversationId: 'pm:cadora', author: 'pm', at: min(0.4), kind: 'decision', decisionId: 'D-draft',
    question: '按这个草案建 2 个任务吗？',
    draft: {
      summary: '我把这次改动拆成两条：后端整理开发提交结果，前端按效果图展示进度、提交记录和停住的原因。',
      tasks: [
        { title: '后端：结构化开发提交、清理与停住结果字段', assignee: 'Codex Bot',
          criteria: ['提交记录包含分支和短 SHA。', '文件列表逐项显示增删行数。', '任务停住时返回原因和恢复条件。'] },
        { title: '前端：实现开发进度行、提交卡与停住卡组件', assignee: 'DevOps Bot',
          criteria: ['进行中显示当前步骤。', '点击提交卡可展开文件列表。', '停住卡在手机上完整显示原因。'] },
      ],
    },
    options: [{ id: 'create', label: '按这个建', detail: '', recommended: true }, { id: 'revise', label: '我再改改', detail: '' }],
  },
  // companion-chat · PM
  { id: 'm1', conversationId: 'pm:cc', author: 'user', at: hr(3.2), kind: 'text', text: '签到页头像不显示了' },
  { id: 'm2', conversationId: 'pm:cc', author: 'pm', at: hr(3.1), kind: 'text', text: '收到。我建了 T-21，验收标准写了 3 条（含 375px 宽度不遮挡按钮），派给码头。' },
  { id: 'm3', conversationId: 'pm:cc', author: 'user', at: hr(1), kind: 'text', text: '再加个收藏功能吧，聊天里的消息能收藏，有个收藏夹页面' },
  { id: 'm4', conversationId: 'pm:cc', author: 'pm', at: hr(0.95), kind: 'text', text: '这个有新页面和新交互，我先让阿绘 出原型，你确认后再拆开发。收藏 API（T-23）会等原型通过后开工。' },
  {
    id: 'm5', conversationId: 'pm:cc', author: 'bot:cc-design-1', at: min(18), kind: 'prototype', taskId: 'T-22', prototypeId: 'P-9', version: 2,
    note: '按你的意见：收藏入口改成长按菜单；收藏夹按时间倒序，空状态带返回入口。', state: 'draft',
  },
  {
    id: 'm6', conversationId: 'pm:cc', author: 'pm', at: min(12), kind: 'result', taskId: 'T-21', phase: 'result', outcome: 'pass',
    headline: 'T-21 签到页头像已修好，等你合并',
    detail: '12 项检查通过，1 项基线失败（登录页的老问题，与本次无关）。改动集中在 src/components/checkin/avatar-fallback-placeholder-with-initials.tsx 和签到页布局；窄屏下头像缩到 56px，签到按钮下移 8px，加载失败时显示首字母占位。预览环境已部署，截图覆盖 375 与 414 两个宽度。',
    evidence: [{ kind: 'screenshot', label: '375px 截图' }, { kind: 'checks', label: '检查结果' }, { kind: 'link', label: '预览' }],
    actions: [{ id: 'back', label: '打回' }, { id: 'merge', label: '合并', primary: true }],
  },
  {
    id: 'm7', conversationId: 'pm:cc', author: 'pm', at: min(10), kind: 'decision', decisionId: 'D-7', taskId: 'T-16',
    question: 'T-16 照片生成队列已经打回 3 次，每次都卡在 ComfyUI 超时上。怎么处理？',
    options: [
      { id: 'spike', label: '先做一次调研', detail: '限 30 分钟，搞清 ComfyUI 的超时和取消机制，再定方案', recommended: true },
      { id: 'skip', label: '跳过这一步', detail: '跳过验收，等待你合并' },
      { id: 'continue', label: '继续让码头 修', detail: '再给 2 次机会' },
      { id: 'cancel', label: '取消任务', detail: '先不管这个问题' },
    ],
  },
  // companion-chat · group: PM dispatches by @mention, bots reply in the group
  { id: 'g1', conversationId: 'group:cc', author: 'pm', at: hr(3.1), kind: 'dispatch', to: 'cc-dev-1', taskId: 'T-21', title: '签到页头像不显示', note: '你说签到页头像不显示了。先复现，再修；375px 下头像不能挡住签到按钮。', criteria: 3 },
  { id: 'g2', conversationId: 'group:cc', author: 'bot:cc-dev-1', at: hr(3.05), kind: 'text', to: 'pm', taskId: 'T-21', text: '收到，先在 VPS-A 上复现。' },
  { id: 'g3', conversationId: 'group:cc', author: 'bot:cc-dev-1', at: hr(2.6), kind: 'result', taskId: 'T-21', phase: 'result', outcome: 'info', headline: '已提交 3 个文件', detail: '头像组件、签到页、首字母占位逻辑 · 24 分钟' },
  { id: 'g4', conversationId: 'group:cc', author: 'pm', at: hr(2.58), kind: 'text', to: 'cc-verify-1', taskId: 'T-21', text: 'T-21 交给你验收，按验收标准 C1–C3 来。' },
  { id: 'g5', conversationId: 'group:cc', author: 'bot:cc-verify-1', at: hr(2.4), kind: 'result', taskId: 'T-21', phase: 'result', outcome: 'fail', headline: 'C3 不通过：375px 下头像遮挡签到按钮', evidence: [{ kind: 'screenshot', label: '375px 截图' }] },
  { id: 'g6', conversationId: 'group:cc', author: 'pm', at: hr(2.39), kind: 'dispatch', to: 'cc-dev-1', taskId: 'T-21', title: '签到页头像不显示', note: 'C3 没过：375px 下头像挡住了签到按钮。失败报告和截图已附上，改完再交验收。', criteria: 3, rework: true },
  { id: 'g7', conversationId: 'group:cc', author: 'bot:cc-dev-1', at: hr(1.2), kind: 'text', to: 'pm', taskId: 'T-21', text: [
      '### 改好了',
      '',
      '- 头像在窄屏下缩到 **56px**，签到按钮下移 8px',
      '- 头像加载失败时显示首字母占位，逻辑在 `avatar-fallback.tsx`',
      '',
      '本地验证：',
      '',
      '```bash',
      'pnpm --filter web exec playwright test e2e/checkin.spec.ts --project=mobile-375 --reporter=line',
      '```',
      '',
      '| 宽度 | 头像 | 按钮顶部 | 是否遮挡 |',
      '|---|--:|--:|---|',
      '| 375px | 56px | 212px | 否 |',
      '| 414px | 64px | 220px | 否 |',
    ].join('\n') },
  { id: 'g8', conversationId: 'group:cc', author: 'pm', at: min(55), kind: 'dispatch', to: 'cc-design-1', taskId: 'T-22', title: '收藏功能：消息收藏和收藏夹页面', note: '有新页面和新交互，先出可点的原型。参考设计规范里的列表和空状态。收藏入口放在消息长按菜单里，桌面端右键也要能打开同一个菜单；收藏夹页面按收藏时间倒序，每条显示原消息的发送人、所在会话和时间，点开跳回原消息并高亮两秒。空状态写清楚怎么收藏，并给一个回到聊天的按钮。取消收藏要能撤销，撤销入口保留 5 秒。原型先覆盖 375 和 1280 两个宽度。', criteria: 3 },
  { id: 'g9a', conversationId: 'group:cc', author: 'bot:cc-design-1', at: min(30), kind: 'prototype', taskId: 'T-22', prototypeId: 'P-9', version: 1, note: '第一版：收藏入口放在消息右上角的星标，收藏夹按会话分组。', state: 'rejected', branch: 'cadora/T-22-design', commitSha: '4c1e9a07b2d3', site: true, screenshots: designShots(1) },
  { id: 'g11', conversationId: 'group:cc', author: 'bot:cc-verify-1', at: min(12), kind: 'result', taskId: 'T-21', phase: 'result', outcome: 'pass', headline: 'T-21 通过：12 项通过 · 1 项基线失败', detail: '基线失败是登录页的老问题，和这次无关', actions: [{ id: 'merge', label: '合并', primary: true }], evidence: [{ kind: 'screenshot', label: '截图对比' }, { kind: 'checks', label: '检查结果' }] },
  { id: 'g12', conversationId: 'group:cc', author: 'pm', at: min(11), kind: 'text', taskId: 'T-21', text: 'T-21 验收通过，已放进你的收件箱等合并。' },
  { id: 'g13', conversationId: 'group:cc', author: 'pm', at: min(7), kind: 'dispatch', to: 'cc-dev-2', taskId: 'T-19', title: '换装接口偶发超时', note: '连续换装 20 次 P95 要低于 1.5s；本地模型不可用时 3 秒内返回可读错误。', criteria: 2 },
  { id: 'g14', conversationId: 'group:cc', author: 'bot:cc-dev-2', at: min(6), kind: 'text', to: 'pm', taskId: 'T-19', text: '开工合约：改 outfit_service.go 和 comfy_client.go，用压测脚本验证 P95。' },
  { id: 'g15', conversationId: 'group:cc', author: 'system', at: min(6), kind: 'event', text: 'T-19 开工合约已批准' },
  { id: 'g16', conversationId: 'group:cc', author: 'pm', at: min(3), kind: 'text', to: 'cc-verify-1', taskId: 'T-20', text: 'T-20 交给你验收。C2 还没有脚本，先由你判定，记一条欠账。' },
  { id: 'g17', conversationId: 'group:cc', author: 'bot:cc-verify-1', at: min(2.5), kind: 'text', to: 'pm', taskId: 'T-20', text: '收到，开始跑。' },
  { id: 'g-design-progress', conversationId: 'group:cc', author: 'bot:cc-design-1', at: min(2), kind: 'result', phase: 'progress',
    taskId: 'T-34', designVersion: 1, headline: '正在对比手机和电脑上的两种分组方案。' },
  { id: 'g10', conversationId: 'group:cc', author: 'bot:cc-design-1', at: min(1.5), kind: 'prototype', taskId: 'T-22', prototypeId: 'P-9', version: 2, note: '已完成手机和电脑端的收藏功能改版。长按消息即可收藏，收藏夹按时间倒序排列，取消收藏后 5 秒内可撤销。', state: 'draft', branch: 'cadora/T-22-design', commitSha: '9f3b2c41d8e6', site: true, screenshots: designShots(2) },
  { id: 'g-design-approved', conversationId: 'group:cc', author: 'bot:cc-design-1', at: min(1), kind: 'prototype',
    taskId: 'T-17', prototypeId: 'P-17', version: 1, state: 'approved', branch: 'cadora/T-17', commitSha: 'b56ea120a4',
    handoffBotId: 'cc-dev-1', review: '已通过。收藏夹为空时可返回聊天，有收藏时可直接跳回原消息。',
    note: '已完成收藏夹列表和空状态设计。手机端可单手返回聊天，电脑端可并排查看收藏内容和原消息。', screenshots: designShots(1).slice(2) },
  {
    id: 'g9', conversationId: 'group:cc', author: 'pm', at: now, kind: 'text',
    taskId: pausedRun.taskId, text: '额度受限，已暂停受限 Bot 的派工，额度恢复后会重新排队。',
    quota: {
      reminderId: quotaReminder.id, target: quotaReminder.quotaTarget!, botId: pausedRun.botId!,
      taskIds: quotaReminder.affectedTasks!.map(task => task.id), runId: pausedRun.id,
      reason: '连续两次运行不足 3 分钟且无提交', waitMinutes: 60,
    },
  },
  // ael · PM
  { id: 'a1', conversationId: 'pm:ael', author: 'user', at: hr(6), kind: 'text', text: 'context 输出里加上每条规范的来源文件' },
  { id: 'a2', conversationId: 'pm:ael', author: 'pm', at: hr(5), kind: 'result', taskId: 'T-4', phase: 'result', outcome: 'pass', headline: 'T-4 已合并', detail: '4 项检查通过 · 直接推送到 main' },
  { id: 'a3', conversationId: 'group:ael', author: 'system', at: hr(29), kind: 'event', text: 'T-4 已合并到 main' },
  { id: 'a4', conversationId: 'group:ael', author: 'bot:ael-dev-1', at: hr(5), kind: 'event', text: '规范来源已经补好了。' },
  { id: 'a5', conversationId: 'group:ael', author: 'bot:ael-dev-1', at: hr(4.5), kind: 'text', text: '每条规范下方都能看到文件路径。' },
  { id: 'a6', conversationId: 'group:ael', author: 'user', at: hr(4.4), kind: 'text', text: '长路径在手机上也能看全吗？' },
  { id: 'a7', conversationId: 'group:ael', author: 'bot:ael-dev-1', at: hr(4.3), kind: 'text', text: '可以，长路径会自动换行。', detail: '测试路径：.cadora/design/' + 'mobile-layout-'.repeat(14) + 'rules.md' },
  { id: 'a8', conversationId: 'group:ael', author: 'bot:ael-dev-1', at: hr(4.2), kind: 'text', text: '还检查了这几种情况：\n单个来源显示相对路径。\n多个来源按引用顺序排列。\n没有来源的旧记录保留原文。' },
  // inbox bot
  { id: 'i1', conversationId: 'inbox', author: 'inbox', at: hr(1), kind: 'text', text: '今天 companion-chat 完成 1 项、等你处理 3 项；ael 很安静。Codex 额度 14:00 恢复。' },
]

export const prototypeHtml = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#f6f5fb;--card:#fff;--fg:#1d1b2a;--muted:#6b6880;--pri:#5b4fd6;--line:#e7e5f0}
@media (prefers-color-scheme:dark){:root{--bg:#16151d;--card:#211f2b;--fg:#efeef5;--muted:#a19eb3;--pri:#8f86f0;--line:#2e2c3a}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 -apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--fg)}
header{position:sticky;top:0;background:var(--card);border-bottom:1px solid var(--line);padding:12px 16px;font-weight:600;display:flex;justify-content:space-between}
.tabs{display:flex;gap:8px;padding:12px 16px}.tab{padding:6px 12px;border-radius:999px;background:var(--card);border:1px solid var(--line);font-size:13px;cursor:pointer}
.tab.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.list{padding:0 16px 24px;display:grid;gap:10px}.item{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}
.who{font-size:12px;color:var(--muted);margin-bottom:4px}.empty{text-align:center;color:var(--muted);padding:48px 16px}
.empty button{margin-top:12px;background:var(--pri);color:#fff;border:0;border-radius:8px;padding:10px 16px;font-size:15px}
</style></head><body>
<header><span>收藏夹</span><span style="color:var(--muted);font-weight:400;font-size:13px">12 条</span></header>
<div class="tabs"><span class="tab on" onclick="show(true)">全部</span><span class="tab" onclick="show(false)">空状态预览</span></div>
<div id="list" class="list">
<div class="item"><div class="who">小澄 · 昨天 23:10</div>今天穿了新买的那条裙子，你说好看我就一直穿着啦</div>
<div class="item"><div class="who">小澄 · 12 月 7 日</div>下次去海边的话，记得提醒我带那顶草帽</div>
<div class="item"><div class="who">你 · 12 月 5 日</div>你的生日是 3 月 14 日，我记住了</div>
</div>
<div id="empty" class="empty" style="display:none">还没有收藏的消息<br>在聊天里长按一条消息就能收藏<br><button>回到聊天</button></div>
<script>function show(a){document.getElementById('list').style.display=a?'grid':'none';document.getElementById('empty').style.display=a?'none':'block';document.querySelectorAll('.tab').forEach((t,i)=>t.classList.toggle('on',a?i===0:i===1))}</script>
</body></html>`

export const knowledge: Record<string, KnowledgeView> = {
  cadora: projectKnowledge,
  cc: {
    sha: '8f3c2a1d', at: min(6), issues: [],
    docs: [
      { id: 'direction', group: 'direction', title: '方向', path: '.cadora/direction.md', status: 'current', paths: [], summary: '一个温和、不打扰的陪伴聊天应用',
        body: '## 目标\n做一个温和、不打扰的陪伴聊天应用：打开就能聊，记得用户说过的事。\n\n## 近期重点\n- 收藏和回看聊天里的重要片段\n- 手机上单手好用\n\n## 不做\n- 社交、广场、排行榜' },
      { id: 'spec/api', group: 'spec', title: '接口规范', path: '.cadora/specs/api.md', status: 'current', paths: ['server/'], summary: '接口统一返回 JSON，错误带 code 和 message',
        body: '- 接口统一返回 JSON；错误返回 `{ "error": { "code", "message" } }`\n- 时间一律用毫秒时间戳\n- 列表接口带 `cursor` 分页，不用页码' },
      { id: 'spec/commit', group: 'spec', title: '提交规范', path: '.cadora/specs/commit.md', status: 'current', paths: [], summary: '提交信息用中文，一个提交只做一件事',
        body: '- 提交信息用中文，第一行不超过 50 字\n- 一个提交只做一件事；格式化和功能改动分开提交' },
      { id: 'design/base', group: 'design', title: '基础设计规范', path: '.cadora/design/base.md', status: 'current', paths: [], summary: '主色靛蓝，卡片圆角 12px，触控区域至少 44px',
        body: '- 主色靛蓝 `#4f46e5`，强调只用主色\n- 卡片圆角 12px，不用分割线，用间距分组\n- 触控区域至少 44×44px\n- 空、加载中、出错三种状态都要设计' },
      { id: 'design/t-22', group: 'design', title: '设计规范更新（收藏功能）', path: '.cadora/design/t-22.md', status: 'current', paths: [], summary: '长按消息出现操作菜单；收藏用星标',
        body: '- 长按消息出现操作菜单（收藏、复制、删除）\n- 收藏用星标图标，已收藏为实心' },
      { id: 'decision/2026-12-02-no-login-wall', group: 'decision', title: '先不做强制登录', path: '.cadora/decisions/2026-12-02-no-login-wall.md', status: 'accepted', paths: [], summary: '第一版不做登录墙，数据先存在本机',
        body: '第一版不做登录墙，打开即可聊天；数据先存在本机，等有了同步需求再做账号。' },
      { id: 'rule/keep-copy-short', group: 'rule', title: '按钮文案不超过四个字', path: '.cadora/rules/keep-copy-short.md', status: 'accepted', paths: [], summary: 'T-12 打回过一次：按钮文案太长换行了',
        body: 'T-12 打回过一次：设置页的按钮文案太长，在 375px 宽下换行了。以后按钮文案不超过四个字。' },
    ],
    proposals: [
      { id: 'KP-21', projectId: 'cc', path: '.cadora/rules/no-alert.md', title: '不要用系统弹窗', kind: '规则', source: 'pm', state: 'open', originTaskId: 'T-18', created: min(40),
        reason: '你说以后都不要用系统弹窗，写成规则后每次派工都会带上',
        content: '# 不要用系统弹窗\n\n他在对话里说：「以后都不要用 alert 和 confirm 弹窗」。提示一律用页面内的提示条，确认用底部弹出的面板。\n' },
      { id: 'KP-20', projectId: 'cc', path: '.cadora/design/t-22.md', title: '设计规范更新（收藏功能）', kind: '设计规范', source: 'design', state: 'approved', taskId: 'T-24', originTaskId: 'T-22', reviewer: '你', reviewed: min(170), created: min(180),
        reason: '设计 bot 在 T-22 定下的新规范', content: '# 设计规范更新（收藏功能）\n\n- 长按消息出现操作菜单\n' },
    ],
  },
}
