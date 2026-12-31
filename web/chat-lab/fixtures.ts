import { denseReplies, readingDrafts } from './pm-density.ts'
import type { AcceptanceResult, Author, Message, Task, TaskState, TextMessage } from '../src/lib/types.ts'
import { chatCoverageScenarios as variants } from '../src/mock/coverage-chat.ts'
import type { settings } from './catalog.ts'

type Config = ReturnType<typeof settings>
type Data = { messages: Message[]; tasks: Task[] }
type PartialMessage<M = Message> = M extends Message ? Omit<M, 'id' | 'conversationId' | 'at'> : never
const dev = 'bot:cad-dev',
  qa = 'bot:cad-qa'
const titles = [
  '问题反馈列表页',
  '摘录来源跳转',
  '移动端底部操作栏',
  '归档查询分页',
  '交付批次筛选',
  'Issue 自动补标签',
  '未读消息同步',
  '恢复上次阅读位置',
  '空列表引导',
  '工作区切换',
]
const errors = [
  '空列表没有提示',
  '失败记录缺少重试按钮',
  '切换项目后仍显示原来的批次',
  '来源删除后仍可点击',
  '窄屏下提交按钮被遮挡',
]
const log = [390, 500, 768, 1024, 1280, 1440]
  .map(
    (w) =>
      '/#/p/demo/settings?tab=feedback&state=empty · ' +
      w +
      'px · locator.waitFor: Timeout 10000ms exceeded. [data-issue-error] 未就绪',
  )
  .join('\n')

function random(seed: number) {
  let state = seed
  return (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 4294967296) * n)
  }
}

function verification(
  runId: string,
  round: number,
  total: number,
  reasons: string[],
  env = false,
): AcceptanceResult {
  const passed = !reasons.length
  const items = Array.from({ length: total }, (_, i) => {
    const reason = reasons[i] ?? ''
    const description =
      [
        '空列表向用户说明下一步操作',
        '失败记录提供重试入口',
        '项目切换时清空批次',
        '已删除来源不提供跳转',
        '窄屏操作可见',
      ][i] ?? '检查视口 ' + [390, 768, 1280][i % 3] + ' 下的交互状态 ' + (i + 1)
    return {
      id: 'C' + (i + 1),
      no: i + 1,
      description,
      passed: i >= reasons.length,
      status: i >= reasons.length ? 'pass' : env ? 'error' : 'fail',
      reason,
    }
  })
  return {
    runId,
    state: passed ? 'passed' : 'failed',
    items,
    elapsedSec: 54 + round * 7,
    summary: passed ? '全部检查通过' : env ? '预览环境未就绪' : reasons.length + ' 项未通过',
    ...(passed
      ? { autoMerge: true, targetBranch: 'dev' }
      : env
        ? {}
        : { botId: 'cad-dev', botName: '折纸 Bot', reworkCount: round }),
  }
}

