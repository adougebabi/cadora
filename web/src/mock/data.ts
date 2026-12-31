import { projectKnowledge } from './knowledge.ts'
import { createInboxItems, dispatchDecisionMessage } from './inbox.ts'
// Fictional scenarios for the demo entry and the control-plane demo seed.
import type { AcceptanceResult, Bot, InboxItem, Message, Project, Run, Space, Task, KnowledgeView } from '../lib/types.ts'

export const demoNow = Date.now()
const now = demoNow
const min = (n: number) => now - n * 60_000
const hr = (n: number) => now - n * 3_600_000

/** Mock code-mode design screenshots: phone and desktop shots of five pages (rendered by mock artifactUrl). */
function designShots(v: number) {
  const pages = ['记录操作菜单', '摘录册列表', '摘录册空状态', '撤下摘录撤销', '跳回原记录']
  return pages.flatMap((name, i) => [
    { name, viewport: 375, artifactId: `mock-shot-${v}-${i}-375` },
    { name, viewport: 1280, artifactId: `mock-shot-${v}-${i}-1280` },
  ])
}

export const projects: Project[] = [
  {
    id: 'mist-tide',
    name: '雾汐标本馆',
    repo: 'repo.mist-tide.example/demo/exhibits',
    targetBranch: 'master',
    settings: {
      designMode: 'prototype',
      mergeMode: 'pr',
      autoMerge: false,
      reworkCap: 3,
      humanWipCap: 4,
      approvalTimeout: 'wait',
      dailyBudget: 33.13,
      devSpaces: ['demo-node-amber', 'demo-node-ivory'],
      verifySpaces: ['demo-node-ivory'],
    },
  },
  {
    id: 'sand-bell',
    name: '砂铃巡星台',
    repo: 'repo.sand-bell.example/demo/observatory',
    targetBranch: 'main',
    settings: {
      designMode: 'off',
      mergeMode: 'direct',
      autoMerge: false,
      reworkCap: 3,
      humanWipCap: 3,
      approvalTimeout: 'wait',
      dailyBudget: 16.63,
      devSpaces: ['demo-node-amber'],
      verifySpaces: [],
    },
  },
]

projects.unshift({ ...projects[0], id: 'cadora', name: 'cadora', repo: 'repo.cadora.example/demo/cadora', targetBranch: 'dev' })

export const bots: Bot[] = [
  { id: 'mist-tide-pm', projectId: 'mist-tide', role: 'pm', name: '雾灯 PM', engine: '云砾编程', engineKey: 'api:2', model: 'deepseek-chat', status: 'idle', lastSeen: min(2), costToday: 1.48, enabled: true, avatar: { seed: 7, shape: 'squircle' } },
  { id: 'mist-tide-design-1', slotLimit: 1, projectId: 'mist-tide', role: 'design', name: '珊枝 Bot', engine: 'Claude Code', engineKey: 'claude', spaceId: 'demo-node-amber', status: 'waiting', currentTaskId: 'T-91022', lastSeen: min(18), costToday: 0, enabled: true, avatar: { seed: 31, shape: 'blob' }, activity: '等你看原型' },
  { id: 'mist-tide-dev-1', slotLimit: 2, projectId: 'mist-tide', role: 'dev', name: '页帆 Bot', engine: 'Codex', engineKey: 'codex', spaceId: 'demo-node-amber', status: 'stuck', currentTaskId: 'T-91018', lastSeen: min(40), costToday: 0, enabled: true, avatar: { seed: 12, shape: 'round' }, activity: '额度暂停到期后重新排队' },
  { id: 'mist-tide-dev-2', slotLimit: 2, projectId: 'mist-tide', role: 'dev', name: '砾印 Bot', engine: 'Claude Code', engineKey: 'claude', spaceId: 'demo-node-ivory', status: 'working', currentTaskId: 'T-91019', lastSeen: min(1), costToday: 0.23, enabled: true, avatar: { seed: 5, shape: 'round' }, activity: '正在为展签预览请求加超时', tiers: { small: { model: 'haiku', effort: 'medium' }, medium: { model: 'sonnet', effort: 'medium' }, large: { model: 'opus', effort: 'medium' } } },
  { id: 'mist-tide-verify-1', slotLimit: 1, projectId: 'mist-tide', role: 'verify', name: '贝尺 Bot', engine: '脚本 + Playwright', spaceId: 'demo-node-ivory', status: 'working', currentTaskId: 'T-91020', lastSeen: min(1), costToday: 0.33, enabled: true, avatar: { seed: 44, shape: 'squircle' }, activity: '跑到第 7/9 项检查' },
  { id: 'sand-bell-pm', projectId: 'sand-bell', role: 'pm', name: '星砂 PM', engine: '', engineKey: '', status: 'idle', lastSeen: hr(5), costToday: 0.21, enabled: true, avatar: { seed: 3, shape: 'squircle' } },
  { id: 'sand-bell-dev-1', slotLimit: 2, projectId: 'sand-bell', role: 'dev', name: '砂盘 Bot', engine: 'OpenCode', engineKey: 'opencode', model: 'glm-4.6', spaceId: 'demo-node-amber', status: 'idle', lastSeen: hr(5), costToday: 0, enabled: true, avatar: { seed: 21, shape: 'blob' } },
  { id: 'cad-plan', projectId: 'cadora', role: 'plan', name: '方案师', engine: 'Claude Code', engineKey: 'claude', status: 'idle', lastSeen: min(4), costToday: 1.55, enabled: true, avatar: { seed: 12, shape: 'squircle' }, tiers: { large: { model: 'opus', effort: 'high' } } },
]

bots.unshift(
  { ...bots[0], id: 'cad-pm', costToday: 0.18, projectId: 'cadora', name: '薄荷 PM' },
  { ...bots[3], id: 'cad-dev', spaceId: 'demo-node-amber', projectId: 'cadora', name: '折纸 Bot', engine: 'Codex', engineKey: 'codex', currentTaskId: 'T-91048', activity: '接入交付批次筛选' },
  { ...bots[2], id: 'cad-ops', projectId: 'cadora', name: '浮标 Bot', currentTaskId: 'T-91049', activity: '等你增加送审重试额度' },
  { ...bots[1], id: 'cad-design', projectId: 'cadora', name: '云尺 Bot', currentTaskId: 'T-91248' },
  { ...bots[4], id: 'cad-qa', projectId: 'cadora', name: '刻度 Bot', currentTaskId: 'T-91048', activity: '检查批次切换' },
  { ...bots[4], id: 'cad-qa-2', projectId: 'cadora', name: '验收-2', status: 'idle', currentTaskId: undefined, activity: undefined, costToday: 0, enabled: false },
  { ...bots[1], id: 'cad-design-2', projectId: 'cadora', name: '设计-2', status: 'idle', currentTaskId: undefined, activity: undefined, costToday: 0, enabled: false },
  { id: 'cad-offline', projectId: 'cadora', role: 'dev', name: '灰岩 Bot', engine: 'Codex', engineKey: 'codex', spaceId: 'demo-node-slate', status: 'offline', lastSeen: hr(50), costToday: 0, enabled: true, avatar: { seed: 55, shape: 'round' } },
)

const filterInvestigator = bots.find(bot => bot.id === 'cad-dev')!
bots.push({ ...filterInvestigator, id: 'cad-filter-investigator', name: 'Codex Bot',
  status: 'idle', currentTaskId: undefined, activity: undefined })

const retryOutput = [
  '$ go test ./demo/approval/route_test.go -v',
  '=== RUN   TestDraftDirectReview',
  "     route_test.go:42: expected queue status 'skipped', got 'pending'",
  '--- FAIL: TestDraftDirectReview (0.45s)',
  'FAIL',
  'exit status 1',
].join('\n')

const dispatchCriteria = [
  '关闭预览后，草稿直接进入审核队列',
  '开启预览后，草稿等待确认再送审',
  '既有草稿保留原审核状态',
  '审核路由检查通过并附输出',
]

const knowledgeTask: Task & { areas: string[]; brief: string } = {
  id: 'T-91193', projectId: 'cadora', parentId: 'T-91189', kind: 'dev', state: 'done',
  title: '指引页按主题收纳条目', botId: 'cad-dev', botPinned: false,
  priority: 'medium', size: 'medium', labels: ['体验', '优化'],
  branch: 'cadora/T-91193', targetBranch: 'dev', pushed: true, commitSha: '4e25825790e4c52e0e0a0b392901cf79342f3567',
  designReason: '沿用已有的 PC 原型，统一指引页的导航顺序。每组先展示 3 条规则，其余内容在当前页展开。',
  areas: ['demo-ui/guide/'],
  brief: '按桌面原型调整指引页，在 1280 和 1440 宽度下核对导航顺序、分组高度和展开交互。',
  criteria: [
    '首次打开指引页时，导航顺序为暂存草案、已发布手册、修订记录，与移动端一致。',
    '知识列表按手册主题分组，每组默认最多显示 3 条。',
    '超过 3 条时显示「展开本组」和总数，点击后就地展开。',
    '顶栏保持单行，不显示解释性副标题。',
  ].map((text, index) => ({ id: `C${index + 1}`, text, status: 'pass' })),
  deps: ['T-91183'], reworkCount: 0, updatedAt: min(8), flags: [],
}

const exportPresetTask = {
  id: 'T-91417', projectId: 'cadora', kind: 'dev', state: 'awaiting_merge',
  title: '为预览导出提供尺寸预设', botId: 'cad-dev',
  branch: 'cadora/T-91417', targetBranch: 'dev', pushed: true, commitSha: '38b6638870592d1a1c153b5e4b5ab056976d532e',
  criteria: [
    { id: 'C1', status: 'pass', text: '偏好页展示小幅、标准、宽幅三个尺寸选项。' },
    { id: 'C2', status: 'pass', text: '切换输出格式后仅展示支持的尺寸。' },
    { id: 'C3', status: 'pass', text: '保存后重新打开偏好页，尺寸选择保持原值。' },
    { id: 'C4', status: 'pass', text: '使用键盘可打开菜单、移动选项并确认选择。' },
    { id: 'C5', status: 'unverified', text: '读取历史草稿时按导出格式补齐缺失的宽高。' },
    { id: 'C6', status: 'unverified', text: '移动端窄屏下，尺寸选择菜单不越过视口右侧边界。' },
    { id: 'C7', status: 'unverified', text: '接口返回未知尺寸值时，偏好页显示降级提示，并保留已保存的尺寸。' },
  ],
  deps: [], reworkCount: 0, updatedAt: now, flags: [],
} satisfies Task

const exportPresetReport = {
  state: 'passed', runId: 'R-91417-verify', endedAt: now, targetBranch: exportPresetTask.targetBranch,
  total: exportPresetTask.criteria.length,
  unverified: exportPresetTask.criteria.filter(c => c.status === 'unverified').length,
  items: exportPresetTask.criteria.map((c, i) => ({
    no: i + 1, id: c.id, description: c.text, status: c.status,
    criteria: [c.id], passed: c.status === 'pass', reason: c.status === 'unverified' ? '本次验收没有覆盖该项' : '',
  })),
} satisfies AcceptanceResult

const knowledgeChecks = [
  '首次打开 PC 指引页，导航顺序与移动端一致',
  '每组默认最多显示 3 条，超出时显示“展开本组”',
  '点击“展开本组”后展开组内所有条目',
  '顶部标题保持单行，没有重复副标题',
].map((description, i) => ({ no: i + 1, id: 'C' + (i + 1), description, passed: true, status: 'pass', reason: '' }))

const guideDecisionTask: Task = {
  id: 'T-91324', projectId: 'cadora', kind: 'dev', botId: 'cad-dev', state: 'awaiting_merge',
  title: '交付指引默认收起多余条目', branch: 'cadora/T-91324', targetBranch: 'dev',
  deps: [], criteria: [], reworkCount: 0, updatedAt: now, flags: [],
  acceptanceResult: { runId: 'R-91324', state: 'passed', total: 6, unverified: 0, autoMerge: false, targetBranch: 'dev', items: [
    ...knowledgeChecks,
    { no: 5, id: 'C5', description: '窄屏折叠后仍可展开整组指引', passed: true, reason: '' },
    { no: 6, id: 'C6', description: '展开指引时保留原滚动位置', passed: true, reason: '' },
  ] },
}

