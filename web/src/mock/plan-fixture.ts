import type { Message, PlanVersion, Task } from '@/lib/types'

export function interleavePlanRounds(tasks: Task[], now: number) {
  const clips = tasks.find(task => task.id === 'T-60')
  const archive = tasks.find(task => task.id === 'T-61')
  if (!clips?.plan?.history?.[0] || !archive?.plan) throw new Error('Missing mock plans T-60 or T-61')

  const { history: clipsHistory, ...second } = clips.plan
  const archiveFirst = archive.plan
  function write(task: Task, source: PlanVersion, created: number, approach: string) {
    task.updatedAt = created
    const round = {
      ...source,
      created,
      plan: { ...source.plan, approach },
    }
    const history = source.version === 1 ? [] : task.planRounds ?? []
    task.planRounds = [...history, round]
    task.plan = { ...round, history }
  }

  write(clips, clipsHistory[0], now - 180_000, '摘录初稿按消息编号记录来源，存储位置待确认。')
  write(archive, archiveFirst, now - 120_000, '归档查询按归档时间和记录编号生成分页游标。')
  write(clips, second, now - 60_000, '摘录修订稿使用独立的 cue_clips 表，按用户和消息编号去重。')
  write(archive, { ...archiveFirst, version: 2, runId: 'R-61-2' }, now, '归档修订稿将筛选条件写入游标，切换筛选后从第一页读取。')
}

const clipChecks = [
  ['首次摘录', '在项目群聊中选中一条普通消息，打开操作菜单并点击摘录。', '插入一条包含当前用户、消息编号和创建时间的记录。', '摘录册顶部出现新记录，点击后定位到原消息。'],
  ['重复提交', '在第一条请求返回前再次提交同一条消息，保留两次响应。', '唯一索引冲突时读取已存在的记录，返回相同的创建时间。', '刷新摘录册后只显示一条记录，排序位置没有变化。'],
  ['多人摘录', '让同一项目的两位成员分别摘录同一条消息。', '以用户和消息编号组成联合键，两位成员各有一条记录。', '一位成员撤下摘录后，另一位仍能在自己的摘录册中找到它。'],
  ['私聊来源', '在与项目经理的私聊中摘录一条带有回复引用的消息。', '只保存原消息编号，读取时按会话权限解析引用。', '列表显示本人可读的消息摘要，其他成员的列表不出现私聊内容。'],
  ['消息编辑', '先摘录一条带日期的通知，再由作者修正通知日期。', '读取时按消息编号关联当前正文，保留原摘录时间。', '再次进入摘录册时显示新日期，记录的排序位置不变。'],
  ['并发写入', '在两个浏览器标签页中同时摘录不同会话的消息。', '两次提交分别写入，按服务端创建时间排序。', '打开列表能看到两条消息，每条记录都能回到对应会话。'],
  ['按时间翻页', '准备多页摘录，记录第一页末尾的消息编号，再向下翻页。', '按创建时间与记录编号倒序读取，用上一页末条作为下一页边界。', '第一页末条不会重复，时间相同的记录没有遗漏。'],
  ['翻页时新增', '停在列表第二页，从另一标签页摘录一条新消息后继续翻页。', '沿用已有游标读取更早的记录，新增记录留给下一次首屏查询。', '连续翻页没有重复，回到顶部刷新后出现新增消息。'],
  ['撤下摘录', '在摘录册中选择一条来自群聊的消息并点击撤下。', '按当前用户和消息编号删除关联记录，保留会话原文。', '刷新后列表不再显示这条摘录，群聊中仍能找到原消息。'],
  ['网络重试', '在写入成功但响应丢失时重新发送同一笔摘录请求。', '按唯一键查回第一次提交的记录，并返回已有编号。', '客户端结束等待状态，刷新后仍只有一条摘录。'],
  ['重新摘录', '先撤下一条摘录，随后再次摘录同一条消息。', '为这次操作生成新的创建时间，不复用上一次撤下前的排序位置。', '重新摘录的消息排在最上方，原有条目没有重复。'],
  ['跨项目查询', '在两个项目中分别摘录一条标题相同的消息，再切换当前项目。', '列表查询按项目过滤会话，结合当前用户编号查找摘录。', '每个项目仅显示本项目的摘录，点击后回到正确的会话。'],
  ['长消息预览', '摘录一条包含多段文字和代码的长消息，并从摘录册查看原文。', '列表仅返回预览片段和来源信息，完整正文由会话接口提供。', '预览末尾提示内容截断，进入原消息可以阅读完整代码。'],
  ['附件消息', '选中一条包含图片和说明文字的消息，摘录后关闭原会话。', '记录来源消息编号，附件地址由读取时的访问权限决定。', '列表可见说明文字，重新进入来源会话后可以打开图片。'],
  ['空列表', '使用尚未摘录消息的账号首次进入摘录册。', '查询返回空记录集合，不生成下一页游标。', '页面显示空状态，新增第一条摘录后列表正常更新。'],
  ['末页处理', '构造恰好两页数据，顺序读取第二页的最后一条记录。', '查询额外读取一条以判断是否存在下一页，末页不返回游标。', '滚动到底部停止加载，最后一条消息可以正常打开。'],
  ['无效游标', '提交缺少记录编号的游标，再用原始查询条件重试。', '先校验游标字段，拒绝不完整的分页请求。', '客户端收到可识别的参数错误，重新加载第一页后可以继续翻页。'],
  ['权限变化', '摘录项目消息后移除该成员的项目访问权限，再读取列表。', '先校验会话成员身份，再获取消息摘要和来源链接。', '已失去访问权限的成员看不到原文，其他项目的摘录仍可读取。'],
  ['迁移回滚', '在测试库建表并写入样例摘录，备份记录后执行回滚。', '撤销摘录索引和关联表，保留原消息表及会话成员数据。', '会话历史仍可正常访问，重新迁移后可以恢复备份记录。'],
]

