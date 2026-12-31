// The studio and the isolated frame share one URL contract.
export const presets = [
  ['field', '长图模拟', '依据截图重建的混合会话。原始报错和多轮重试均保留，内容为模拟数据。', 0],
  ['pm-turns', '跨端阅读', '同一组问答，比较消息间距、任务链接、对话边界。可切换群聊和 PM。', 0],
  [
    'pm-density',
    'PM 密集长文',
    '同一批模拟任务。点正文编号查看详情，明确选项在卡片中处理。简述为手写示例。',
    0,
  ],
  ['pm-reading', 'PM 长对话', '同一段模拟私聊里，查看长回复、团队调查和重复提醒如何衔接。', 0],
  ['review', '分散待办', '在实验版群聊左边缘悬停，点实心圆定位待办，空心圆回看历史。', 0],
  ['mixed', '多任务并行', '多轮验收、交接与等待穿插，末尾保留一次人工决策。', 96],
  ['live', '修复进行中', '同一条 T-810，观察两条明确原因和跨任务交接。', 0],
  ['closed', '修复后回看', '与进行中共用前半段。检查折叠边界、引用和最终回执。', 0],
  ['retry', '连续打回', '同一任务经历多轮复验，检查历史原因是否丢失。', 56],
  ['logs', '环境异常', '超时、原始路径、无截图、空错误。不把环境异常解读成功能缺陷。', 32],
  ['noise', '高频过程', '连续过程、合并、依赖等待与里程碑。', 120],
  ['family', '父子任务', '一项需求拆成设计、实现和验收，按依赖顺序交接。', 48],
  ['talk', '日常交流', '用户追问、成员提及、长回复和引用。', 24],
  ['questions', '多轮决策', '推荐项、历史答复和未决问题混排。', 36],
  ['history', '跨日历史', '模拟多天执行，在日期边界检查分组与折叠。', 360],
  ['stress', '极限长会话', '默认 1000 条，检查长列表、滚动和高频验收。', 1000],
  ['all', '仓库原始样本', '保留原有演示数据，群聊与 PM 分别使用各自的消息。', 0],
  ['dispatch', '任务派发', '单条、批量、空批次、极长标题和工时边界。', 0],
  ['verify', '验收与合并', '运行、通过、打回、证据缺失和人工合并。', 0],
  ['dev', '开发与提交', '运行中、中止、无文件、未知验收成员和大量文件。', 0],
  ['plans', '方案与答复', '不同版本的方案、草案、选择项与已处理决策。', 0],
  ['media', '原型与调查', '历史版本、当前原型、调查结论与缺失数据。', 0],
  ['status', '系统与额度', '额度恢复、合并、冲突、无任务编号的系统过程。', 0],
  ['waiting', '依赖与阻塞', '等待正常运行的前置任务、依赖失败和已取消依赖，检查告警是否准确。', 0],
  ['limits', '验收边界', '单项、50 项全失败、仅未验证、基线失败、证据不完整和需要人工介入。', 0],
  ['cards', '卡片生命周期', '用户答复、超长选项、历史决策、旧原型与新版本。', 0],
  ['empty', '暂无消息', '空会话、首次输入和恢复默认样本。', 0],
  ['edge', '文本与错误', '极长文本、失效引用、发送失败、回复中断和并发进度。', 0],
] as const
export type Scene = (typeof presets)[number][0]
export type Channel = 'group' | 'pm'
export const isPreset = (key: string) => presets.find((p) => p[0] === key) ?? presets[0]
export function bounded(value: string | null, fallback: number, min: number, max: number) {
  const n = Number(value)
  return value && Number.isSafeInteger(n) ? Math.max(min, Math.min(max, n)) : fallback
}
export function settings(search: URLSearchParams) {
  const preset = isPreset(search.get('scene') ?? '')
  const count = preset[3] ? bounded(search.get('n'), preset[3], 12, 1500) : 0
  const seed = bounded(search.get('seed'), 810, 1, 99999999)
  const channel: Channel = search.get('chat') === 'pm' ? 'pm' : 'group'
  return { scene: preset[0], count, seed, channel }
}
