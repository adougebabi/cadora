import type { Message } from '../src/lib/types'

// Authored alternatives for a design comparison, never a runtime summary of someone's chat.
export const denseReplies = [
  {
    raw: [
      'T-96101 的修复我查过了，T-96102 和 T-96103 也用到了同一个测试文件，T-96103 先合并了，T-96102 之后每次同步都在同一个位置冲突。',
      '前面几轮的检查也受了影响，验收在目标分支找到了 T-96103 的同名测试，就以为 T-96102 没有新增用例。所以九轮返工里，有八轮卡在重复用例，剩下一轮才是真正的缺口。',
      '这次我换了做法：',
      '1. T-96103 已经修好的部分不再重复做，只补一条长文件名的边界检查。',
      '2. T-96102 的用例改用独立文件，避免下次再冲突。',
      '3. 重新跑一轮导出预览，确认长文件名也能完整展示。',
      'T-96102 最近一轮 R-6217，校验结果 `regress-C1` 和 `regress-C2` 都命中了同名用例，`export_name_test.go` 里的第 104 到 142 行还缺少截断后缀的覆盖。',
      'T-96103 已合并，相关的 19 项检查通过。等 T-96102 验收结束，我会把最后的结果发给你。',
    ],
    summary:
      '**九次返工里，有八次是同名测试导致的误判。** 另一处问题是长文件名被截断。\n\n我会把 T-96102 的测试移到独立文件，再跑一次预览。T-96103 已合并，不用重做。',
  },
  {
    raw: [
      '这一批只有 T-96105 卡在验收准备，T-96106 还在等待 T-96105，其他任务不受影响。预览服务 3 分钟内没启动，这一轮还不能判断导出功能有没有问题。',
      'T-96105 已经把依赖缓存和准备超时改好了，但合并前的验收用的是目标分支上的旧配置，`timeout: 180`，新配置还在 T-96105 自己的分支里。每次验收都走不到新配置，所以才一直卡在这里。',
      '我的建议是把验收配置单独拆出来先合并，再重跑 T-96105，T-96106 继续等它。也可以用原配置再重试一次，或者把这批先放下。你希望我拆出配置、直接重试，还是先暂停？',
      'T-96105 的 C1 依赖缓存未验证，C2 构建次数未验证，C3 准备耗时未验证，C4 重试逻辑未验证。',
      '失败项是 `service-preview`，日志停在 `rendering chunks…`，180 秒后超时。T-96106 的状态还是 ready，等待上游完成后自动重试。',
    ],
    summary: '**预览超时，导出还没测到。** T-96105 的新配置尚未生效。只有 T-96106 在等它。',
  },
]

// The option labels and their effects are explicitly supplied by this mock.
// No client-side guessing of options, next steps or permissions.
export function readingDrafts(messages: Message[]): Message[] {
  return messages.flatMap<Message>((m) => {
    if (m.kind !== 'text' || m.author !== 'pm') return [m]
    const draft = denseReplies.find((d) => d.raw.join('\n') === m.text)
    if (!draft) return [m]
    const reply = { ...m, text: draft.summary }
    if (draft !== denseReplies[1]) return [reply]
    return [
      { ...reply, taskId: 'T-96105' },
      {
        id: 'lab-export-choice',
        decisionId: 'D-lab-export-choice',
        taskId: 'T-96105',
        conversationId: m.conversationId,
        author: 'pm',
        kind: 'decision',
        at: m.at + 1,
        question: '这次验收怎么继续？',
        options: [
          { id: 'split', label: '先合并配置', detail: '用新配置重跑验收。', recommended: true },
          { id: 'retry', label: '直接重试', detail: '旧配置可能再次超时。' },
          { id: 'pause', label: '暂停这批任务', detail: '保留进度，稍后继续。' },
        ],
      },
    ]
  })
}
