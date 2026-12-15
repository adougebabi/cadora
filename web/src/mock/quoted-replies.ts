import type { Message, TextMessage } from '@/lib/types'

export function addQuotedReplies(messages: Message[]): Message[] {
  function reply(id: string, conversationId: string, text: string, replyToMessageId: string, offset: number) {
    const at = Math.max(...messages.filter((message) => message.conversationId === conversationId).map((message) => message.at))
    const message: TextMessage & { replyToMessageId: string } = {
      id, conversationId, author: 'user', kind: 'text', at: at + offset, text, replyToMessageId,
    }
    return message
  }

  return [
    ...messages,
    reply('cad-quote-group', 'group:cadora', '筛选清理已核对，头像动画等排查结果再安排验收。', 'cad-g-reply', 1),
    reply('cad-quote-group-unavailable', 'group:cadora', '这条旧记录已归档，后续进展在群里同步。', 'cad-archived-group', 2),
    reply('cad-quote-pm', 'pm:cadora', '按草案里的分工推进，两个任务验收后再一起回看。', 'cad-p5', 1),
    reply('cad-quote-pm-unavailable', 'pm:cadora', '旧记录已归档，清理规则以 KP-12 为准。', 'cad-archived-pm', 2),
  ]
}
