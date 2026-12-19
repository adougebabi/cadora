import type { InboxItem } from '@/lib/types'
import { isEmptyInboxDemo } from './config.ts'
import { inbox } from './data.ts'

export function makeInboxDemo(empty = isEmptyInboxDemo()): InboxItem[] {
  if (empty) return []
  return inbox.map(item => {
    if (item.id === 'prototype:T-91022') {
      return {
        ...item,
        title: 'T-91022 标本摘录原型（第 2 版）：确认展签长文在窄屏上的单行省略、键盘焦点回到触发位置、跨展区切换后草稿恢复，以及离线重连时同步冲突的处理顺序',
      }
    }
    if (item.id === 'merge:T-91021' || item.id === 'debt:mist-tide') return { ...item, read: true }
    return item
  })
}
