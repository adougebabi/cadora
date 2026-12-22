import type { Message, TextMessage } from '@/lib/types'

export function addQuotedReplies(messages: Message[]): Message[] {
  const latestTime = (conversationId: string) => Math.max(...messages.filter(message => message.conversationId === conversationId).map(message => message.at))
  const groupTime = messages.find(message => message.id === 'cad-g-progress')?.at ?? latestTime('group:cadora')

  function reply(id: string, conversationId: string, text: string, replyToMessageId: string, offset: number) {
    const at = conversationId === 'group:cadora' ? groupTime : latestTime(conversationId)
    const message: TextMessage = {
      id, conversationId, author: 'user', kind: 'text', at: at + offset, text, replyToMessageId,
    }
    return message
  }

  // A long bot message: the quote keeps the speaker, time and only the first core sentence in two lines at most.
  function longBotMessage(offset: number): TextMessage {
    return {
      id: 'cad-g-long', conversationId: 'group:cadora', author: 'bot:cad-dev', kind: 'text', taskId: 'T-91247', at: groupTime + offset,
      text: '我排查了预览网格在切换项目后尺寸漂移的原因，问题出在批次过滤清空后网格容器没有重新测量宽度，导致缩略图沿用上一个项目的列数和间距继续渲染。\n\n修复方案是在项目切换时重置测量缓存，并在首帧渲染后重新计算列数；同时补一条 390px 下切换三次项目的回归检查，确认不会再出现横向溢出。',
    }
  }

  return [
    ...messages,
    reply('cad-quote-group-unavailable', 'group:cadora', '我会在新记录下继续跟踪预览问题。', 'cad-archived-group', 1),
    longBotMessage(2),
    reply('cad-quote-group-card', 'group:cadora', '我同意先复核批次筛选，再安排合并。', 'cad-submitted', 3),
    reply('cad-quote-group-long', 'group:cadora', '我想先确认切换项目时，筛选条件和网格列数都会重置。', 'cad-g-long', 4),
    reply('cad-quote-group-self', 'group:cadora', '我再补一条：也在 390px 手机上切三次项目，确认旧筛选会清空。', 'cad-quote-group-long', 5),
    reply('cad-quote-pm', 'pm:cadora', '先验收批次索引，直接送审晚一点复核。', 'cad-p5', 1),
    reply('cad-quote-pm-unavailable', 'pm:cadora', '预览索引的保留期限按 KP-12 讨论。', 'cad-archived-pm', 2),
  ]
}