export function addThirdPlanRound(tasks: Task[], now: number) {
  const task = tasks.find(task => task.id === 'T-60')
  if (!task?.plan) throw new Error('Missing mock plan T-60')
  const { history = [], answers, ...second } = task.plan
  const checks = clipChecks.flatMap(([title, steps, storage, result]) => [
    `### ${title}`, `操作：${steps}`, `存储：${storage}`, `预期：${result}`,
  ])
  second.plan = { ...second.plan, approach: [second.plan.approach, ...checks].join('\n\n') }
  task.updatedAt = now
  task.plan = {
    ...second,
    version: 3,
    runId: 'R-60-3',
    created: now,
    answers,
    history: [...history, second],
    plan: {
      ...second.plan,
      summary: '摘录册采用游标分页，每页 50 条。',
      approach: '游标由摘录时间和记录 ID 组成，按这两个字段倒序翻页。',
      questions: second.plan.questions?.slice(1),
      answer_outcomes: [
        ...(second.plan.answer_outcomes ?? []),
        { answer_id: 2, adopted: true, applied: '摘录册接口按游标分页，每页 50 条。' },
      ],
    },
  }
}

// Advance the queued rewrite on the next visit to group chat so the reader can
// spend any amount of time in the historical document before the new card arrives.
export function finishPlanRewrite(tasks: Task[], now: number): Message | undefined {
  const task = tasks.find(task => task.id === 'T-60')
  if (task?.state !== 'ready' || task.plan?.version !== 3) return
  const { history = [], answers = [], plan, runId, version, created, feedback } = task.plan
  const previous = { version, runId, created, plan, feedback }
  const summary = '摘录册切换筛选条件时从第一页重新加载。'
  const applied = '切换筛选条件后清空游标，按新条件重新读取第一页。'
  const outcomes = answers.filter(answer => answer.version === version).map(answer => ({
    answer_id: answer.id, adopted: true, applied,
  }))
  task.plan = {
    version: 4, runId: 'R-60-4', created: now, answers, history: [...history, previous],
    plan: {
      ...plan,
      summary,
      approach: `${plan.approach}\n\n${applied}`,
      answer_outcomes: [...(plan.answer_outcomes ?? []), ...outcomes],
    },
  }
  task.state = 'awaiting_approval'
  task.updatedAt = now
  return {
    id: 'cad-plan-ready-4', conversationId: 'group:cadora', author: 'bot:cad-plan', at: now,
    kind: 'result', taskId: task.id, planVersion: 4, phase: 'result', outcome: 'info',
    headline: '方案 v4 已完成，待确认', detail: summary,
  }
}

// Show an older message against the current task detail without adding a second demo card.
export function withHistoricalPlan(messages: Message[]): Message[] {
  if (new URLSearchParams(globalThis.location?.search).get('plan') !== 'historical') return messages
  return messages.map(message => {
    if (message.kind !== 'result' || message.id !== 'cad-plan-ready') return message
    return {
      ...message,
      planVersion: undefined,
      headline: '方案 v1 已完成，待确认',
      detail: '新增消息摘录表和接口。',
    }
  })
}
