import type { SlotRun, Space } from '@/lib/types'

export function withSpaceProjectRuns(spaces: Space[]): Space[] {
  const now = Date.now()
  const otherRun: SlotRun = {
    runId: 'R-t746-other', taskId: 'T-91019', projectId: 'mist-tide', projectName: '雾汐标本馆',
    projectKnown: true, title: '展签预览请求偶发超时',
    kind: 'dev', startedAt: now, lastActivity: now, stalled: false,
  }
  const currentRun: SlotRun = {
    ...otherRun, runId: 'R-t746-current', taskId: 'T-91048', projectId: 'cadora', projectName: 'cadora', title: '看板按交付批次筛选',
  }
  const mergeRun: SlotRun = {
    ...otherRun, runId: 'R-t746-other-merge', taskId: 'T-91021', title: '展签插图缺失时补占位', kind: 'integrate',
  }
  const mixedOtherRun: SlotRun = {
    ...otherRun, runId: 'R-t746-mixed-other', taskId: 'T-91020', title: '为借展申请生成提醒', kind: 'verify',
  }
  const currentMerge: SlotRun = {
    ...currentRun, runId: 'R-t746-current-merge', taskId: 'T-91049', title: '给草稿增加直接送审选项', kind: 'integrate',
  }
  const scenarios: Record<string, Partial<Space>> = {
    'demo-node-amber': {
      name: 'T-746 他项目满占空间',
      slots: 1, slotsUsed: 1, mergeSlots: { limit: 1, used: 1, queued: 2 },
      running: [otherRun, mergeRun],
      runningByProject: { 'mist-tide': 1 }, runningUnknown: 0,
    },
    'demo-node-ivory': {
      name: 'T-746 多项目运行空间',
      slots: 2, slotsUsed: 2, mergeSlots: { limit: 1, used: 1, queued: 0 },
      running: [currentRun, mixedOtherRun, currentMerge],
      runningByProject: { cadora: 1, 'mist-tide': 1 }, runningUnknown: 0,
    },
    'demo-node-slate': {
      name: 'T-746 归属未知空间',
      state: 'online', slots: 1, slotsUsed: 1, mergeSlots: null,
      running: [{ ...otherRun, runId: 'R-t746-unknown', taskId: 'T-t746-unknown', title: '', projectId: '', projectName: '未知', projectKnown: false }],
      runningByProject: {}, runningUnknown: 1,
    },
  }
  return spaces.map(space => ({ ...space, ...scenarios[space.id] }))
}