const investigation = {
  id: 'T-91246', title: '排查工作区切换时的批次残留',
  conclusion: '两个项目共用了同一组批次选择，切换项目时需自动清空旧批次。',
}

const filterInvestigation = {
  id: 'T-246', title: '切换项目后仍保留标签筛选',
  conclusion: '两个项目共用一组标签筛选条件，切换项目时需要清空旧标签。',
  reproduction: '在一个项目选中标签，切到另一个项目后，旧标签仍参与筛选。',
}

const filterEvidence = [
  { id: 'T-244', title: '核对项目标签筛选规范', label: '核对标签筛选规范' },
  { id: 'T-245', title: '确认项目切换时的筛选状态', label: '复现项目切换后的筛选残留' },
]
const filterFollowUp = { id: 'T-247', title: '切换项目时清空旧标签筛选' }

const cueClipsPlanSummary = '新增消息摘录表和两个摘录接口，重复摘录时返回同一条记录。'
const archivePlanSummary = '归档查询沿用现有筛选条件，新增游标分页，切换筛选后从第一页开始。'

export const tasks: Task[] = [
  guideDecisionTask,
  exportPresetTask,
  knowledgeTask,
  { id: filterInvestigation.id, title: filterInvestigation.title, summary: filterInvestigation.conclusion,
    projectId: 'cadora', kind: 'investigate', state: 'done', botId: 'cad-filter-investigator',
    criteria: [], deps: filterEvidence.map(source => source.id), reworkCount: 0, updatedAt: min(0.006), flags: [] },
  ...filterEvidence.map((source): Task => ({
    id: source.id, title: source.title, projectId: 'cadora', kind: 'investigate', state: 'done',
    botId: 'cad-filter-investigator', criteria: [], deps: [], reworkCount: 0, updatedAt: min(6), flags: [],
  })),
  { ...filterFollowUp, projectId: 'cadora', kind: 'dev', state: 'triage', botId: 'cad-dev',
    criteria: [], deps: [], reworkCount: 0, updatedAt: min(0.006), flags: [] },
  ...['批量导出观察摘录', '同步观察摘录到离线展册', '为摘录册自选封面'].map((title, index): Task => ({
    id: 'T-' + (91291 + index), projectId: 'mist-tide', kind: 'dev', title, state: 'canceled',
    parentId: index === 1 ? undefined : 'T-91028', botId: 'mist-tide-dev-1',
    labels: index === 1 ? ['技术债', '手机'] : [],
    criteria: [], deps: [], reworkCount: 0, updatedAt: min(22 + index), flags: [],
  })),
  { labels: ['体验', 'PC', '手机'], id: 'T-91248', projectId: 'cadora', kind: 'design', title: '在会话中标记交接线索', state: 'awaiting_approval', botId: 'cad-design',
    prototypeId: 'P-cad-handoff-notes', criteria: [{ id: 'C1', text: '长按记录时显示摘录操作' }, { id: 'C2', text: '撤下摘录后可撤销' }],
    deps: [], reworkCount: 0, updatedAt: min(2), flags: [] },
  { id: 'T-91245', projectId: 'cadora', kind: 'design', title: '交接线索面板与空状态', state: 'done', botId: 'cad-design',
    prototypeId: 'P-cad-handoff-notes-empty', criteria: [{ id: 'C1', text: '摘录册为空时可返回记录', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: min(3), flags: [] },
  { id: investigation.id, projectId: 'cadora', kind: 'investigate', title: investigation.title, summary: investigation.conclusion,
    state: 'done', botId: 'cad-dev', criteria: [], deps: [], reworkCount: 0, updatedAt: min(0.006), flags: [] },
  { id: 'T-91189', projectId: 'cadora', kind: 'parent', state: 'done', title: '工作指引浏览体验',
    criteria: [], deps: [], reworkCount: 0, updatedAt: min(8), flags: [] },
  { id: 'T-91183', projectId: 'cadora', kind: 'dev', state: 'done', title: '为工作指引添加主题索引',
    botId: 'cad-dev', branch: 'cadora/T-91183', targetBranch: 'dev', labels: ['知识库'],
    criteria: [{ id: 'C1', text: '同一手册主题的规则归入同一组。', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(2), flags: [] },
  {
    id: 'T-91107', projectId: 'cadora', kind: 'dev', title: '合并前复核导出清单', state: 'awaiting_merge',
    branch: 'cadora/T-91107', botId: 'cad-ops', parkedReason: '导出清单与目标分支存在冲突，解决后可重新发起合并。',
    flags: ['合并阻塞'], labels: ['优化'], criteria: [], deps: [], reworkCount: 0, updatedAt: min(10),
  },
  {
    id: 'T-91092', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-91092', labels: ['优化', '技术债', 'PC', '手机'], botId: 'cad-dev', title: '为归档查询增加游标', state: 'ready',
    queuePos: 3, queueWait: 'dependency', waiting: '依赖 T-91048 的批次索引，索引合并后自动重新排队。', deps: ['T-91048'],
    criteria: [], reworkCount: 0, updatedAt: min(4), flags: [],
  },
  {
    id: 'T-91108', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-91108', labels: ['新功能', 'PC'], botId: 'cad-dev', title: '定期归档过期预览', state: 'ready',
    queuePos: 1, pinned: true, queueRank: 1, priority: 'high', queueReason: '高优先级 · 手动置顶', waiting: '开发槽位释放后自动派工', deps: [],
    criteria: [], reworkCount: 0, updatedAt: min(3), flags: [],
  },
  {
    id: 'T-91119', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-91119', labels: ['体验', '手机'], botId: 'cad-dev', title: '指引草案增加来源徽标', state: 'ready',
    queuePos: 5, queueRank: 2, queueReason: '中优先级 · 按创建顺序', waiting: '开发槽位释放后自动派工', deps: ['T-91193'],
    criteria: [], reworkCount: 0, updatedAt: min(2), flags: [],
  },
  {
    id: 'T-60', projectId: 'cadora', kind: 'plan', title: '消息摘录后端技术方案', state: 'awaiting_approval', botId: 'cad-plan',
    priority: 'medium', size: 'large', queuePos: 6, designReason: '要加表和两个接口，改了不好回头',
    criteria: [{ id: 'C1', text: '摘录消息后可在摘录册查看，重复摘录同一条消息只保留一条记录。' }], deps: [], reworkCount: 0, updatedAt: min(4), flags: [],
    plan: {
      version: 2, runId: 'R-60-2', model: 'opus', effort: 'high', costUSD: 1.55, created: min(4),
      plan: {
        summary: cueClipsPlanSummary,
        goal: '消息可以摘录、撤下摘录，摘录册按时间倒序列出',
        journey: { text: '在会话里长按一条消息，点「摘录」→ 打开摘录册，最上面就是这条 → 点它回到原消息 → 撤下摘录，刷新后摘录册里不再有它。' }, non_goals: ['不做摘录分组', '不做跨项目摘录'],
        approach: '新表 cue_clips(user, message_id, created)，(user, message_id) 唯一索引保证幂等。\n接口放在 demo/notes/cue_clips.go，复用现有会话鉴权。',
        alternatives: [{ title: '在 messages 表加 starred 字段', why_not: '多用户时无法区分是谁已摘录的' }],
        api: [
          { method: 'POST', path: '/api/v1/cue_clips', change: 'add', detail: '摘录一条记录，重复摘录返回原记录' },
          { method: 'GET', path: '/api/v1/cue_clips', change: 'add', detail: '按时间倒序，支持分页' },
        ],
        data: [{ entity: 'cue_clips', change: '新表', migration: 'demo_cue_index.sql 建表加索引', rollback: 'DROP TABLE cue_clips' }],
        areas: ['demo/notes/', 'demo/index/'],
        risks: [
          { risk: '收藏数据迁移需验证', level: 'medium' },
        ],
        tasks: [
          { title: '摘录索引和迁移', brief: '建表、索引、store 方法', size: 'small', criteria: ['迁移后有摘录表和唯一索引'], checks: [{ criterion: 1, run: 'go test ./demo/index -run TestCueClips' }] },
          { title: '摘录接口', brief: 'POST 和 GET 两个接口', size: 'medium', deps: ['摘录索引和迁移'], criteria: ['当 POST 摘录时，应返回 201', '当重复摘录时，应返回同一条记录'], checks: [{ criterion: 1, url: '/api/v1/cue_clips', contains: ['id'] }] },
          { title: '删除消息时清理摘录', brief: '按拍板结果处理来源删除', size: 'small', deps: ['摘录索引和迁移'], criteria: ['按拍板结果处理关联摘录'] },
        ],
        questions: [
          {
            question: '摘录册要不要分页？',
            options: [{ label: '要，每页 50 条', recommended: true }, { label: '先不分页' }],
          },
          {
            question: '来源删除后，摘录如何处理？',
            options: [
              { label: '同时删除对应摘录', recommended: true },
              { label: '保留摘录，标注来源已删除' },
            ],
          },
        ],
        answer_outcomes: [{ answer_id: 1, adopted: true, applied: '数据变更：新建 cue_clips 表，messages 表不动；任务 1「摘录索引和迁移」建表' }],
        resolved_questions: [{
          refs: ['v1:q1'], question: '摘录记录放在哪张表', answer_ids: [1], answer: '单独建表，不动 messages', adopted: true,
          applied: '数据变更：新建 cue_clips 表，messages 表不动；任务 1「摘录索引和迁移」建表',
        }],
      },
      answers: [
        { id: 1, version: 1, question: 1, questionText: '摘录记录放在哪张表', text: '单独建表，不动 messages' },
        { id: 2, version: 2, question: 1, questionText: '摘录册要不要分页？', text: '要，每页 50 条' },
      ],
      history: [{
        version: 1, runId: 'R-60-1', model: 'opus', effort: 'high', costUSD: 1.2, created: min(50),
        plan: {
          summary: '记录消息摘录，存放位置待定，新增 1 个写接口。',
          goal: '消息可以摘录、撤下摘录，摘录册按时间倒序列出',
          non_goals: ['不做摘录分组'],
          approach: '摘录记录的存放位置等拍板：单独建表，或在 messages 表加 starred 字段。\n接口放在 demo/notes/cue_clips.go，复用现有会话鉴权。',
          api: [{ method: 'POST', path: '/api/v1/cue_clips', change: 'add', detail: '摘录一条记录，重复摘录返回原记录' }],
          tasks: [{ title: '摘录接口', brief: 'POST 接口', size: 'medium', criteria: ['当 POST 摘录时，应返回 201'] }],
          questions: [{ question: '摘录记录放在哪张表', options: [{ label: '单独建表', recommended: true }, { label: '在 messages 表加字段' }] }],
        },
      }],
    },
  },
  {
    id: 'T-90501', projectId: 'cadora', kind: 'plan', title: '消息检索高亮方案', state: 'ready', botId: 'cad-plan',
    planRounds: [], criteria: [], deps: [], reworkCount: 0, updatedAt: min(5), flags: [],
  },
  {
    id: 'T-61', projectId: 'cadora', kind: 'plan', title: '归档查询分页方案', state: 'awaiting_approval', botId: 'cad-plan',
    criteria: [], deps: [], reworkCount: 0, updatedAt: min(4), flags: [],
    plan: {
      version: 1, runId: 'R-61-1', created: min(4),
      plan: {
        summary: archivePlanSummary,
        approach: '按归档时间和记录 ID 稳定排序，复用现有归档查询接口。',
        tasks: [{
          title: '归档查询支持游标分页',
          brief: '接入归档接口游标，切换筛选时清除旧游标。',
          criteria: ['连续翻页时记录不重复，切换筛选后返回结果第一页。'],
        }],
      },
    },
  },
  {
    id: 'T-91049', projectId: 'cadora', kind: 'dev', branch: 'cadora/T-91049', labels: ['体验'], title: '给草稿增加直接送审选项', state: 'parked', botId: 'cad-dev',
    priority: 'high', size: 'medium', queuePos: 4, runLimit: 11, parkedReason: '已达 11 次重试上限，需人工处理',
    criteria: dispatchCriteria.map((text, i) => ({ id: 'C' + (i+1), text, status: 'pass' })),
    deps: [], reworkCount: 2, updatedAt: min(1), flags: [],
  },
  {
    id: 'T-91048', projectId: 'cadora', kind: 'dev', title: '看板按交付批次筛选', state: 'developing', botId: 'cad-dev',
    priority: 'high', size: 'medium', queuePos: 2,
    execution: { attempt: 2, total: 3, percent: 75, trace: 'bash test_dir=$(find fixtures -name sample-board)\n✓ 加载项目配置\n✓ 生成交付批次\n✓ 渲染任务详情\n正在验证筛选结果' },
    criteria: [
      { id: 'C1', text: '选择批次时只显示同一批次的任务。' },
      { id: 'C2', text: '切换项目后清空上一个项目的批次选择。' },
      { id: 'C3', text: '清除最后一个批次后，恢复完整列表。' },
    ],
    deps: [], reworkCount: 1, branch: 'cadora/T-91048', commitSha: 'a41372a0b1f7', pushed: false, updatedAt: min(3), flags: [],
  },
  {
    id: 'T-91247', projectId: 'cadora', kind: 'dev', title: '切换工作区时重置批次过滤', state: 'verifying', botId: 'cad-dev',
    criteria: ['选定批次后只显示同一批次的任务', '切换项目后已清空批次过滤', '取消筛选后恢复全部任务', '375px 下筛选栏未遮挡任务标题'].map((text, i) => ({ id: 'C' + (i + 1), text })),
    priority: 'medium', size: 'small', deps: [], reworkCount: 0, branch: 'cadora/T-91247', updatedAt: min(0.5), flags: [],
  },
  {
    // T-700: verifying on another verify bot; the card shows 「验收 · 验收-2」, reassignment stays on cad-dev.
    id: 'T-91251', projectId: 'cadora', kind: 'dev', title: '交付批次导出补齐时区', state: 'verifying', botId: 'cad-dev', runBotId: 'cad-qa-2', runKind: 'verify',
    criteria: ['导出文件的时间带时区', '跨日批次按本地日期分组'].map((text, i) => ({ id: 'C' + (i + 1), text })),
    priority: 'low', size: 'small', deps: [], reworkCount: 0, branch: 'cadora/T-91251', updatedAt: min(0.6), flags: [],
  },
  {
    id: 'T-91050', projectId: 'cadora', kind: 'dev', title: '发布交付记录模板', state: 'done',
    criteria: [], deps: [], reworkCount: 0, branch: 'cadora/T-91050', commitSha: 'aa63645fa07b', pushed: true, pushedAt: min(8), updatedAt: min(8), flags: [],
  },
  {
    id: 'T-91028', projectId: 'mist-tide', kind: 'parent', title: '上线标本摘录工具', state: 'developing',
    priority: 'high', size: 'large', queuePos: 1, labels: ['新功能', '体验', '摘录'],
    summary: '拆成接口、摘录册页面和长按入口三个子任务',
    criteria: [{ id: 'C1', text: '当子任务全部完成时，应能从观察记录添加摘录并在摘录册查看' }],
    deps: [], reworkCount: 0, updatedAt: min(15), flags: [],
  },
  {
    id: 'T-91023', projectId: 'mist-tide', kind: 'dev', title: '标本摘录读写接口', state: 'ready', parentId: 'T-91028',
    priority: 'high', size: 'medium', queuePos: 2, labels: ['技术债', 'PC', '手机'],
    designReason: '有新页面（摘录册）和新交互（长按摘录），先出原型确认交互再开发',
    summary: '实现消息摘录接口与本地持久化',
    queueWait: 'dependency',
    waiting: '依赖 T-91022 还没完成，完成后自动重试',
    criteria: [{ id: 'C1', text: '当摘录一条记录时，系统应持久化并在 200ms 内返回' }],
    deps: ['T-91022'], reworkCount: 0, updatedAt: min(18), flags: [],
  },
  {
    id: 'T-91026', botId: 'mist-tide-dev-2', projectId: 'mist-tide', kind: 'dev', title: '限定观测记录的导出范围', state: 'ready',
    priority: 'medium', size: 'small', queuePos: 3, queueRank: 1, queueReason: '中优先级 · 按创建顺序', labels: ['优化'],
    summary: '在导出面板增加起止日期选择器',
    criteria: [{ id: 'C1', text: '当选择起止日期导出时，应只导出该区间内的观测记录' }],
    deps: [], reworkCount: 0, updatedAt: min(25), flags: [],
  },
  {
    id: 'T-91018', projectId: 'mist-tide', kind: 'dev', title: '保存观测偏好后更新预览', queueWait: 'quota', quotaTarget: { spaceId: 'demo-node-amber', name: 'Codex', localPause: true }, state: 'parked', parkedReason: 'Codex 本地暂停，连续 2 次在 4 分钟内退出且无提交', botId: 'mist-tide-dev-1',
    priority: 'medium', size: 'small', queuePos: 4, labels: ['bug', '体验'],
    criteria: [{ id: 'C1', text: '当用户保存设置后，页面应立即显示新值' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-91018', pushed: false, updatedAt: min(40), flags: [],
  },
  {
    id: 'T-91016', projectId: 'mist-tide', kind: 'dev', title: '标本缩略图队列无法释放', state: 'parked', parkedReason: '打回 3 次，等你决定', botId: 'mist-tide-dev-1',
    priority: 'low', size: 'large', queuePos: 5,
    criteria: [{ id: 'C1', text: '当 演示渲染器 无响应时，队列应在 60s 内放弃并显示占位提示' }],
    deps: [], reworkCount: 3, branch: 'cadora/T-91016', commitSha: '8acc4a41c43e', pushed: true, pushedAt: hr(2), updatedAt: hr(2), flags: [],
  },
  {
    id: 'T-91019', projectId: 'mist-tide', kind: 'dev', title: '展签预览请求偶发超时', state: 'developing', botId: 'mist-tide-dev-2',
    priority: 'high', size: 'large', queuePos: 6,
    summary: '为展签预览请求补充超时控制和可读错误',
    criteria: [
      { id: 'C1', text: '当连续预览展签 20 次时，P95 延迟应低于 1.5s' },
      { id: 'C2', text: '当预览服务不可用时，应在 3s 内返回可读错误', autoGenerated: true },
    ],
    deps: [], reworkCount: 0, branch: 'cadora/T-91019', commitSha: '91c1c65ce2c8', pushed: false, updatedAt: min(6), flags: [],
  },
  {
    id: 'T-91017', projectId: 'mist-tide', kind: 'dev', title: '摘录册空状态与回跳', state: 'developing', botId: 'mist-tide-dev-1', parentId: 'T-91028',
    priority: 'medium', size: 'medium', queuePos: 7,
    criteria: [{ id: 'C1', text: '当摘录册为空时，应显示说明和返回记录的入口' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-91017', pushed: false, updatedAt: min(14), flags: [],
  },
  {
    id: 'T-91020', projectId: 'mist-tide', kind: 'dev', title: '为借展申请生成提醒', state: 'verifying', botId: 'mist-tide-dev-2',
    priority: 'medium', size: 'medium', queuePos: 8,
    summary: '将归还日期写入提醒并检查过期规则',
    criteria: [
      { id: 'C1', text: '带归还日期的借展申请应生成一条提醒', status: 'pass' },
      { id: 'C2', text: '缺少归还日期的草稿应在到期后自动归档', status: 'suggested' },
    ],
    deps: [], reworkCount: 0, branch: 'cadora/T-91020', pushed: true, updatedAt: min(3), flags: ['C2 没有对应脚本，先由 LLM 判定'],
    execution: { attempt: 1, total: 3, percent: 40, trace: '验收 C2：无归还日期的草稿仅在到期后归档\n✓ C1 已通过\n正在判定 C2' },
  },
  {
    id: 'T-91022', projectId: 'mist-tide', kind: 'design', title: '标本摘录入口与浏览页设计', state: 'awaiting_approval', botId: 'mist-tide-design-1',
    priority: 'medium', size: 'medium', queuePos: 9,
    designReason: '有新页面（摘录册）和新交互（长按摘录），先出原型确认交互再开发',
    summary: '长按摘录操作和摘录册空状态原型待确认',
    criteria: [
      { id: 'C1', text: '当用户长按一条记录时，应出现「摘录」操作' },
      { id: 'C2', text: '当用户打开摘录册时，应按时间倒序列出已摘录的记录' },
      { id: 'C3', text: '当摘录册为空时，应显示说明和返回记录的入口', autoGenerated: true },
    ],
    deps: [], reworkCount: 0, updatedAt: min(18), prototypeId: 'P-9', milestone: '12 月第二周', flags: [],
  },
  {
    id: 'T-91034', projectId: 'mist-tide', kind: 'design', title: '重排观测偏好设置', state: 'designing', botId: 'mist-tide-design-1',
    priority: 'low', size: 'medium', queuePos: 10,
    summary: '正在画目录和搜索框两个方案',
    criteria: [{ id: 'C1', text: '当偏好项超过 8 个时，应按分组展示并可搜索' }],
    deps: [], reworkCount: 0, updatedAt: min(25), flags: [],
  },
  {
    id: 'T-91021', projectId: 'mist-tide', kind: 'dev', title: '展签插图缺失时补占位', state: 'awaiting_merge', botId: 'mist-tide-dev-1',
    priority: 'high', size: 'small', queuePos: 10,
    criteria: [
      { id: 'C1', text: '当用户已选择插图时，展签页应显示该插图', status: 'pass', proof: 'check' },
      { id: 'C2', text: '当插图加载失败时，展签页应显示中性图形占位', status: 'unverified' },
      { id: 'C3', text: '当屏幕宽度为 375px 时，插图不应遮挡登记按钮', status: 'pass', proof: 'check', keep: true },
      { id: 'R1.2', text: '（第 1 次打回·需求理解）占位图形太灰，要和展签底色区分开', status: 'pass', proof: 'ai', source: 'rejection' },
    ],
    deps: [], reworkCount: 1, branch: 'cadora/T-91021', commitSha: 'e2e2bca727c3', pushed: true, pushedAt: min(12), updatedAt: min(12), milestone: '12 月第二周',
    summary: '8 项检查通过，但 1 条验收标准未验证；其中 1 条验收标准只有 AI 判断，没有机器检查', flags: [],
  },
  {
    id: 'T-91027', projectId: 'mist-tide', kind: 'dev', title: '展区没有公告时显示引导', state: 'awaiting_merge', botId: 'mist-tide-dev-2',
    priority: 'low', size: 'small', queuePos: 11,
    summary: '空列表和无筛选结果已验收',
    parkedReason: '与 dev 有冲突，已交回开发处理',
    criteria: [{ id: 'C1', text: '当展区没有公告时，应显示引导说明' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-91027', commitSha: '5f8f1687a258', pushed: false, updatedAt: min(30), flags: [],
  },
  {
    id: 'T-91031', projectId: 'mist-tide', kind: 'dev', title: '发布巡展登记改动', state: 'awaiting_merge', botId: 'mist-tide-dev-2',
    priority: 'medium', size: 'medium', queuePos: 12,
    summary: '两个子任务都已完成，等合并',
    criteria: [{ id: 'C1', text: '当用户连续提交登记时，应只记录一次巡展', status: 'pass' }],
    deps: [], reworkCount: 0, branch: 'cadora/T-91031', commitSha: 'b43e9b712567', pushed: true, pushedAt: min(9), updatedAt: min(9), flags: [],
  },
  {
    id: 'T-91032', projectId: 'mist-tide', kind: 'dev', title: '防止重复登记巡展', state: 'done', botId: 'mist-tide-dev-2', parentId: 'T-91031',
    priority: 'medium', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当两次登记间隔不足一秒时，应只提交一次请求', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: min(50), flags: [],
  },
  {
    id: 'T-91033', projectId: 'mist-tide', kind: 'dev', title: '补充巡展登记反馈', state: 'done', botId: 'mist-tide-dev-1', parentId: 'T-91031',
    priority: 'low', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当登记成功时，应显示本次巡展编号', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(1), flags: [],
  },
  {
    id: 'T-91025', projectId: 'mist-tide', kind: 'dev', title: '为观察记录加入摘录操作', state: 'done', botId: 'mist-tide-dev-2', parentId: 'T-91028',
    priority: 'medium', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当用户长按一条记录时，应出现「摘录」操作', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(3), flags: [],
  },
  {
    id: 'T-91015', projectId: 'mist-tide', kind: 'dev', title: '按展区批量套用展签', state: 'done', botId: 'mist-tide-dev-2',
    priority: 'low', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当选择一个展区时，应统一套用该区的展签格式', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(2), flags: [], engineKey: 'api', instanceId: 'api:1', instanceName: '萤石推理', branch: 'cadora/T-91015', pushed: true, pushedAt: hr(2), commitSha: 'f49dc36', targetBranch: 'dev',
  },
  {
    id: 'T-91304', projectId: 'sand-bell', kind: 'dev', title: '按星表别名归并观测目标', state: 'ready', botId: 'sand-bell-dev-1',
    priority: 'medium', size: 'small', queuePos: 1, queueRank: 1, queueReason: '中优先级 · 按创建顺序',
    labels: ['巡星报告'], criteria: [{ id: 'C1', text: '当候选目标来自同一份星表时，应按别名归入同一组。' }],
    deps: ['T-91004'], reworkCount: 0, updatedAt: hr(4), flags: [],
  },
  {
    id: 'T-91004', projectId: 'sand-bell', kind: 'dev', title: '在巡星报告中标注星表来源', state: 'done', botId: 'sand-bell-dev-1',
    priority: 'medium', size: 'small', queuePos: 0,
    criteria: [{ id: 'C1', text: '当列出一个候选目标时，应标注它的文件路径', status: 'pass' }],
    deps: [], reworkCount: 0, updatedAt: hr(5), flags: [],
  },
]

export const apiStops = [
  { id: 'T-91104', title: '为摘录索引提供日期排序', spaceId: 'demo-node-amber', failure: 'rate', raw: 'HTTP 429 · rate_limit_exceeded · Retry-After: 1800',
    reason: 'API 引擎已限流。每分钟最多 60 次请求，剩余 0 次。服务商要求等待 30 分钟。' },
  { id: 'T-91105', title: '标本别名纳入检索', spaceId: 'demo-node-ivory', failure: 'auth', raw: 'HTTP 401 · invalid_api_key',
    reason: 'API 引擎鉴权失败。请在设置里替换无效的 API Key，再重试。' },
  { id: 'T-91106', title: '更新缩略图生成进度', spaceId: 'demo-node-ivory', failure: 'balance', raw: 'HTTP 402 · insufficient_balance · balance=0',
    reason: 'API 引擎余额不足。服务商返回余额为 0，未提供恢复时间。充值后可解除限制并重试。' },
  { id: 'T-91127', title: '为展区地图启用分块预览', spaceId: 'demo-node-ivory', failure: 'network', raw: 'ETIMEDOUT · 30s',
    reason: 'API 引擎连接超时，已停止请求。请检查网络和 Base URL 后重试。' },
  { id: 'T-91109', title: '空展册补充导入入口', spaceId: 'demo-node-ivory', failure: 'configuration', raw: '',
    reason: 'API 引擎缺少 API Key 或模型，尚未发送请求。请先补全配置。' },
] as const

const apiRunName = (failure: string) => failure === 'rate' ? '云砾编程' : failure === 'balance' ? '潮纹开发' : '萤石推理'
export const apiResetAt = now + 20 * 60_000
for (const item of apiStops) {
  const limited = item.failure === 'rate' || item.failure === 'balance'
  tasks.push({
    id: item.id, title: item.title, projectId: 'mist-tide', kind: 'dev', state: 'parked', engineKey: 'api',
    instanceId: item.failure === 'rate' ? 'api:2' : item.failure === 'balance' ? 'api:4' : 'api:1',
    instanceName: apiRunName(item.failure), engineFailure: item.failure, parkedReason: item.reason, botId: 'mist-tide-dev-2', botPinned: true,
    queueWait: limited ? 'quota' : undefined, quotaTarget: limited ? { instanceId: item.failure === 'rate' ? 'api:2' : 'api:4', spaceId: item.spaceId, name: 'API 引擎' } : undefined,
    branch: 'cadora/' + item.id, targetBranch: 'dev', pushed: false, updatedAt: min(10),
    criteria: [], deps: [], flags: [], reworkCount: 0,
  })
}

export const investigationLogs = new Map([
  ['R-91246-1', ['$ node demo-ui/tests/batch-reset.mjs --case=workspace-swap', 'C1 FAIL · expected batch=all, received batch=afternoon', 'exit status 1']],
  ['R-91246-2', ['$ node demo-ui/tests/batch-reset.mjs --case=late-response', 'C2 FAIL · expected workspace=sample-b, received workspace=sample-a', 'exit status 1']],
  ['R-91246-3', ['$ node demo-ui/tests/batch-reset.mjs --case=restore', 'C3 FAIL · restored sample-a batch into sample-b', 'exit status 1']],
  ['R-91246-4', ['$ node demo-ui/tests/batch-reset.mjs --case=isolated-cache', 'PASS · reproduced a shared cache key across both sample workspaces']],
])

export const runs: Run[] = [
  ...[...investigationLogs].map(([id, lines], index): Run => ({
    id, taskId: investigation.id, kind: 'spike', botId: 'cad-dev', spaceId: 'demo-node-amber', engine: 'Codex',
    state: index === 3 ? 'succeeded' : 'failed', startedAt: min(16 - index * 4), endedAt: min(14 - index * 4),
    minutes: 2, summary: lines[1],
    usage: { known: true, input: 64_000 + index * 9_000, output: 3_200 + index * 250, cached: 0, cacheWrite: 0, cost: [0.24, 0.31, 0.36, 0.43][index], costSource: 'price' },
  })),
  ...apiStops.filter(item => item.raw).map((item): Run => ({
    id: 'R-' + item.id.slice(2), taskId: item.id, kind: 'dev', botId: 'mist-tide-dev-2', spaceId: item.spaceId,
    // Like the server, a run records the instance's engine account; the page shows the instance name.
    engine: item.failure === 'rate' ? 'API 引擎#2' : item.failure === 'balance' ? 'API 引擎#4' : 'API 引擎#1', state: 'failed', startedAt: min(11), endedAt: min(10), summary: item.reason, minutes: 1,
  })),
  { id: 'R-91100', taskId: 'T-91015', kind: 'dev', botId: 'mist-tide-dev-2', spaceId: 'demo-node-ivory', engine: 'API 引擎#1', state: 'succeeded',
    startedAt: min(128), endedAt: min(120), summary: '模型 API 已完成展签套用逻辑，提交 f49dc36 已推送到 cadora/T-91015。', minutes: 8,
    usage: { input: 24600, output: 3200, cached: 14760, cacheWrite: 0, model: 'gpt-5', cost: 0.23, costSource: 'engine', known: true } },
  { id: 'R-91193-dev', taskId: 'T-91193', kind: 'dev', botId: 'cad-dev', spaceId: 'demo-node-amber', engine: 'Codex', state: 'succeeded', startedAt: min(30), endedAt: min(14), minutes: 16,
    summary: '已调整导航顺序，补充主题展开的回归测试。', usage: { known: true, input: 906312, cached: 865280, output: 3588, cacheWrite: 0, cost: 0 } },
  { id: 'R-91193-qa', taskId: 'T-91193', kind: 'verify', botId: 'cad-qa', spaceId: 'demo-node-amber', engine: 'Playwright', state: 'succeeded', startedAt: min(13), endedAt: min(9), minutes: 4, summary: '4 项检查全部通过' },
  { id: 'R-91193-merge', taskId: 'T-91193', kind: 'integrate', botId: 'cad-dev', spaceId: 'demo-node-amber', engine: 'Git', state: 'succeeded', startedAt: min(9), endedAt: min(8), minutes: 1, summary: '已将 cadora/T-91193 合并到 dev。指引页在 1280 和 1440 宽度下均通过验收。' },
  { id: 'R-91048-dev', taskId: 'T-91048', kind: 'dev', botId: 'cad-dev', spaceId: 'demo-node-amber', engine: 'Codex', state: 'running', startedAt: min(7), minutes: 7, summary: '已完成批次过滤，正在修复切换项目后批次选择未清空的问题。' },
  { id: 'R-91017-dev', taskId: 'T-91017', kind: 'dev', botId: 'mist-tide-dev-1', spaceId: 'demo-node-amber', engine: 'Codex', state: 'running', startedAt: min(14), minutes: 14, summary: '正在实现摘录册空状态和回跳入口。' },
  { id: 'R-91090', taskId: 'T-91021', kind: 'dev', botId: 'mist-tide-dev-1', spaceId: 'demo-node-amber', engine: 'Codex', state: 'succeeded', startedAt: hr(3), endedAt: hr(2.6), summary: '改了 3 个文件：插图组件、展签页、占位逻辑', minutes: 24, usage: { input: 1_240_000, output: 18_400, cached: 1_050_000, cacheWrite: 0, model: 'gpt-5.3-codex', cost: 1.4, costSource: 'price', known: true } },
  { id: 'R-91091', taskId: 'T-91021', kind: 'verify', botId: 'mist-tide-verify-1', spaceId: 'demo-node-ivory', engine: '脚本 + Playwright', state: 'failed', startedAt: hr(2.5), endedAt: hr(2.4), summary: 'C3 失败：375px 下插图遮挡登记按钮', minutes: 6 },
  { id: 'R-91092', taskId: 'T-91021', kind: 'dev', botId: 'mist-tide-dev-1', spaceId: 'demo-node-amber', engine: 'Codex', state: 'succeeded', startedAt: hr(1.5), endedAt: hr(1.2), summary: '按失败报告调整插图尺寸', minutes: 11, usage: { input: 420_000, output: 6_100, cached: 380_000, cacheWrite: 0, model: 'gpt-5.3-codex', cost: 0.49, costSource: 'price', known: true } },
  { id: 'R-91093', taskId: 'T-91021', kind: 'verify', botId: 'mist-tide-verify-1', spaceId: 'demo-node-ivory', engine: '脚本 + Playwright', state: 'succeeded', startedAt: min(20), endedAt: min(12), summary: '8 项通过，1 项基线失败', minutes: 8, cost: 0 },
  { id: 'R-91095', taskId: 'T-91019', kind: 'dev', botId: 'mist-tide-dev-2', spaceId: 'demo-node-ivory', engine: 'Claude Code', state: 'running', startedAt: min(6), summary: '正在为展签预览请求加超时和缓存', minutes: 6 },
  { id: 'R-91096', taskId: 'T-91020', kind: 'verify', botId: 'mist-tide-verify-1', spaceId: 'demo-node-ivory', engine: '脚本 + Playwright', state: 'running', startedAt: min(3), summary: '跑到第 7/9 项检查', minutes: 3 },
  { id: 'R-91088', taskId: 'T-91018', kind: 'dev', botId: 'mist-tide-dev-1', spaceId: 'demo-node-amber', engine: 'Codex', state: 'suspended', startedAt: min(42), endedAt: min(40), summary: '连续 2 次运行均在 4 分钟内退出且无提交，暂停 45 分钟', minutes: 2, usage: { input: 0, output: 0, cached: 0, cacheWrite: 0, cost: 0, known: false } },
]

export const codexPause = {
  localPause: true, until: now + 20 * 60_000,
  limitReason: '连续 2 次运行均在 4 分钟内退出且无提交，本地暂停 45 分钟，详见 R-91088 日志。',
}

export const spaces: Space[] = [
  {
    id: 'demo-node-amber', name: '琥珀演示节点', state: 'online', lastSeen: min(0), labels: ['linux', 'arm64'], slots: 3, slotsUsed: 2,
    diskFreeBytes: 706_740_224,
    resources: {
      memoryBytes: 9_200_000_000, diskBytes: 2_437_000_000, dependencyBytes: 155_000_000,
      largest: [
        { path: 'work/R-91088', bytes: 790_000_000 },
        { path: 'work/R-91091', bytes: 620_000_000 },
        { path: 'work/R-91086', bytes: 460_000_000 },
        { path: 'repos/mist-tide-sample.git', bytes: 310_000_000 },
        { path: 'repos/sand-bell-sample.git', bytes: 102_000_000 },
      ],
    },
    cpu: '4 核', memory: '24 GB', workBytes: 1_870_000_000, repoBytes: 412_000_000,
    engines: [
      { name: 'Codex', state: 'limited', ...codexPause, limitReason: codexPause.limitReason + '只暂停 页帆 Bot，同引擎其他 bot 照常派工', limitBot: 'mist-tide-dev-1', limitBotName: '页帆 Bot', probeAt: now + 40_000, probeNote: '最近一次演示探测未通过' },
      { name: 'cage', state: 'ok', resets: [{ id: 1, user: '纸鲸演示员', at: hr(5) }] },
      { name: 'Claude Code', state: 'ok' },
      { name: 'OpenCode', state: 'ok' },
      { instanceId: 'api:2', name: 'API 引擎', state: 'limited', limitReason: apiStops[0].reason, until: apiResetAt, limitReset: true },
    ],
    projects: ['mist-tide', 'sand-bell', 'cadora'],
    mergeSlots: { limit: 1, used: 1, queued: 2 },
    running: [{
      runId: 'R-demo-legacy-merge', taskId: 'T-91087', projectId: '', projectName: '未知', projectKnown: false, title: '合并夜间目录索引更新',
      kind: 'integrate', startedAt: min(4), lastActivity: min(1), stalled: false,
    }],
  },
  {
    id: 'demo-node-ivory', name: '白砂演示节点', state: 'online', lastSeen: min(0), labels: ['macos', 'local-model', 'browser'], slots: 2, slotsUsed: 2,
    diskFreeBytes: 15_032_385_536,
    resources: {
      memoryBytes: null, diskBytes: 1_002_000_000, dependencyBytes: 266_000_000,
      largest: [
        { path: 'work/R-91090', bytes: 590_000_000 },
        { path: 'dependencies/3b8144453445cb3c', bytes: 266_000_000 },
        { path: 'repos/mist-tide-sample.git', bytes: 96_000_000 },
        { path: 'work/R-91100', bytes: 50_000_000 },
      ],
    },
    cpu: 'M2 Pro', memory: '32 GB', workBytes: 640_000_000, repoBytes: 96_000_000,
    engines: [
      { name: 'Claude Code', state: 'ok' },
      { name: 'Gemini', state: 'missing' },
      { instanceId: 'api:4', name: 'API 引擎', state: 'limited', limitReason: apiStops[2].reason },
    ],
    projects: ['mist-tide', 'cadora'],
    mergeSlots: { limit: 1, used: 0, queued: 0 },
  },
  {
    id: 'demo-node-slate', name: '灰岩演示节点', state: 'offline', lastSeen: hr(50), labels: ['linux', 'x64'], slots: 1, slotsUsed: 0,
    cpu: '1 核', memory: '1 GB', workBytes: 0, repoBytes: 25_000_000,
    engines: [{ name: 'Codex', state: 'ok' }],
    projects: [],
  },
]

export const inbox: InboxItem[] = createInboxItems(tasks, now)

function favoriteDesign(conversationId: string, at: number): Message {
  return { id: conversationId + '-design', conversationId, author: 'bot:cad-design', at, kind: 'prototype', taskId: 'T-91248',
      prototypeId: 'P-cad-handoff-notes', version: 2, state: 'draft', branch: 'cadora/T-91248', commitSha: 'e300c0bfcb7d',
      site: true, screenshots: designShots(2), note: '摘录操作位于长按菜单，撤下摘录后 5 秒内可以撤销。' }
}

function batchFilterCommit(conversationId: string): Message {
  return {
    id: conversationId + '-commit', conversationId, author: 'bot:cad-dev', at: min(1.6), kind: 'result', phase: 'result', taskId: 'T-91048',
    headline: '已提交批次过滤的修改。',
    commit: {
      count: 2, branch: 'cadora/T-91048', sha: 'dbe41bc',
      ...(conversationId === 'group:cadora' && {
        verifierId: 'cad-qa', verifierLabel: '验收-1', cleanup: { directories: 1, releasedMB: 1095.5 },
      }),
      files: [
        { path: 'demo-ui/board/batch-filter.tsx', added: 12, deleted: 4 }, { path: 'demo-ui/navigation/workspaces.tsx', added: 6, deleted: 1 },
      ],
    },
  }
}

const dispatchMinutes: Record<string, number> = { 'T-91092': 12, 'T-91108': 8, 'T-91119': 6 }

const quotaReminder = inbox.find(item => item.kind === 'quota')!
const pausedRun = runs.find(run => run.state === 'suspended' && run.taskId === quotaReminder.affectedTasks?.[0]?.id)!

export const messages: Message[] = [
  dispatchDecisionMessage(now),
  { id: 'cad-offline', conversationId: 'pm:cadora', author: 'system', at: min(17), kind: 'event', text: 'T-91050 的执行空间已离线' },
  { id: 'cad-p-stuck', conversationId: 'pm:cadora', author: 'pm', at: min(16), kind: 'text', taskId: 'T-91050', text: '负责发布交付模板的节点掉线了，我会等备用节点上线再继续 T-91050。' },
  {
    id: 'cad-p-card', conversationId: 'pm:cadora', author: 'pm', at: min(16), kind: 'decision', decisionId: 'D-50', taskId: 'T-91050',
    question: 'T-91050 接下来怎么安排？', resolved: true, chosen: 'first',
    options: [{ id: 'first', detail: '', label: '连接备用节点', recommended: true }, { id: 'second', detail: '', label: '暂停当前任务' }],
  },
  { id: 'cad-p-recovered', conversationId: 'pm:cadora', author: 'pm', at: min(14), kind: 'text', taskId: 'T-91050', text: '备用节点接通了，我让 T-91050 从导出步骤接着跑。' },
  { id: 'cad-p1', conversationId: 'pm:cadora', author: 'pm', at: min(8), kind: 'event', text: '我把 T-91050 合并到了 dev。' },
  { id: 'cad-rule', conversationId: 'pm:cadora', author: 'pm', at: min(7), kind: 'event', text: '交付模板已经入库，我给它附上了一份填好的样例。' },
  { id: 'cad-batch', conversationId: 'group:cadora', author: 'pm', at: min(9), kind: 'dispatch_batch', items: [
    { taskId: 'T-91049', title: '给草稿增加直接送审选项', to: 'cad-ops', reassignedTo: 'cad-dev', note: '', criteria: 3 },
    { taskId: 'T-91050', title: '发布交付记录模板', to: 'cad-dev', note: '', criteria: 0 },
  ] },
  { id: 'cad-g1', conversationId: 'group:cadora', author: 'pm', at: min(8), kind: 'text', taskId: 'T-91050', text: '我已把 T-91050 的交付模板排入发布分支。' },
  { id: 'cad-dispatch', conversationId: 'group:cadora', author: 'pm', at: min(8), kind: 'dispatch', to: 'cad-dev', taskId: 'T-91048', title: '看板按交付批次筛选', note: '看板及详情都展示交付批次，筛选时仅保留选中批次。请覆盖手机和桌面布局，并验证切换项目后批次选择不会串到其他项目。', criteria: 1 },
  { id: 'cad-start', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(7), kind: 'event', text: '我在琥珀演示节点启动了 T-91048，先补批次索引。' },
  { id: 'cad-g2', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(7), kind: 'text', taskId: 'T-91048', text: '我已接上交付批次，正在比对切换工作区前后的列表。' },
  { id: 'cad-g3', live: true, reassignedTo: 'cad-dev', conversationId: 'group:cadora', author: 'pm', at: min(6), kind: 'dispatch', to: 'cad-ops', taskId: 'T-91049', title: '给草稿增加直接送审选项', rework: true, failure: '未通过（测试异常）', note: '任务第 2 次打回，已附上上次的失败报告。开发进程返回 exit status 1，请检查冲突文件并修复 demo/approval/route_test.go 中的测试用例。', criteria: dispatchCriteria.length, checklist: dispatchCriteria },
  { id: 'cad-g4', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(6), kind: 'event', taskId: 'T-91049', text: '我先在 T-91049 复现草稿绕过预览时的审核状态。' },
  { id: 'cad-g5', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(5), kind: 'text', taskId: 'T-91049', retry: { attempt: 2, total: 3, failure: '单元测试失败 (Exit status 1)', output: retryOutput }, text: '我会更新送审断言，等重试额度补足后再运行 T-91049。' },
  { id: 'cad-g-refs', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(3), kind: 'text', taskId: 'T-91048', text: '@刻度 Bot T-91048 我改完了，提交在 7a0fbda，PR #9128 已开好；T-91049 的断言修复等 @浮标 Bot 加完送审重试额度再接着跑。' },
  { id: 'cad-design-approved', conversationId: 'group:cadora', author: 'bot:cad-design', at: min(2.8), kind: 'prototype',
    taskId: 'T-91245', prototypeId: 'P-cad-handoff-notes-empty', version: 1, state: 'approved', branch: 'cadora/T-91245', commitSha: 'bf92658060',
    handoffBotId: 'cad-dev', review: '已通过。摘录册为空时可返回记录，存在摘录时可直接跳回原记录。',
    note: '已完成摘录册列表和空状态设计。', screenshots: designShots(1).slice(2, 6), site: true },
  { id: 'cad-quota-released', conversationId: 'group:cadora', author: 'pm', at: min(2.4), kind: 'text', taskId: 'T-91048',
    text: '我已恢复 @折纸 Bot 的派工，T-91048 可以继续排队。', quota: {
      reminderId: 'quota:cadora:cad-dev', target: { spaceId: 'demo-node-amber', name: 'Codex', localPause: true }, botId: 'cad-dev',
      taskIds: ['T-91048'], runId: 'R-91048-dev', reason: '本地暂停已到期', released: { at: min(2.4), manual: false, requeued: ['T-91048'] },
    } },
  { id: 'cad-assign', estimatedMinutes: 7, conversationId: 'group:cadora', author: 'pm', at: min(1.7), kind: 'dispatch', to: 'cad-dev', taskId: 'T-91119', title: '指引草案增加来源徽标', note: '徽标展示草案来源，手机和桌面使用相同的名称。', criteria: 3 },
  batchFilterCommit('group:cadora'),
  { id: 'cad-kp', conversationId: 'group:cadora', author: 'pm', at: min(1.55), kind: 'text', text: '我把预览归档的保留规则写成了 KP-12，请确认索引要留多久。', detail: '归档索引记录批次、摘要和到期时间，方便由任务回查。' },
  favoriteDesign('group:cadora', min(1.52)),
  { id: 'cad-user', conversationId: 'group:cadora', author: 'user', at: min(1.5), kind: 'text', text: '我想先看 T-91048 的验收结果。' },
  { id: 'cad-wait', conversationId: 'group:cadora', author: 'user', at: min(1.45), kind: 'text', text: '我来调整 T-91049 的重试额度，先保留当前分支。' },
  { id: 'cad-acc-fail', conversationId: 'group:cadora', author: 'bot:cad-qa', at: min(1.4), kind: 'result', taskId: 'T-91193', phase: 'result',
    outcome: 'fail', headline: '指引页默认展示条数超出上限。', evidence: [
      { kind: 'screenshot', label: '预期 · 默认显示 3 条', artifactId: 'knowledge-expected' },
      { kind: 'screenshot', label: '实际 · 直接显示 5 条', artifactId: 'knowledge-actual' },
    ],
    acceptanceResult: { runId: 'R-91193-first', state: 'failed', summary: '1 项检查未通过，3 项通过', elapsedSec: 54,
      reworkCount: 1, botId: 'cad-dev', botName: '折纸 Bot',
      items: knowledgeChecks.map(item => item.no === 2 ? { ...item, passed: false, status: 'fail', reason: 'C2 FAIL · 预期默认 3 条，实际 5 条。检查命令：node demo-ui/tests/guide-groups.mjs，退出码 1。' } : item) } },
  { id: 'cad-fix', conversationId: 'group:cadora', author: 'bot:cad-dev', to: 'cad-qa', at: min(1.2), kind: 'text', text: '我补了 T-91193 的展开入口，请重新核对三个主题。' },
  { id: 'cad-acc-pass', conversationId: 'group:cadora', author: 'bot:cad-qa', at: min(0.9), kind: 'result', taskId: 'T-91193', phase: 'result',
    outcome: 'pass', headline: 'T-91193 已通过验收。',
    acceptanceResult: { runId: 'R-91193-qa', state: 'passed', summary: '4 项检查全部通过', elapsedSec: 42,
      autoMerge: true, mergeSha: '4e25825790e4c52e0e0a0b392901cf79342f3567', targetBranch: 'dev', items: knowledgeChecks } },
  { id: 'cad-review', conversationId: 'group:cadora', author: 'bot:cad-dev', to: 'cad-qa', at: min(0.5), kind: 'text', text: '我为 T-91247 补了切换工作区的回归用例，请查一下默认批次。' },
  { id: 'cad-check', conversationId: 'group:cadora', author: 'bot:cad-qa', at: min(0.3), kind: 'result', taskId: 'T-91247', phase: 'progress',
    headline: '正在验收 T-91247。', acceptanceResult: { state: 'running', runId: 'R-91247', current: 2, total: 4, spaceName: '琥珀演示节点', summary: '运行 C1–C4 自动化测试及截图比对' } },
  { id: 'cad-p-clean', conversationId: 'pm:cadora', author: 'pm', system: true, at: min(6.5), kind: 'text', text: '我清理了 T-91050 的构建缓存，释放了 75497472 字节空间。' },
  { id: 'cad-team', conversationId: 'group:cadora', author: 'bot:cad-design', at: min(0.2), kind: 'text', text: '我在预览里放了五个示例头像，请大家核对名称。\n\n@薄荷 PM @折纸 Bot @刻度 Bot @云尺 Bot @浮标 Bot' },
  { id: 'cad-running', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.15), kind: 'result', taskId: 'T-91048', phase: 'progress',
    headline: '正在给任务详情加批次过滤。', development: { state: 'running', startedAt: min(7), runtime: 'Codex @ 琥珀演示节点', attempt: 2 } },
  { id: 'cad-submitted', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.1), kind: 'result', taskId: 'T-91247', phase: 'result',
    headline: '已提交切换项目时清空批次过滤的修改。', commit: { count: 4, branch: 'cadora/T-91247', sha: 'e2600aa', verifierId: 'cad-qa', verifierLabel: '验收-1',
      cleanup: { directories: 1, releasedMB: 1095.5 }, files: [
        { path: 'demo-ui/board/batch-filter.tsx', added: 12, deleted: 4 },
        { path: 'demo-ui/navigation/workspaces.tsx', added: 6, deleted: 1 },
        { path: 'demo-ui/state/batches.ts', added: 3, deleted: 7 },
        { path: 'demo-ui/tests/batch-reset.spec.ts', added: 36, deleted: 0 },
      ] } },
  { id: 'cad-stopped', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.05), kind: 'result', taskId: 'T-91049', phase: 'result', outcome: 'fail',
    headline: "web-typecheck 报错：Property 'tags' does not exist on type 'TaskItem'（已自动补推 1 次仍未通过，任务暂留进行中）",
    detail: "demo-ui/board/batch-filter.tsx · TS2339: Property 'tags' does not exist on type 'TaskItem'.\nweb-typecheck 退出码 2",
    development: { state: 'stopped', reason: '完成前类型检查未通过', canSubmit: true } },
  { id: 'cad-queue', conversationId: 'group:cadora', author: 'pm', at: min(0.1), kind: 'dispatch_batch',
    items: tasks.filter(task => task.projectId === 'cadora' && task.state === 'ready').map(task => ({
      taskId: task.id, title: task.title, to: task.botId ?? '', note: '', criteria: task.criteria.length,
      estimatedMinutes: dispatchMinutes[task.id],
    })) },
  { id: 'cad-handoff', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.16), kind: 'text', text: 'T-91048 我改好了，@刻度 Bot 帮我验收一下。' },
  { id: 'cad-merged', conversationId: 'group:cadora', author: 'pm', at: min(0.12), kind: 'text', text: `我把 ${knowledgeTask.id} 合并到 ${knowledgeTask.targetBranch} 了（${knowledgeTask.commitSha?.slice(0, 7)}）。` },
  { id: 'cad-summary', conversationId: 'group:cadora', author: 'pm', at: min(0.08), kind: 'text',
    text: '我已合并 T-91193，并把 T-91048 转给 @刻度 Bot 验收。' },
  {
    id: 'cad-g-progress-done', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.15), kind: 'progress', done: true,
    steps: [
      { label: '定位群聊筛选状态', state: 'done' },
      { label: '核对项目切换清理逻辑', state: 'done' },
      { label: '补充 390px 与 1280px 截图', state: 'done' },
      { label: '整理提交说明', state: 'done' },
    ],
  },
  { id: 'cad-g-reply', conversationId: 'group:cadora', author: 'bot:cad-dev', at: min(0.12), kind: 'text', text: '我已核对完项目切换后的筛选清理逻辑，@云尺 Bot 预览网格尺寸漂移的问题我也在同步排查。' },
  {
    id: 'cad-g-progress', conversationId: 'group:cadora', author: 'bot:cad-design', at: min(0.05), kind: 'progress', done: false,
    steps: [
      { label: '复现窄屏预览网格', state: 'done' },
      { label: '调查预览网格尺寸漂移', state: 'active' },
      { label: '验证 390px 手机端单行截断', state: 'todo' },
      { label: '标注网格断点和间距', state: 'todo' },
    ],
  },
  {
    id: 'cad-merge-confirmation', conversationId: 'group:cadora', author: 'pm', at: min(0.045),
    kind: 'result', taskId: exportPresetTask.id, phase: 'result', outcome: 'pass',
    unverified: exportPresetReport.unverified, acceptanceResult: exportPresetReport,
    taskTitle: exportPresetTask.title,
    unverifiedMerge: {
      runId: exportPresetReport.runId,
      totalChecks: exportPresetReport.total,
      passedChecks: exportPresetReport.items.filter(item => item.status === 'pass').length,
      unverifiedCriteria: exportPresetTask.criteria.filter(c => c.status === 'unverified').map(c => ({ id: c.id, description: c.text })),
      branch: exportPresetTask.branch,
      state: 'pending',
    },
    headline: `${exportPresetTask.title} 存在未覆盖的验收项，已暂缓自动合并`,
    detail: '检查通过，部分验收标准未验证',
    evidence: [{ kind: 'checks', label: '检查结果' }],
    actions: [{ id: 'back', label: '打回' }, { id: 'merge', label: '合并', primary: true }],
  },
  { id: 'cad-group-decision', conversationId: 'group:cadora', author: 'pm', at: min(0.06), kind: 'decision', decisionId: 'D-49-group', taskId: 'T-91049',
    question: 'T-91049 已达重试上限，接下来怎么处理？', context: '送审路由检查仍未通过，当前分支和运行记录已保留。',
    options: [
      { id: 'pause', label: '暂停排查', detail: '先核对送审路由检查的失败原因', recommended: true },
      { id: 'retry', label: '增加一次运行机会', detail: '由原开发 Bot 继续修复' },
    ] },
  {
    id: 'cad-update-anomaly', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.04),
    level: 'abnormal', taskId: 'T-91048', text: '我发现 dev 收到一笔额外推送',
    statusSummary: '我已对未关联任务的提交 7d35703 启动自动巡检，并安排 T-91048 重跑检查。',
    detail: [
      '冲突文件：2',
      '交付批次筛选与工作区切换都改到了同一处状态初始化。保留两边的重置规则后再跑验收。',
      'diff --git a/src/board/batch-filter.tsx b/src/board/batch-filter.tsx',
      '- 保留上一个工作区的筛选批次',
      '+ 切换工作区时重置筛选批次',
      'diff --git a/src/navigation/workspaces.tsx b/src/navigation/workspaces.tsx',
      '- 直接切换到新工作区',
      '+ 先清空批次，再切换到新工作区',
    ].join('\n'),
  },
  {
    id: 'cad-update-merged', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.03),
    level: 'milestone', statusSummary: '合并成功', taskId: 'T-91193', text: '我把 T-91193 合并到 dev 了（4e25825）',
  },
  {
    id: 'cad-update-retry', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.025),
    level: 'process', statusSummary: '自动合并重试', taskId: 'T-91050',
    text: '我拉取了新的交付模板分支，正在重新发起合并。',
    detail: [
      'git push: exit status 1',
      'git push origin HEAD:refs/heads/cadora/T-91050-export-template-rebuild-and-cross-workspace-batch-filter-regression-check',
      'To repo.cadora.example/demo/cadora',
      ' ! [rejected] HEAD -> cadora/T-91050 (fetch first)',
      'error: failed to push some refs to repo.cadora.example/demo/cadora',
    ].join('\n'),
  },
  {
    id: 'cad-update-cleanup', conversationId: 'group:cadora', author: 'bot:cad-ops', kind: 'text', system: true, at: min(0.02),
    level: 'process', statusSummary: '清理工作目录 2201170739字节',
    text: '我清理了 8 个工作目录、1 个临时分支，释放了 2201170739 字节空间。',
  },
  {
    id: 'cad-update-legacy', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.015),
    taskId: 'T-91050', text: '我已把交付模板写进 .cadora/rules/sample-delivery-record.md。',
  },
  {
    id: 'cad-update-knowledge', conversationId: 'group:cadora', author: 'pm', kind: 'event', at: min(0.01),
    level: 'milestone', statusSummary: '知识写入成功', taskId: 'T-91050', text: '我把 T-91050 的交付模板合并到了 dev（11c29e2）',
  },
  { id: 'cad-filter-investigation', conversationId: 'group:cadora', author: 'bot:cad-filter-investigator', at: min(0.006),
    kind: 'investigation', taskId: filterInvestigation.id, title: filterInvestigation.title,
    report: { conclusion: filterInvestigation.conclusion, reproduction: filterInvestigation.reproduction, evidence_level: 'code',
      evidence: filterEvidence.map(source => ({ task_id: source.id, note: source.label })) },
    routed: { tasks: [filterFollowUp.id], decisions: [], memories: [] } },
  { id: 'cad-guide-acceptance', conversationId: 'group:cadora', author: 'bot:cad-qa', at: min(0.008),
    kind: 'result', taskId: guideDecisionTask.id, taskTitle: guideDecisionTask.title, phase: 'result', outcome: 'pass',
    headline: '我已通过 6 项检查，交付指引可以合并。',
    acceptanceResult: guideDecisionTask.acceptanceResult,
    evidence: [
      { kind: 'screenshot', comparison: 'before', label: '改动前 · 默认展示 5 条', artifactId: 'knowledge-actual' },
      { kind: 'screenshot', comparison: 'after', label: '改动后 · 默认展示 3 条', artifactId: 'knowledge-expected' },
    ],
    actions: [{ id: 'merge', label: '确认并合并', primary: true }],
  },
  { id: 'cad-plan-archive', conversationId: 'group:cadora', author: 'bot:cad-plan', at: min(0.005), kind: 'result',
    taskId: 'T-61', phase: 'result', outcome: 'info', headline: '方案 v1 已完成，待确认', detail: archivePlanSummary },
  { id: 'cad-plan-note', conversationId: 'group:cadora', author: 'bot:cad-plan', at: min(0.004), kind: 'text',
    taskId: 'T-60', text: '我按反馈把 T-60 的方案改到了 v2，拆成 3 个开发任务。' },
  { id: 'cad-plan-ready', conversationId: 'group:cadora', author: 'bot:cad-plan', at: now, kind: 'result',
    taskId: 'T-60', phase: 'result', outcome: 'info', planVersion: 2, headline: '技术方案已完成，待确认', detail: cueClipsPlanSummary },
  { id: 'cad-mention-sample', conversationId: 'group:cadora', author: 'user', at: now + 1, kind: 'text',
    to: 'cad-dev', intent: 'mention', text: '批次筛选的空状态文案我稍后发你。' },
  { id: 'cad-mention-ack', conversationId: 'group:cadora', author: 'bot:cad-dev', at: now + 2, kind: 'text',
    to: 'user', ackOf: 'cad-mention-sample', ack: true, replyToMessageId: 'cad-mention-sample',
    text: '收到，我看到了 👀 我手上正在做 T-91048，这条不会打断它，也不会让我去改东西；要我调整的话，请到任务页点「插话」，或者跟 PM 说。' },
  { id: 'cad-p2', conversationId: 'pm:cadora', author: 'pm', at: min(6), kind: 'text', text: '我查了另外两项任务。\n\n1. T-91049 已跑满 11 次，送审路由检查仍未通过。我会等你调整重试上限。\n2. T-91048 正在验收，刻度 Bot 在检查切换项目后能否清空批次选择。' },
  { id: 'cad-p3', conversationId: 'pm:cadora', author: 'user', at: min(2), kind: 'text', text: '请验收先看工作区切换，送审选项等失败输出齐了再定。' },
  favoriteDesign('pm:cadora', min(1.71)),
  { id: 'pm:cadora-report', conversationId: 'pm:cadora', author: 'bot:cad-dev', at: min(1.69),
    kind: 'investigation', taskId: investigation.id, title: investigation.title,
    report: { conclusion: investigation.conclusion, evidence_level: 'code',
      reproduction: '切换项目时可稳定复现旧批次残留',
      evidence: [{ file: 'demo-ui/board/batch-filter.tsx', note: '批次选择存在全局状态里，没有按项目分开' }] },
    routed: { tasks: ['T-91247'], decisions: [], memories: [] } },
  batchFilterCommit('pm:cadora'),
  { id: 'cad-pm-plan-old', conversationId: 'pm:cadora', author: 'pm', at: min(0.004), kind: 'result',
    taskId: 'T-60', phase: 'result', outcome: 'info', headline: 'T-60 消息摘录 方案 v1 好了：等你确认', detail: '新增消息摘录表和接口。',
    actions: [{ id: 'approve', label: '按方案开工', primary: true }] },
  { id: 'cad-pm-plan-current', conversationId: 'pm:cadora', author: 'pm', at: min(0.003), kind: 'result',
    taskId: 'T-60', phase: 'result', outcome: 'info', headline: '方案 v2 写好了，等你拍板', detail: cueClipsPlanSummary, planVersion: 2 },
  { id: 'cad-p4', conversationId: 'pm:cadora', author: 'pm', at: min(1), kind: 'text', text: '我会盯着 T-91048 的验收结果，归档索引的草案在 KP-12 里。' },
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
  { id: 'cad-p5', conversationId: 'pm:cadora', author: 'pm', at: min(0.12), kind: 'text', text: '我已把批次索引和直接送审拆成两项，等改动就绪会在群里叫验收。' },
  { id: 'cad-p6', conversationId: 'pm:cadora', author: 'user', at: min(0.08), kind: 'text', text: '窄屏预览从三列变两列时会跳一下，帮我看看是哪条规则在抢宽度。' },
  {
    id: 'cad-progress', conversationId: 'pm:cadora', author: 'pm', at: min(0.04), kind: 'progress', done: false,
    steps: [
      { label: '核对网格与视口宽度', state: 'done' },
      { label: '调查预览网格尺寸漂移', state: 'active' },
      { label: '核对窄屏重排分支', state: 'todo' },
      { label: '整理修复方案', state: 'todo' },
    ],
  },
  {
    id: 'cad-built', conversationId: 'pm:cadora', author: 'pm', at: min(0.2), kind: 'decision', decisionId: 'D-built',
    question: '按这个草案建 2 个任务吗？', resolved: true, chosen: 'create',
    options: [{ id: 'create', label: '按这个建', detail: '' }],
    createdTasks: [{ id: 'T-91048', assignee: '折纸 Bot' }, { id: 'T-91049', assignee: '折纸 Bot' }],
  },
  {
    id: 'cad-limit', conversationId: 'pm:cadora', author: 'pm', at: min(0.3), kind: 'decision', decisionId: 'D-limit', taskId: 'T-91049',
    question: '任务已达重试上限，怎么处理？',
    context: '已使用全部 11 次运行机会，送审路由检查仍失败。可增加一次运行机会或暂停排查。',
    options: [
      { id: 'pause', label: '暂停任务，先排查', detail: '保留当前分支和运行记录', recommended: true },
      { id: 'retry', label: '增加一次运行机会', detail: '' },
    ],
  },
  {
    id: 'cad-draft', conversationId: 'pm:cadora', author: 'pm', at: min(0.4), kind: 'decision', decisionId: 'D-draft',
    question: '按这个草案建 2 个任务吗？',
    draft: {
      summary: '按工作区拆出两项改动：补充交付批次索引，以及支持草稿直接送审。',
      journey: { text: '打开一份草稿 → 点「直接送审」→ 在审核队列里看到它，批次显示正确。', needs: ['审核队列的测试账号，在「设置 → 集成」里填'] },
      tasks: [
        { title: '为待交付任务建立批次索引', assignee: '折纸 Bot',
          criteria: ['旧任务没有批次时归入未分组。', '按批次查询时保持原有排序。', '清空选择时恢复全部任务。'] },
        { title: '在草稿详情提供直接送审操作', assignee: '浮标 Bot',
          criteria: ['有预览的草稿保留确认步骤。', '送审成功后显示审核队列位置。', '送审失败时显示可展开的错误输出。'] },
      ],
    },
    options: [{ id: 'create', label: '按这个建', detail: '', recommended: true }, { id: 'revise', label: '调整草案', detail: '' }],
  },
  // 雾汐标本馆 · PM
  { id: 'm1', conversationId: 'pm:mist-tide', author: 'user', at: hr(3.2), kind: 'text', text: '展签没有插图时会留出一块空白' },
  { id: 'm2', conversationId: 'pm:mist-tide', author: 'pm', at: hr(3.1), kind: 'text', text: '我把 T-91021 给了页帆 Bot，验收时会用缺插图的展签核对 375px 布局。' },
  { id: 'm3', conversationId: 'pm:mist-tide', author: 'user', at: hr(1), kind: 'text', text: '我想把观察记录里有用的片段放进摘录册，回看时能找到原记录。' },
  { id: 'm4', conversationId: 'pm:mist-tide', author: 'pm', at: hr(0.95), kind: 'text', text: '我让珊枝 Bot 先做摘录操作和回跳的预览，确认后再开始 T-91023 的存储工作。' },
  {
    id: 'm5', conversationId: 'pm:mist-tide', author: 'bot:mist-tide-design-1', at: min(18), kind: 'prototype', taskId: 'T-91022', prototypeId: 'P-9', version: 2,
    note: '第二版将摘录入口移至记录菜单，空列表提供返回入口。', state: 'draft',
  },
  {
    id: 'm6', conversationId: 'pm:mist-tide', author: 'pm', at: min(12), kind: 'result', taskId: 'T-91021', phase: 'result', outcome: 'pass',
    headline: 'T-91021 展签插图已支持占位，等你合并',
    detail: '窄屏插图占位缩为 52px，登记操作独立成行。8 项检查通过，预览外框保留 1 项已有的基线警告。',
    evidence: [{ kind: 'screenshot', label: '展签示意 · 375px', artifactId: 'mock-shot-3-0-375' }, { kind: 'checks', label: '检查结果' }],
    actions: [{ id: 'back', label: '打回' }, { id: 'merge', label: '合并', primary: true }],
  },
  {
    id: 'm7', conversationId: 'pm:mist-tide', author: 'pm', at: min(10), kind: 'decision', decisionId: 'D-7', taskId: 'T-91016',
    question: 'T-91016 缩略图队列连续三次卡在渲染器超时，接下来如何处理？',
    options: [
      { id: 'spike', label: '先做一次调研', detail: '限时半小时，核对渲染器能否主动释放超时请求', recommended: true },
      { id: 'skip', label: '跳过这一步', detail: '跳过验收，等待你合并' },
      { id: 'continue', label: '交回页帆 Bot', detail: '再给 2 次机会' },
      { id: 'cancel', label: '取消任务', detail: '先不管这个问题' },
    ],
  },
  // 雾汐标本馆 · group: PM dispatches by @mention, bots reply in the group
  { id: 'g1', conversationId: 'group:mist-tide', author: 'pm', at: hr(3.1), kind: 'dispatch', to: 'mist-tide-dev-1', taskId: 'T-91021', title: '展签插图缺失时补占位', note: '为缺少插图的展签补占位。375px 宽度下登记按钮应保持可点击。', criteria: 3 },
  { id: 'g2', conversationId: 'group:mist-tide', author: 'bot:mist-tide-dev-1', at: hr(3.05), kind: 'text', to: 'pm', taskId: 'T-91021', text: '我先用空白展签复现插图缺失。' },
  { id: 'g3', conversationId: 'group:mist-tide', author: 'bot:mist-tide-dev-1', at: hr(2.6), kind: 'result', taskId: 'T-91021', phase: 'result', outcome: 'info', headline: '已提交 3 个文件', detail: '插图组件、展签页、中性图形占位逻辑 · 24 分钟' },
  { id: 'g4', conversationId: 'group:mist-tide', author: 'pm', at: hr(2.58), kind: 'text', to: 'mist-tide-verify-1', taskId: 'T-91021', text: '我把 T-91021 交给你验收，请重点看窄屏登记按钮。' },
  { id: 'g5', conversationId: 'group:mist-tide', author: 'bot:mist-tide-verify-1', at: hr(2.4), kind: 'result', taskId: 'T-91021', phase: 'result', outcome: 'fail', headline: 'C3 不通过：375px 下插图遮挡登记按钮', detail: '命令：pnpm test exhibit-label --viewport=375\n退出码：1\nC3 FAIL · 插图底部与登记按钮重叠 12px', evidence: [{ kind: 'screenshot', label: '重叠示意 · 375px', artifactId: 'mock-shot-3-1-375' }] },
  { id: 'g6', conversationId: 'group:mist-tide', author: 'pm', at: hr(2.39), kind: 'dispatch', to: 'mist-tide-dev-1', taskId: 'T-91021', title: '展签插图缺失时补占位', note: 'C3 没过：375px 下插图挡住了登记按钮。失败报告和截图已附上，改完再交验收。', criteria: 3, rework: true },
  { id: 'g7', conversationId: 'group:mist-tide', author: 'bot:mist-tide-dev-1', at: hr(1.2), kind: 'text', to: 'pm', taskId: 'T-91021', text: '我调整了展签插图的占位尺寸，请 @贝尺 Bot 复验登记按钮。', detail: [
      '$ pnpm test exhibit-label --viewport=375',
      'PASS · 插图占位宽度 52px，登记按钮可点击',
      '$ pnpm test exhibit-label --viewport=768',
      'PASS · 插图与登记按钮保持分行',
    ].join('\n') },
  { id: 'g8', conversationId: 'group:mist-tide', author: 'pm', at: min(55), kind: 'dispatch', to: 'mist-tide-design-1', taskId: 'T-91022', title: '标本摘录入口与浏览页设计', note: '有新页面和新交互，先出可点的原型。参考设计规范里的列表和空状态。摘录操作放在消息长按菜单里，桌面端右键也要能打开同一个菜单；摘录册页面按摘录时间倒序，每条显示原记录的发送人、所在会话和时间，点开跳回原记录并高亮两秒。空状态写清楚如何摘录，并给一个返回记录的按钮。撤下摘录要能撤销，撤销入口保留 5 秒。原型先覆盖 375 和 1280 两个宽度。', criteria: 3 },
  { id: 'g9a', conversationId: 'group:mist-tide', author: 'bot:mist-tide-design-1', at: min(30), kind: 'prototype', taskId: 'T-91022', prototypeId: 'P-9', version: 1, note: '第一版：摘录操作放在消息右上角的星标，摘录册按会话分组。', state: 'rejected', branch: 'cadora/T-91022-design', commitSha: 'b54177d5c366', site: true, screenshots: designShots(1) },
  { id: 'g11', conversationId: 'group:mist-tide', author: 'bot:mist-tide-verify-1', at: min(12), kind: 'result', taskId: 'T-91021', phase: 'result', outcome: 'pass', headline: 'T-91021 通过：8 项通过 · 1 项基线失败', detail: '已有的预览边框警告仍可复现，展签插图与登记按钮的检查均通过。', actions: [{ id: 'merge', label: '合并', primary: true }], evidence: [{ kind: 'screenshot', label: '截图对比' }, { kind: 'checks', label: '检查结果' }] },
  { id: 'g12', conversationId: 'group:mist-tide', author: 'pm', at: min(11), kind: 'text', taskId: 'T-91021', text: '我把 T-91021 的验收证据放进收件箱了，等确认合并。' },
  { id: 'g13', conversationId: 'group:mist-tide', author: 'pm', at: min(7), kind: 'dispatch', to: 'mist-tide-dev-2', taskId: 'T-91019', title: '展签预览请求偶发超时', note: '连续预览展签 20 次 P95 要低于 1.5s；预览服务不可用时 3 秒内返回可读错误。', criteria: 2 },
  { id: 'g14', conversationId: 'group:mist-tide', author: 'bot:mist-tide-dev-2', at: min(6), kind: 'text', to: 'pm', taskId: 'T-91019', text: '我准备让预览客户端先终止超时请求，再用样例展签检查耗时。' },
  { id: 'g15', conversationId: 'group:mist-tide', author: 'pm', at: min(5.9), kind: 'event', text: '我已批准 T-91019 的开工合约，请 @砾印 Bot 先验证渲染超时。' },
  { id: 'g16', conversationId: 'group:mist-tide', author: 'pm', at: min(3), kind: 'text', to: 'mist-tide-verify-1', taskId: 'T-91020', text: '我把 T-91020 交给你验收，C2 请先手工检查草稿归档行为。' },
  { id: 'g17', conversationId: 'group:mist-tide', author: 'bot:mist-tide-verify-1', at: min(2.5), kind: 'text', to: 'pm', taskId: 'T-91020', text: '我先用一条有归还日期的借展申请跑验收。' },
  { id: 'g-design-progress', conversationId: 'group:mist-tide', author: 'bot:mist-tide-design-1', at: min(2), kind: 'result', phase: 'progress',
    taskId: 'T-91034', designVersion: 1, headline: '正在对比手机和电脑上的两种分组方案。' },
  { id: 'g10', conversationId: 'group:mist-tide', author: 'bot:mist-tide-design-1', at: min(1.5), kind: 'prototype', taskId: 'T-91022', prototypeId: 'P-9', version: 2, note: '已完成手机和电脑端的标本摘录改版。长按记录即可摘录，摘录册按时间倒序排列，撤下摘录后 5 秒内可撤销。', state: 'draft', branch: 'cadora/T-91022-design', commitSha: 'e300c0bfcb7d', site: true, screenshots: designShots(2) },
  { id: 'g-design-approved', conversationId: 'group:mist-tide', author: 'bot:mist-tide-design-1', at: min(1), kind: 'prototype',
    taskId: 'T-91017', prototypeId: 'P-17', version: 1, state: 'approved', branch: 'cadora/T-91017', commitSha: 'bf92658060',
    handoffBotId: 'mist-tide-dev-1', review: '已通过。摘录册为空时可返回记录，存在摘录时可直接跳回原记录。',
    note: '已完成摘录册列表和空状态设计。手机端可单手返回记录，电脑端可并排查看摘录内容和原记录。', screenshots: designShots(1).slice(2) },
  {
    id: 'g9', conversationId: 'group:mist-tide', author: 'pm', at: now, kind: 'text',
    taskId: pausedRun.taskId, text: '我暂缓给 @页帆 Bot 派工，本地暂停到期后会自动重新排队。',
    quota: {
      reminderId: quotaReminder.id, target: quotaReminder.quotaTarget!, botId: pausedRun.botId!,
      taskIds: quotaReminder.affectedTasks!.map(task => task.id), runId: pausedRun.id,
      reason: '两次运行均在 4 分钟内退出且无提交', waitMinutes: 45,
    },
  },
  // 砂铃巡星台 · 本轮巡星报告
  { id: 'a1', conversationId: 'pm:sand-bell', author: 'user', at: hr(6), kind: 'text',
    text: '昨晚的巡星报告里有两个同名目标，能标出它们各自来自哪份星表吗？' },
  { id: 'a2', conversationId: 'pm:sand-bell', author: 'pm', at: hr(5), kind: 'result', taskId: 'T-91004', phase: 'result', outcome: 'pass',
    headline: '报告已显示候选目标的星表来源', detail: '两份样例星表的重复名称均可区分，来源字段已随报告写入。' },
  { id: 'a3', conversationId: 'group:sand-bell', author: 'pm', at: hr(5.8), kind: 'dispatch', to: 'sand-bell-dev-1', taskId: 'T-91004',
    title: '在巡星报告中标注星表来源', note: '每个候选目标记录星表别名和条目编号，缺失时显示占位。', criteria: 1 },
  { id: 'a4', conversationId: 'group:sand-bell', author: 'bot:sand-bell-dev-1', at: hr(5.7), kind: 'text',
    text: '我用晨弧和暮弧两份样例星表复现了同名目标。' },
  { id: 'a5', conversationId: 'group:sand-bell', author: 'bot:sand-bell-dev-1', to: 'sand-bell-pm', at: hr(5.5), kind: 'text',
    text: '我已给 T-91004 补上星表别名和编号，请复核缺少来源的那条报告。' },
  { id: 'a6', conversationId: 'group:sand-bell', author: 'user', at: hr(5.4), kind: 'text',
    text: '我还想核对一下手机上较长的星表名。' },
  { id: 'a7', conversationId: 'group:sand-bell', author: 'bot:sand-bell-dev-1', at: hr(5.3), kind: 'text',
    text: '我验证了长名称会折行，条目编号也能完整复制。', detail: '样例路径：observations/catalogues/evening-arc/outer-ring.demo.json' },
  { id: 'a8', conversationId: 'group:sand-bell', author: 'pm', at: hr(5), kind: 'event', taskId: 'T-91004', level: 'milestone',
    text: '我把 T-91004 合并到 main 了，复核样例已收进巡星手册。' },
  // inbox bot
  { id: 'i1', conversationId: 'inbox', author: 'inbox', at: hr(1), kind: 'text', text: '雾汐标本馆有一版摘录原型和一条展签改动待确认，砂铃巡星台的报告已归档。' },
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
<header><span>摘录册</span><span style="color:var(--muted);font-weight:400;font-size:13px">12 条</span></header>
<div class="tabs"><span class="tab on" onclick="show(true)">全部</span><span class="tab" onclick="show(false)">空状态预览</span></div>
<div id="list" class="list">
<div class="item"><div class="who">页帆 Bot · 第一轮观测</div>北窗展台的蓝纹标本已换上编号牌。</div>
<div class="item"><div class="who">贝尺 Bot · 第二轮观测</div>潮线观察记录已补上水位刻度。</div>
<div class="item"><div class="who">纸鲸演示员 · 第三轮观测</div>备用展签已放入演示目录，复核时按展区查看。</div>
</div>
<div id="empty" class="empty" style="display:none">还没有摘录的消息<br>在聊天里长按一条记录就能摘录<br><button>返回记录</button></div>
<script>function show(a){document.getElementById('list').style.display=a?'grid':'none';document.getElementById('empty').style.display=a?'none':'block';document.querySelectorAll('.tab').forEach((t,i)=>t.classList.toggle('on',a?i===0:i===1))}</script>
</body></html>`

export const knowledge: Record<string, KnowledgeView> = {
  cadora: projectKnowledge,
  'mist-tide': {
    sha: '2c79d690', at: min(6), issues: [],
    docs: [
      { id: 'direction', group: 'direction', title: '雾汐标本馆方向', path: '.cadora/direction.md', status: 'current', paths: [], summary: '整理潮线观察、标本展签和借展申请',
        body: '## 近期目标\n- 展签可在窄屏独立预览\n- 从观察记录摘录关键片段\n- 借展归还日期可生成提醒' },
      { id: 'spec/observation', group: 'spec', title: '观察记录编号', path: '.cadora/specs/observation.md', status: 'current', paths: ['demo/observations/'],
        summary: '展区和观测批次共同构成记录键', body: '样例记录采用 `north-window/morning` 格式，摘录保留原记录键以便回跳。' },
      { id: 'spec/preview', group: 'spec', title: '展签预览缓存', path: '.cadora/specs/preview.md', status: 'current', paths: [],
        summary: '只在同一展区复用预览结果', body: '切换展区时取消旧请求。未完成的渲染以中性插图占位。' },
      { id: 'design/exhibits', group: 'design', title: '窄屏展签排布', path: '.cadora/design/exhibits.md', status: 'current', paths: [],
        summary: '插图与登记操作分行展示', body: '插图加载失败时保留固定高度。登记操作独立占据一行。' },
      { id: 'design/t-91022', group: 'design', title: '摘录册浏览规范', path: '.cadora/design/t-91022.md', status: 'current', paths: [],
        summary: '摘录以观察时间倒序排列', body: '摘录操作放在记录菜单。摘录卡显示展区和日期，点击跳回原记录。' },
      { id: 'decision/preview-size', group: 'decision', title: '展签先提供两种预览尺寸', path: '.cadora/decisions/preview-size.md', status: 'accepted', paths: [],
        summary: '首版提供窄版和横版', body: '两种尺寸共用同一份展签正文。没有适配横版的插图沿用中性占位。' },
      { id: 'rule/inline-drafts', group: 'rule', title: '标本草案应在同页确认', path: '.cadora/rules/inline-drafts.md', status: 'accepted', paths: [],
        summary: '草案确认保留当前展区与滚动位置', body: '取消后返回原草案行，保留尚未保存的展签字段。' },
    ],
    proposals: [
      { id: 'KP-21', projectId: 'mist-tide', path: '.cadora/rules/inline-drafts.md', title: '标本草案应在同页确认', kind: '规则', source: 'pm', state: 'open', originTaskId: 'T-91018', created: min(40),
        reason: '草案确认保留当前展区与滚动位置', content: '# 标本草案应在同页确认\n\n保存前展示展区、批次和变更字段。确认或取消后回到原草案行。' },
      { id: 'KP-20', projectId: 'mist-tide', path: '.cadora/design/t-91022.md', title: '摘录册浏览规范', kind: '设计规范', source: 'design', state: 'approved',
        taskId: 'T-91022', originTaskId: 'T-91022', reviewer: '纸鲸演示员', reviewed: min(170), created: min(180),
        reason: '在 T-91022 核对了摘录入口与空状态', content: '# 摘录册浏览规范\n\n摘录按观察时间倒序，空列表提供返回记录的入口。' },
    ],
  },
  'sand-bell': {
    sha: 'ac458de', at: hr(5), issues: [],
    docs: [
      { id: 'direction', group: 'direction', title: '巡星台观测方向', path: '.cadora/direction.md', status: 'current', paths: [],
        summary: '用样例星表生成可复核的巡星报告', body: '每日巡查整理候选目标，报告随附星表别名、条目编号和观测批次。' },
      { id: 'spec/catalogue', group: 'spec', title: '巡星报告标注星表来源', path: '.cadora/specs/catalogue.md', status: 'current', paths: ['observations/'],
        taskId: 'T-91004', summary: '同名目标按星表编号区分', body: '## 展示\n来源显示为「星表别名 / 条目编号」。缺少来源的旧记录显示「来源待补」。' },
    ],
    proposals: [
      { id: 'KP-31', projectId: 'sand-bell', path: '.cadora/rules/catalogue-alias.md', title: '星表别名采用固定短名', kind: '规则', state: 'open', source: 'pm',
        created: hr(4), originTaskId: 'T-91004', reason: '避免巡星报告的来源字段跨三行', content: '# 星表别名\n\n晨弧与暮弧星表各使用固定短名，原始名称留在星表详情。' },
    ],
  },
}
