export const frameworkProjects = [
  { id: 'research', name: 'Cadora · 研发项目', group: 'Cadora · 项目组', title: 'Cadora · 研发项目组', preview: 'PM: T-50 写入规则：任务规则模板…', time: '8分钟前', members: '4 个智能体在线', blocked: 1, running: 2 },
  { id: 'mobile', name: '移动端 · 迭代项目', group: '移动端 · 项目组', title: '移动端 · 迭代项目组', preview: '移动端 PM: 需求确认与拆解…', time: '20分钟前', members: 'PM、Codex、iOS', blocked: 0, running: 1 },
  { id: 'operations', name: '运营自动化项目', group: '运营自动化 · 项目组', title: '运营自动化 · 项目组', preview: 'PM: 已整理本周自动化需求', time: '35分钟前', members: 'PM、Codex', blocked: 0, running: 0 },
]

export type FrameworkProject = (typeof frameworkProjects)[number]
export type Lane = 'todo' | 'design' | 'running' | 'merge'

export interface FrameworkTask {
  id: string
  title: string
  lane: Lane
  intervention?: boolean
  limit?: number
  checks?: number
  progress?: number
  command?: string
}

export const frameworkTasks: FrameworkTask[] = [
  { id: 'T-20', title: '任务详情加跳过设计', lane: 'todo', intervention: true, limit: 11, checks: 6 },
  { id: 'T-48', title: '任务卡片与详情显示标签并筛选', lane: 'running', progress: 75, command: 'bash test_dir=$(find /tmp -name cadora)' },
]

export const retryOutput = [
  '$ go test ./internal/api/queue_test.go -v',
  '=== RUN   TestQueueSkipDesign',
  "     queue_test.go:42: expected queue status 'skipped', got 'pending'",
  '--- FAIL: TestQueueSkipDesign (0.45s)',
  'FAIL',
  'exit status 1',
].join('\n')

export const dispatchCriteria = [
  '关闭设计后，任务直接进入待开发队列',
  '开启设计后，任务仍需经过设计确认',
  '已有任务的队列状态保持一致',
  '队列测试通过并附上运行结果',
]
