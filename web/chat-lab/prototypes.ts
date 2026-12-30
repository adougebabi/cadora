import type { ComponentType } from 'react'
import type { Task, Message, InboxItem } from '../src/lib/types'

// Both application routes and standalone prototypes are registered locally.
export type PreviewData = { tasks: Task[]; messages: Message[]; inbox: InboxItem[] }
type Prototype = {
  id: string
  name: string
  route: `/${string}`
  checks: string[]
  prepare?: (db: PreviewData) => void
  load?: () => Promise<{ default: ComponentType }>
}
export const prototypes: Prototype[] = [
  {
    id: 'board',
    name: '任务看板',
    route: '/p/cadora/group?tab=board',
    checks: ['任务状态可辨认', '点击任务能进入详情', '返回后仍在看板'],
  },
  {
    id: 'running',
    name: '看板 · 进行中',
    route: '/p/cadora/group?tab=board&status=running',
    checks: ['显示进行中筛选', '清除条件后恢复全部任务'],
  },
  {
    id: 'task',
    name: '任务详情 · 待合并',
    route: '/p/cadora/task/T-91324',
    checks: ['看清任务目标和状态', '能找到验收依据', '主要操作在窄屏可达'],
  },
  {
    id: 'done',
    name: '任务详情 · 已完成',
    route: '/p/cadora/task/T-91193',
    checks: ['能区分已完成与待确认', '可回看交付记录'],
  },
  {
    id: 'inbox',
    name: '收件箱',
    route: '/inbox',
    checks: ['能识别来源项目', '能进入对应事项', '能切换已处理记录'],
  },
  {
    id: 'empty-inbox',
    name: '收件箱 · 空状态',
    route: '/inbox',
    checks: ['无残留待处理项', '空态文案说明当前状态'],
    prepare(db) {
      db.inbox = []
    },
  },
  {
    id: 'knowledge',
    name: '项目规范',
    route: '/p/cadora/knowledge',
    checks: ['能找到文档', '能打开正文并返回'],
  },
  {
    id: 'automation',
    name: '自动化',
    route: '/p/cadora/automations',
    checks: ['能识别启用状态', '能查看运行记录', '能打开并取消新建流程'],
  },
  {
    id: 'project',
    name: '项目设置',
    route: '/p/cadora/settings',
    checks: ['项目上下文清楚', '可切换设置分组'],
  },
  { id: 'settings', name: '个人设置', route: '/settings', checks: ['入口层级清楚', '能返回项目'] },
  { id: 'spaces', name: '空间管理', route: '/spaces', checks: ['空间状态清楚', '能找到接入入口'] },
  {
    id: 'answer',
    name: '独立组件 · 逐条答复',
    route: '/prototype/answer',
    checks: ['推荐不代表已选择', '补充说明可编辑', '确认后仅显示本地回执'],
    load: () => import('./AnswerPrototype'),
  },
]
export const prototypeFor = (id: string | null | undefined) => prototypes.find((p) => p.id === id)
