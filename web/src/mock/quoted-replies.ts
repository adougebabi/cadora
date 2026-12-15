import type { Message, TextMessage } from '@/lib/types'

export function addQuotedReplies(messages: Message[]): Message[] {
  function reply(id: string, conversationId: string, text: string, replyToMessageId: string, offset: number) {
    const at = Math.max(...messages.filter((message) => message.conversationId === conversationId).map((message) => message.at))
    const message: TextMessage = {
      id, conversationId, author: 'user', kind: 'text', at: at + offset, text, replyToMessageId,
    }
    return message
  }

  // A long bot message: the quote keeps the speaker, time and only the first core sentence in two lines at most.
  function longBotMessage(offset: number): TextMessage {
    const at = Math.max(...messages.filter((message) => message.conversationId === 'group:cadora').map((message) => message.at))
    return {
      id: 'cad-g-long', conversationId: 'group:cadora', author: 'bot:cad-dev', kind: 'text', at: at + offset,
      text: '我排查了预览网格在切换项目后尺寸漂移的原因，问题出在批次过滤清空后网格容器没有重新测量宽度，导致缩略图沿用上一个项目的列数和间距继续渲染。\n\n修复方案是在项目切换时重置测量缓存，并在首帧渲染后重新计算列数；同时补一条 390px 下切换三次项目的回归检查，确认不会再出现横向溢出。',
    }
  }

  return [
    ...messages,
    reply('cad-quote-group-card', 'group:cadora', '我先看批次筛选的提交内容，再安排复核。', 'cad-submitted', 1),
    reply('cad-quote-group', 'group:cadora', '我先确认批次切换，网格等排查结束再验。', 'cad-g-reply', 2),
    reply('cad-quote-group-self', 'group:cadora', '我再补一条：也在 390px 手机上切一次项目，确认旧筛选会清空。', 'cad-quote-group', 3),
    reply('cad-quote-group-unavailable', 'group:cadora', '我会在新记录下继续跟踪预览问题。', 'cad-archived-group', 4),
    longBotMessage(5),
    reply('cad-quote-group-long', 'group:cadora', '先按这个顺序排查，网格尺寸的结论出来后再合并。', 'cad-g-long', 6),
    reply('cad-quote-pm', 'pm:cadora', '先验收批次索引，直接送审晚一点复核。', 'cad-p5', 1),
    reply('cad-quote-pm-unavailable', 'pm:cadora', '预览索引的保留期限按 KP-12 讨论。', 'cad-archived-pm', 2),
  ]
}
