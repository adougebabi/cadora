export const fixture = [
  ['T-206', 'triage', '收藏功能上线'],
  ['T-207', 'done', '收藏接口'],
  ['T-208', 'verifying', '收藏夹页面'],
  ['T-209', 'integrating', '消息长按菜单'],
  ['T-210', 'parked', '收藏同步', '同步检查失败'],
  ['T-211', 'canceled', '收藏导出', '本期暂缓导出'],
].map(([id, state, title, parkedReason], i) => ({
  id, state, title, parkedReason, projectId: 'cc', kind: i ? 'dev' : 'parent',
  parentId: i ? 'T-206' : undefined, criteria: [], deps: [], reworkCount: 0, flags: [], updatedAt: Date.now(),
}))