export function generate({ scene, seed, count, channel }: Config, now: number): Data {
  const pick = random(seed),
    messages: Message[] = [],
    tasks = new Map<string, Task>()
  const conversationId = channel + ':cadora'
  const task = (n: number, title: string, state: TaskState = 'developing') => {
    const id = 'T-' + n
    const t: Task & { brief?: string } = {
      id,
      projectId: 'cadora',
      kind: 'dev',
      state,
      title,
      criteria: [],
      deps: [],
      reworkCount: 0,
      flags: [],
      botId: 'cad-dev',
      updatedAt: now,
      targetBranch: 'dev',
    }
    tasks.set(id, t)
    return t
  }
  const add = (m: PartialMessage) => {
    const id = 'lab-' + scene.replace(/live|closed/, 'flow') + '-' + messages.length
    messages.push({ ...m, id, conversationId, at: 0 })
    return id
  }
  const say = (author: Author, text: string, t?: Task, extra: Partial<TextMessage> = {}) =>
    add({ kind: 'text', author, text, taskId: t?.id, ...extra })
  const step = (t: Task, text: string, author: Author = dev, level: 'process' | 'milestone' = 'process') =>
    add({ kind: 'event', author, level, taskId: t.id, text: t.id + ' ' + text, statusSummary: text })
  const dispatch = (t: Task) =>
    add({
      kind: 'dispatch',
      author: 'pm',
      taskId: t.id,
      title: t.title,
      to: t.botId!,
      note: '保留已有操作，复核手机和桌面的表现。',
      criteria: 2,
      estimatedMinutes: 15 + pick(90),
    })
  function check(t: Task, round: number, reasons: string[], total: number, env = false) {
    const result = verification('lab-' + t.id + '-' + messages.length, round, total, reasons, env)
    t.acceptanceResult = result
    t.reworkCount = result.reworkCount ?? t.reworkCount
    t.criteria = result.items!.map((v) => ({
      id: v.id,
      text: v.description,
      status: v.passed ? 'pass' : env ? 'error' : 'fail',
    }))
    t.state = !reasons.length ? 'integrating' : env ? 'paused' : 'developing'
    add({
      kind: 'result',
      author: qa,
      phase: 'result',
      taskId: t.id,
      taskTitle: t.title,
      headline: result.summary!,
      outcome: reasons.length ? 'fail' : 'pass',
      acceptanceResult: result,
      evidence: env ? [{ kind: 'screenshotIssue', label: log }] : undefined,
    })
  }
  function submit(t: Task, n = 4) {
    t.state = 'verifying'
    const files = Array.from({ length: n }, (_, i) => ({
      path: 'web/components/' + ['feedback', 'inbox', 'card', 'states'][i % 4] + '/view-' + i + '.tsx',
      added: pick(180),
      deleted: pick(28),
    }))
    add({
      kind: 'result',
      author: dev,
      phase: 'result',
      taskId: t.id,
      headline: '已提交 ' + n + ' 个文件',
      commit: {
        count: n,
        files,
        verifierId: 'cad-qa',
        verifierLabel: '刻度 Bot',
        branch: 'fix/' + t.id,
        sha: 'abc1234',
      },
    })
  }
  function finish(t: Task) {
    t.state = 'done'
    step(t, t.title + '已合并到 dev。', 'pm', 'milestone')
  }
  function decision(t: Task, resolved = false) {
    add({
      kind: 'decision',
      author: 'pm',
      taskId: t.id,
      decisionId: 'D-lab-' + messages.length,
      question: t.title + '，下一步怎么处理？',
      context: '当前修改和检查记录都已保留。',
      options: [
        { id: 'retry', label: '重新验收', detail: '沿用当前分支', recommended: true },
        { id: 'pause', label: '先暂停', detail: '等排查完成后再继续' },
      ],
      ...(resolved ? { resolved: true, chosen: 'retry', chosenLabel: '重新验收' } : {}),
    })
  }
  function flow(done: boolean) {
    const t = task(810, titles[0]),
      a = task(841, titles[1]),
      b = task(839, titles[3], 'verifying')
    say('user', '问题反馈页的空状态和重试入口一起检查一下。', t)
    dispatch(t)
    step(t, '收到，我先核对列表。')
    step(t, '已准备好工作目录。', 'system')
    check(t, 2, errors.slice(0, 2), 29)
    step(a, '恢复运行了，我接着盯进度。', 'pm')
    step(t, '收到，我来补这两处。')
    step(t, '已提交修改，等复验。')
    step(t, '我再验一遍。', qa)
    t.state = 'verifying'
    step(b, '写完了，@刻度 Bot 帮忙看一眼。', 'bot:cad-ops')
    const quote = say(qa, '我在复查空状态和重试按钮。', t)
    say('user', '手机端也帮我确认一下。', t, { replyToMessageId: quote })
    if (done) {
      check(t, 2, [], 29)
      finish(t)
    }
  }
  if (scene === 'empty') return { messages, tasks: [] }
  if (scene === 'pm-density') {
    task(96101, '导出预览', 'developing')
    const names = task(96102, '补充长文件名检查', 'verifying')
    names.summary = '八次检查被同名用例干扰，正在用独立测试文件复查长文件名。'
    names.brief = denseReplies[0].raw.join('\n')
    names.criteria = [
      { id: 'C1', text: '导出长文件名时保留完整后缀' },
      { id: 'C2', text: '回归用例的文件名和标识保持唯一' },
    ]
    task(96103, '保留导出后缀', 'done').summary = '后缀修复已合并，19 项检查通过。'
    const config = task(96105, '复用预览缓存', 'paused')
    config.brief = denseReplies[1].raw.join('\n')
    config.summary = '预览在 180 秒后超时，4 项检查尚未执行。'
    config.parkedReason = '等待选择验收方式'
    config.criteria = ['复用依赖缓存', '构建仅执行一次', '记录准备耗时', '超时后可重试'].map((text, i) => ({
      id: 'C' + (i + 1),
      text,
      status: 'unverified',
    }))
    const next = task(96106, '确认导出结果', 'ready')
    next.deps = [config.id]
    next.waiting = '等待预览配置验证完成'
    next.summary = '预览服务恢复后，核对导出结果。'
    const sample = task(96104, '核对导出样例', 'verifying')
    sample.summary = '请逐一核对下列文件的名称和扩展名，记录与源文件不一致的部分。'
    sample.criteria = ['月度销售明细（含退款）.xlsx', '区域销售汇总（华东）.csv', '未结算订单明细.pdf'].map(
      (text, i) => ({ id: 'C' + (i + 1), text }),
    )
    say('user', '需要我看一下的导出样例在哪里？')
    say('pm', '请在 T-96104 的任务详情里核对三份样例的文件名和后缀。')
    say('user', '之前说的导出问题，为什么返工了这么多次？')
    say('pm', denseReplies[0].raw.join('\n'))
    say('user', '那这次卡在哪里了？还有什么需要我决定的？')
    say('pm', denseReplies[1].raw.join('\n'))
  } else if (scene === 'pm-reading') {
    // An intentionally noisy direct conversation. These are illustrative records only.
    const old = task(96472, '恢复旧空间上的任务', 'paused')
    task(96485, '修复验收环境', 'parked')
    const root = task(96487, '排查空间自动升级', 'done')
    const patch = task(96488, '升级空间版本号', 'verifying')
    const verify = task(96489, '排查验收准备超时', 'investigating')
    for (const n of [96479, 96480, 96482, 96483, 96486]) task(n, '等待前置任务完成', 'ready')
    const alert = (t: Task, text: string, detail: string) =>
      add({ kind: 'event', author: 'pm', level: 'abnormal', taskId: t.id, text, statusSummary: text, detail })
    const stalled = () =>
      alert(
        patch,
        'T-96488 正在等 T-96485 恢复，建议先处理后者。',
        '两项任务都依赖同一套验收环境。环境恢复后，再重新验证升级流程。',
      )
    say('user', '几个导出任务都卡住了，是因为预览空间没升级吗？帮我查一下上次更新记录，再安排修复。')
    say(
      'pm',
      [
        '查过了，**只有 T-96472 卡在空间版本太旧**。T-96480、T-96483、T-96486 等的是上游依赖，另外几个还在分流。派工本身是健康的。',
        '我已经派了调查任务 T-96487，查最近一次升级的提交号、自动更新的触发位置和两个空间跳过更新的原因。查清后我会安排修复并给出检查办法。',
        '另外，T-96485 在同一个空间反复验收失败。这是另一条线，我也在跟。',
      ].join('\n\n'),
    )
    step(root, '队列已恢复，调查已开始。', 'pm')
    add({
      kind: 'investigation',
      author: dev,
      taskId: root.id,
      title: '调查空间版本太旧、缺少 批量导出 能力的原因',
      report: {
        conclusion: '服务端加了新能力，但空间版本号没有变。旧空间判断自己已是最新版，跳过了自动更新。',
        evidence_level: 'code',
        evidence: [
          { note: '上次升级成功时，两个空间都停在版本 12，此后没有新的版本变更记录。' },
          { note: '最近一次升级是 a37be21。增加 批量导出 能力的提交沿用了相同版本号。' },
        ],
        reproduction:
          '启动仍在版本 12 的空间并连接新版服务端。服务端不会下发升级，带 批量导出 的任务无法执行。',
        need_evidence: ['升级后重新运行一项带 批量导出 的任务。'],
      },
      routed: { tasks: [patch.id], decisions: [], memories: [] },
    })
    add({
      kind: 'decision',
      author: 'pm',
      taskId: root.id,
      decisionId: 'D-reading',
      question: '要不要加一条 CI 检查，防止以后忘记更新空间版本号？',
      options: [
        { id: 'yes', label: '增加检查', detail: '在合并前检查版本变化' },
        { id: 'later', label: '先不做', detail: '本轮先恢复自动升级' },
      ],
      resolved: true,
      chosen: 'later',
      chosenLabel: '先不做',
    })
    say('user', '先处理预览空间的自动升级。我记得有个版本字段，改了它就能触发更新。')
    say(
      'pm',
      [
        '你记得没错。触发升级的是 `PreviewRevision`，空间版本低于服务端时才会自动更新。',
        '上次升级是 上周五的 `a37be21`，版本从 11 升到 12。后来加了 批量导出，版本仍是 12，旧空间就跳过了升级。',
        '**我已经安排 T-96488 把版本号升到 13。** 为防止再次漏改，我会把版本检查写进交付规则。CI 检查按你的决定先不做。',
        '1. 合并后，先看两个空间是否都更新到了 13。\n2. 再重试 T-96472，确认新能力能跑通。\n3. 单独核对 T-96485 的验收问题，避免把两次失败混在一起。',
      ].join('\n\n'),
    )
    alert(
      old,
      'T-96472 所在空间版本太旧，缺少 批量导出 能力。',
      '空间目前运行版本 12。升级完成后，需要重新运行任务。',
    )
    stalled()
    step(verify, '队列已恢复，超时排查已开始。', 'pm')
    say(
      'pm',
      [
        '**自动升级的代码已经改好了，暂时还没合并。** T-96488 已把 `PreviewRevision` 从 12 提到 13。',
        '现在卡在验收准备。每轮都要重新安装 160 个包，构建还没结束就到了 5 分钟上限。T-96485 也遇到了同样的情况。',
        '我让 T-96489 查了两轮日志，先确认到底是代码有误，还是环境准备时间不够。等验收通过，我会再核对两个空间和 T-96472 的状态。',
      ].join('\n\n'),
    )
    add({
      kind: 'investigation',
      author: 'bot:cad-ops',
      taskId: verify.id,
      title: '调查 T-96485 和 T-96488 的验收超时',
      report: {
        conclusion: '两次失败都发生在页面启动前。依赖安装耗尽了准备时间，功能检查还没开始。',
        evidence_level: 'machine',
        evidence: [
          { note: '预览服务等待超时，两次运行都没有生成页面截图。' },
          { note: '版本 13 的修改已经在分支上，仍未合并。' },
        ],
        reproduction: '使用没有依赖缓存的环境运行验收，记录启动和构建耗时。',
        need_evidence: ['复用缓存后对比启动耗时', '重跑完整验收'],
      },
      routed: { tasks: [], decisions: [], memories: [] },
    })
    stalled()
  } else if (scene === 'field') {
    // Synthetic chronology, never a claim about real acceptance results.
    const feedback = task(810, titles[0])
    const sync = task(828, '清理失效的项目索引')
    const mobile = task(829, '修正移动端底栏间距')
    const docs = task(830, '写入项目规范')
    const design = task(832, '决策卡详情 · 设计')
    design.botId = 'cad-design'
    design.kind = 'design'
    const decisionUi = task(833, '决策卡详情显示完整内容')
    decisionUi.deps = [design.id]
    const issue = task(844, 'Issue 自动补标签')
    const waiting = task(846, '父任务状态派生修正', 'ready')
    waiting.deps = [decisionUi.id]
    waiting.queueWait = 'dependency'
    waiting.waiting = '前置任务完成后自动重试。'
    const restore = task(841, '恢复预览索引')
    const archive = task(839, '归档查询分页', 'verifying')
    say('user', '先做问题反馈列表页，手机上也要能从空列表发起反馈。', feedback)
    dispatch(feedback)
    step(feedback, '我先处理列表和失败记录。')
    step(sync, '已移除 2 条旧索引。')
    step(sync, '准备写入仓库。', 'system')
    finish(sync)
    submit(feedback, 125)
    check(feedback, 1, errors.slice(0, 2), 29)
    step(docs, '我在整理新加的规则。', 'pm')
    step(feedback, '收到，先复现失败状态。')
    step(feedback, '已补上空状态提示。')
    finish(mobile)
    step(docs, '新的规范已提交。', 'pm')
    finish(docs)
    submit(feedback, 69)
    check(feedback, 2, [log, log], 29, true)
    const origin = say('pm', '预览没有按时就绪。这一轮还不能判断页面是否修好，要重试吗？', feedback)
    say('user', '重试。', feedback, { replyToMessageId: origin })
    step(feedback, '重新准备预览环境。', 'system')
    add({
      kind: 'dispatch_batch',
      author: 'pm',
      items: [design, decisionUi].map((t) => ({
        title: t.title,
        taskId: t.id,
        to: t.botId!,
        note: '按依赖执行',
        criteria: 3,
      })),
    })
    step(decisionUi, '正在等待设计稿。', 'pm')
    for (const version of [2, 7])
      add({
        kind: 'prototype',
        taskId: design.id,
        version,
        state: version === 2 ? 'rejected' : 'approved',
        author: 'bot:cad-design',
        prototypeId: 'lab-P-' + version,
        note: version === 2 ? '旧版曾截断长标题。' : '已调整长标题和折行。',
      })
    design.state = 'done'
    step(decisionUi, '开始接入详情页。')
    step(feedback, '环境恢复，继续复验。', qa)
    check(feedback, 2, [], 29)
    finish(feedback)
    dispatch(issue)
    step(issue, '开始检查标题中有特殊字符的场景。')
    submit(issue, 3)
    check(issue, 1, ['带引号的标题没有匹配到标签'], 7)
    step(issue, '我来调整匹配规则。')
    step(archive, '写完了，@刻度 Bot 帮忙看一眼。')
    step(restore, '恢复运行了，我接着盯进度。', 'pm')
    dispatch(waiting)
    step(waiting, '在等 T-833 做完再开始。', 'pm')
    submit(issue, 2)
    check(issue, 2, ['git rev-parse: context deadline exceeded'], 7, true)
    decision(issue)
  } else if (scene === 'waiting') {
    for (const [j, state] of (['developing', 'paused', 'canceled'] as const).entries()) {
      const dep = task(832 + j * 2, ['设计入口布局', '准备演示环境', '迁移历史数据'][j], state)
      const child = task(833 + j * 2, ['实现入口布局', '生成预览', '刷新搜索索引'][j], 'ready')
      child.deps = [dep.id]
      child.queueWait = j ? 'dependency_error' : 'dependency'
      child.waiting = j ? '前置任务已' + (j === 1 ? '暂停' : '取消') + '，请核对后再继续。' : '之后会自动重试。'
      dispatch(child)
    }
  } else if (scene === 'limits') {
    for (let j = 0; j < 7; j++) {
      const t = task(810 + j, titles[j])
      const reasons = [
        [],
        [errors[0]],
        Array.from({ length: 50 }, (_, k) => errors[k % 5]),
        [],
        [''],
        ['未提供证据'],
        ['检查未通过'],
      ][j]
      check(t, 1, reasons, j < 2 ? 1 : 50)
      const r = t.acceptanceResult!
      if (j === 3) {
        r.unverified = 2
        r.items!.slice(0, 2).forEach((i) => {
          i.passed = false
          i.status = 'unverified'
        })
        r.autoMerge = false
        r.summary = '2 项未验证'
        t.state = 'awaiting_merge'
      }
      if (j === 4) {
        r.items![0].status = 'baseline_fail'
        r.summary = '有 1 项基线失败'
      }
      if (j === 5) {
        r.escalated = true
        t.state = 'paused'
      }
      if (j === 6) {
        delete r.items
        delete r.botId
        delete r.botName
        r.summary = '旧报告缺少逐项记录'
      }
    }
  } else if (scene === 'live' || scene === 'closed') flow(scene === 'closed')
  else if (scene === 'talk') {
    const t = task(810, titles[0])
    const pairs = [
      ['入口放在每条消息下面？', '我建议放到消息菜单，长按也能打开。'],
      ['原消息删除后怎么办？', '保留摘录内容，标记来源已删除。'],
      ['手机可以直接返回原文吗？', '可以，返回后会停在刚才读到的位置。'],
      ['默认按什么排序？', '按最近摘录时间，每页 50 条。'],
    ]
    while (messages.length < count) {
      const [q, a] = pairs[pick(pairs.length)]
      const id = say('user', q, t)
      if (messages.length < count) say('pm', a, t, { replyToMessageId: id })
    }
  } else if (scene === 'questions') {
    while (messages.length < count) {
      const n = messages.length,
        t = task(810 + n, titles[pick(titles.length)], 'paused')
      const answered = n + 2 < count
      decision(t, answered)
      if (answered) {
        say('user', '重新验收', t)
        t.state = 'verifying'
        step(t, '已重新安排验收。', 'pm')
      } else if (messages.length < count) say('pm', '确认后我会继续安排。', t)
    }
  } else if (scene === 'family') {
    for (let n = 0; messages.length < count; n++) {
      const root = task(810 + n * 10, titles[n % titles.length])
      root.kind = 'parent'
      delete root.botId
      const parts = ['设计交互', '实现改动', '复核验收'].map((name, i) => {
        const t = task(811 + n * 10 + i, root.title + ' · ' + name, 'ready')
        t.parentId = root.id
        t.botId = ['cad-design', 'cad-dev', 'cad-qa'][i]
        if (i) t.deps = ['T-' + (810 + n * 10 + i)]
        return t
      })
      add({
        kind: 'dispatch_batch',
        author: 'pm',
        items: parts.map((t) => ({
          title: t.title,
          taskId: t.id,
          to: t.botId!,
          note: '按依赖顺序执行',
          criteria: 2,
        })),
      })
      for (const t of parts) {
        if (messages.length === count) break
        t.state = 'developing'
        step(t, '开始处理。', ('bot:' + t.botId) as Author)
        if (messages.length === count) break
        t.state = 'done'
        step(t, t.title + '已交付。', ('bot:' + t.botId) as Author, 'milestone')
      }
      if (messages.length < count) {
        root.state = 'done'
        step(root, root.title + '的 3 个子任务全部完成。', 'pm', 'milestone')
      }
    }
  } else if (scene === 'retry' || scene === 'logs' || scene === 'noise') {
    const t = task(810, titles[0])
    for (let j = 0; messages.length < count; j++) {
      if (scene === 'noise') {
        step(
          t,
          ['准备工作目录。', '开始检查。', '等待可用执行空间。', '恢复运行了。', '正在核对改动。'][pick(5)],
          (['system', 'pm', dev, qa] as const)[pick(4)],
          j % 24 === 23 ? 'milestone' : 'process',
        )
      } else if (messages.length === count - 1) {
        t.state = 'paused'
        decision(t)
      } else if (j % 2 === 0) step(t, '第 ' + (j / 2 + 1) + ' 轮检查已开始。', qa)
      else if (scene === 'logs')
        check(
          t,
          Math.ceil(j / 2),
          [
            [log, log],
            ['git rev-parse: context deadline exceeded'],
            [''],
            ['locator.waitFor: Timeout 10000ms exceeded.'],
          ][Math.floor(j / 2) % 4],
          7,
          true,
        )
      else check(t, Math.ceil(j / 2), errors.slice(0, 1 + pick(5)), [7, 29, 50][pick(3)])
    }
  } else {
    // Interleave independent lifecycles without changing order inside a task.
    let serial = 0
    const pool: { task: Task; phase: number }[] = []
    const target = count - 1
    while (messages.length < target) {
      if (pool.length === 0 || (pool.length < 5 && pick(4) === 0)) {
        const t = task(810 + serial, titles[serial % titles.length])
        serial++
        pool.push({ task: t, phase: 0 })
        dispatch(t)
        continue
      }
      const k = pick(pool.length),
        job = pool[k],
        t = job.task
      switch (job.phase++) {
        case 0:
          step(t, '我开始处理了。')
          break
        case 1:
          step(t, '已准备好工作目录。', 'system')
          break
        case 2:
          submit(t, pick(8) === 0 ? 125 : 4)
          break
        case 3:
          check(t, 1, errors.slice(0, 1 + pick(3)), 29)
          break
        case 4:
          step(t, '收到，正在修复。')
          break
        case 5:
          step(t, '修改已提交。')
          t.state = 'verifying'
          break
        case 6:
          step(t, '我再验一次。', qa)
          break
        case 7:
          check(t, 1, [], 29)
          break
        default:
          finish(t)
          pool.splice(k, 1)
      }
    }
    decision(task(89000, '发布前的最后一次复核', 'paused'))
  }
  const stepMs = scene === 'history' ? 1_200_000 : scene === 'stress' ? 75_000 : 55_000
  messages.forEach((m, i) => {
    m.at = now - ((scene === 'live' ? 14 : messages.length) - i) * stepMs
    if (m.kind === 'dispatch_batch')
      m.items.forEach((a) => {
        tasks.get(a.taskId)!.updatedAt = m.at
      })
    if ('taskId' in m && m.taskId) tasks.get(m.taskId)!.updatedAt = m.at
  })
  return { tasks: [...tasks.values()], messages }
}

