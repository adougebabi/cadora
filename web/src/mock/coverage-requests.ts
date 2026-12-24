import type { AutomationItem } from '@/lib/types'

export const coverageErrors = {
  groupTimelineError: '群聊记录暂时无法读取',
  pmTimelineError: 'PM 会话记录暂时无法读取',
  boardFiltersError: '任务索引暂时无法读取',
  taskDetailError: '任务详情暂时无法读取',
  prototypePreviewError: '原型存储暂时不可用',
  acceptanceDecisionError: '验收结果已更新，请查看当前任务',
  mergeConfirmationError: '合并队列暂时不可用',
  groupPlanError: '群聊关联的方案文档暂时不可用',
  pmPlanError: 'PM 关联的方案文档暂时不可用',
  groupDecisionError: '拍板记录暂时无法保存',
  pmDecisionError: 'PM 的拍板记录暂时无法保存',
  pmDraftError: '草案分派暂时无法保存',
  automationsError: '自动化计划暂时无法读取',
  automationFormError: '无法保存自动化，调度器正在维护',
  switchControlsError: '无法保存自动化启停状态',
  settingsProjectsError: '项目目录暂时无法读取',
  modelTiersError: '模型档位暂时无法读取',
  knowledgeEditError: '暂时无法写入知识库，请在仓库恢复后重试',
  queryErrorLongText: '引擎列表同步失败。控制面已保留上次读取的配置，暂未能连接归档节点核对实例状态。\n请等待归档节点同步完成，再重试读取。若仍失败，请在空间设置里查看节点最近一次心跳。',
  inboxListError: '收件箱暂时无法读取',
  slotsError: '空间节点未确认槽位更新，请稍后重试',
  workflowError: '工作流设置暂时无法保存',
  newProjectError: '指定空间暂时无法访问这个仓库，请检查仓库授权',
  setupDocsError: '仓库托管服务暂时无法读取项目说明',
  selectControlsError: '无法从仓库读取目标分支',
} as const

export const coverageDelays = {
  automationsLoading: 4_000,
  automationFormLoading: 2_000,
  switchControlsLoading: 2_000,
  taskRunLoading: 4_000,
  setupDocsDisabled: 2_000,
  developmentRunDisabled: 2_000,
} as const

export const coverageEmpty = {
  settingsProjectsEmpty: [],
  spacesEmpty: [],
} as const

export const automationsLongText: Partial<AutomationItem> = {
  prompt: '对照发布批次核对当天合入的任务，标出还没有验收证据的条目。\n整理需要复查的手机和桌面截图，附上预览地址及任务链接，最后列出明天优先复查的工作。',
  lastStatus: 'failed',
  lastError: '归档节点在报告生成期间断开，已保留本轮产生的截图和各检查项的日志。\n网络恢复后，请从同一交付批次重跑汇报，并核对补传的截图仍能打开。',
}

export const automationsNumericLimits = [
  { id: 't769-index-refresh', name: '交付索引刷新', minutes: 30 },
  { id: 't769-archive-review', name: '归档保留例行复查', minutes: 10_080 },
] as const

export const switchControlsUnknown: AutomationItem = {
  id: 't769-archived-schedule',
  name: '旧归档状态同步',
  kind: 'pm_prompt',
  source: 'user',
  toggleable: true,
  scheduleText: '每天 18:00',
}

export const taskEvidenceError = {
  checks: [],
  screenshots: [],
  screenshotIssue: '验收已保存检查日志，但截图归档失败：空间在上传改动后截图时断开。请重新运行截图检查。',
}

export const taskEvidenceUnknown = {
  checks: [],
  screenshots: [],
  acceptanceResult: { runId: 'R-91020-1', state: 'running' as const, current: 2, total: 4 },
}
