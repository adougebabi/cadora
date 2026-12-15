import type { Message, TextMessage } from '@/lib/types'

export function addQuotedReplies(messages: Message[]): Message[] {
  function reply(id: string, conversationId: string, text: string, replyToMessageId: string, offset: number) {
    const at = Math.max(...messages.filter((message) => message.conversationId === conversationId).map((message) => message.at))
    const message: TextMessage = {
      id, conversationId, author: 'user', kind: 'text', at: at + offset, text, replyToMessageId,
    }
    return message
  }

  return [
    ...messages,
    reply('cad-quote-group-card', 'group:cadora', '我先看批次筛选的提交内容，再安排复核。', 'cad-submitted', 1),
    reply('cad-quote-group', 'group:cadora', '我先确认批次切换，网格等排查结束再验。', 'cad-g-reply', 2),
    reply('cad-quote-group-self', 'group:cadora', '我再补一条：也在 390px 手机上切一次项目，确认旧筛选会清空。', 'cad-quote-group', 3),
    reply('cad-quote-group-unavailable', 'group:cadora', '我会在新记录下继续跟踪预览问题。', 'cad-archived-group', 4),
    reply('cad-quote-pm', 'pm:cadora', '先验收批次索引，直接送审晚一点复核。', 'cad-p5', 1),
    reply('cad-quote-pm-unavailable', 'pm:cadora', '预览索引的保留期限按 KP-12 讨论。', 'cad-archived-pm', 2),
  ]
}