const samples: Record<string, string[]> = {
  dispatch: ['cad-batch', 'cad-dispatch', 'cad-assign', 'cad-queue'],
  verify: [
    'cad-acc-fail',
    'cad-fix',
    'cad-acc-pass',
    'cad-check',
    'cad-merge-confirmation',
    'cad-guide-acceptance',
  ],
  dev: ['cad-running', 'cad-stopped', 'cad-submitted', 'group:cadora-commit', 'cad-handoff'],
  plans: [
    'cad-pm-plan-old',
    'cad-pm-plan-current',
    'cad-plan-archive',
    'cad-plan-note',
    'cad-plan-ready',
    'cad-p-card',
    'cad-built',
    'cad-limit',
    'cad-draft',
  ],
  media: ['cad-design-approved', 'group:cadora-design', 'cad-filter-investigation', 'pm:cadora-report'],
  status: [
    'cad-quota-released',
    'cad-update-anomaly',
    'cad-update-merged',
    'cad-update-retry',
    'cad-update-cleanup',
    'cad-update-legacy',
    'cad-update-knowledge',
  ],
  cards: [
    'cad-built',
    'cad-p-card',
    'cad-quote-pm',
    'cad-pm-plan-old',
    'cad-pm-plan-current',
    'cad-group-decision',
    'cad-draft',
  ],
  edge: [
    'cad-mention-sample',
    'cad-mention-ack',
    'cad-g-long',
    'cad-quote-group-long',
    'cad-quote-group-unavailable',
    'cad-progress-done',
    'cad-g-progress',
  ],
}
export function materialize(db: Data, options: Config, now: number): Data {
  const { scene, channel } = options,
    conversationId = channel + ':cadora'
  if (scene === 'pm-turns') {
    const sample = generate({ ...options, scene: 'pm-density' }, now)
    return { ...sample, messages: readingDrafts(sample.messages) }
  }
  if (scene === 'all')
    return {
      messages: db.messages.filter((m) => m.conversationId === conversationId).sort((a, b) => a.at - b.at),
      tasks: db.tasks,
    }
  if (scene === 'review') {
    const flow = generate({ ...options, scene: 'mixed', count: 76 }, now)
    // Keep the original action IDs so the mock can respond to clicks.
    const list = flow.messages.slice(0, -1)
    const cards = ['cad-group-decision', 'cad-plan-ready', 'group:cadora-design', 'cad-merge-confirmation']
    cards.forEach((id, i) => {
      const m = db.messages.find((m) => m.id === id)
      if (!m) throw Error('缺少待处理样本 ' + id)
      list.splice(7 + i * 19, 0, structuredClone(m))
    })
    for (const [pos, id] of [
      [16, 'cad-p-card'],
      [54, 'cad-design-approved'],
    ] as const) {
      const past = db.messages.find((m) => m.id === id)
      if (past) list.splice(pos, 0, structuredClone(past))
    }
    const messages = list.map((m, i) => ({ ...m, conversationId, at: now - (list.length - i) * 60000 }))
    return { messages, tasks: [...flow.tasks, ...db.tasks.filter((t) => t.projectId === 'cadora')] }
  }
  if (!Object.hasOwn(samples, scene)) return generate(options, now)
  const copy = structuredClone(db.messages)
  const messages = samples[scene].map((id) => {
    const m = copy.find((item) => item.id === id)
    if (!m) throw Error('未找到原始样本 ' + id)
    return m
  })
  function extra(fn: (list: Message[], time: number) => void, id: string) {
    const list = structuredClone(db.messages)
    fn(list, now)
    const m = list.find((v) => v.id === id)
    if (!m) throw Error('缺少边界样本 ' + id)
    messages.push({ ...m, id: 'lab-edge-' + messages.length })
  }
  if (scene === 'dispatch') {
    extra(variants.dispatchCardNumericLimits, 't769-dispatch-migration')
    extra(variants.dispatchBatchLongText, 'cad-batch')
    extra(variants.dispatchBatchNumericLimits, 't769-dispatch-batch-migration')
    extra(variants.dispatchBatchEmpty, 'cad-batch')
  }
  if (scene === 'verify') {
    extra(variants.acceptanceProgressLongText, 'cad-check')
    extra(variants.acceptanceProgressNumericLimits, 't769-acceptance-progress-archive')
    extra(variants.acceptanceReportNumericLimits, 'cad-acc-pass')
    extra(variants.mergeConfirmationNumericLimits, 't769-merge-confirmation-archive')
    extra(variants.acceptanceDecisionEmpty, 'cad-guide-acceptance')
    extra(variants.mergeConfirmationUnknown, 'cad-merge-confirmation')
  }
  if (scene === 'plans') {
    extra(variants.groupPlanUnknown, 'cad-plan-ready')
    extra(variants.pmPlanUnknown, 'cad-pm-plan-current')
  }
  if (scene === 'dev') {
    extra(variants.developmentCommitEmpty, 'cad-submitted')
    extra(variants.developmentCommitUnknown, 'cad-submitted')
    extra(variants.developmentRunNumericLimits, 't769-development-run-archive')
    const big = structuredClone(messages[2])
    if (big.kind === 'result') {
      big.id = 'lab-commit-big'
      big.commit = {
        count: 125,
        files: Array.from({ length: 125 }, (_, i) => ({
          path: 'src/试验目录/' + i + '-long-component-name.tsx',
          added: i * 2,
          deleted: i,
        })),
      }
      big.headline = '已提交 125 个文件'
      messages.push(big)
    }
  }
  if (scene === 'media') {
    const prev = structuredClone(messages[1])
    if (prev.kind === 'prototype') {
      prev.id = 'lab-old'
      prev.version = 1
      prev.note = '早期记录，仅供回看'
      prev.state = 'rejected'
      messages.unshift(prev)
    }
    const partial = structuredClone(messages.at(-1)!)
    if (partial.kind === 'investigation') {
      partial.id = 'lab-partial'
      delete partial.report.reproduction
      delete partial.report.evidence
      messages.push(partial)
    }
  }
  if (scene === 'status') {
    const limit = structuredClone(messages[0])
    if (limit.kind === 'text' && limit.quota) {
      limit.id = 'lab-quota'
      delete limit.quota.released
      limit.text = '当前额度不足，等待恢复。'
      messages.unshift(limit)
    }
  }
  if (scene === 'cards') {
    messages.push({
      id: 'lab-simple',
      decisionId: 'D-lab-simple',
      conversationId,
      at: now,
      kind: 'decision',
      author: 'pm',
      question: '手机端也一起检查吗？',
      options: [
        { id: 'both', label: '一起检查', detail: '', recommended: true },
        { id: 'desktop', label: '只看桌面', detail: '' },
      ],
    })
    const m = messages.find((v) => v.id === 'cad-group-decision')
    if (m?.kind === 'decision') {
      m.question = '交付前还要确认哪些范围？'
      m.options.push({
        id: 'extra',
        label: '同时复核手机端、桌面端、长任务名称、跨页引用和窄屏切换',
        detail: '保留原任务的排队顺序。'.repeat(8),
      })
    }
  }
  if (scene === 'edge') {
    extra(variants.chatMessageError, 't769-chat-send-failed')
    extra(variants.pmTimelineLongText, 't769-pm-timeline-note')
    messages.push({
      kind: 'text',
      id: 'lab-markdown',
      conversationId,
      author: 'pm',
      at: now,
      text:
        '## 排查记录\n\n' +
        ('表格、中文 English 与超长链接。\n\n' + 'mock-path/'.repeat(26) + '\n\n').repeat(7) +
        '\n```text\n' +
        log +
        '\n```',
    })
    messages.push({
      kind: 'text',
      id: 'lab-interrupted',
      conversationId,
      author: 'pm',
      at: now,
      text: '正在整理检查结果…',
      replyStatus: 'interrupted',
      replyNotice: '回复中断',
    })
    messages.push({
      kind: 'progress',
      id: 'lab-think',
      conversationId,
      author: 'pm',
      at: now,
      steps: [{ label: '整理结果', state: 'active' }],
      done: false,
    })
  }
  return {
    tasks: db.tasks,
    messages: messages.map((m, i) => ({ ...m, conversationId, at: now - (messages.length - i) * 60000 })),
  }
}
