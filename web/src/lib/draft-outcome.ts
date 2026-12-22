import type { Message } from './types'

// Before T-709, confirming a draft whose items all matched open tasks posted a fixed line with the raw
// create_tasks result as its detail (I-235). Messages stored that way are read back as the same plain
// summary the server now writes; every other message keeps its detail untouched.
const LEGACY_TEXT = '我这次没有新建任务。'
const RESULT_KEYS = ['created', 'notCreated', 'notCreatedWhy', 'error']

interface ToolResult {
  created?: { ID?: string }[] | null
  notCreated?: { ID?: string }[] | null
  error?: string
}

function parseToolResult(detail: string): ToolResult | undefined {
  const raw = detail.trim()
  if (!raw.startsWith('{')) return undefined
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const keys = Object.keys(value)
    if (!keys.length || !keys.every(key => RESULT_KEYS.includes(key))) return undefined
    return value as ToolResult
  } catch {
    return undefined
  }
}

const ids = (items?: { ID?: string }[] | null) => (Array.isArray(items) ? items : []).map(item => item?.ID).filter((id): id is string => !!id)

/** Same copy as draftOutcome in internal/pm/drafts.go. */
export function draftOutcomeText(result: ToolResult): { text: string; detail?: string } {
  const created = ids(result.created)
  const existing = ids(result.notCreated)
  const parts: string[] = []
  if (created.length && existing.length) {
    parts.push(`我新建了 ${created.join('、')} 并派工；另外 ${existing.length} 项已经建过，这次没有重复建：${existing.join('、')}`)
  } else if (created.length) {
    parts.push(`我建了 ${created.join('、')} 并派工`)
  } else if (existing.length) {
    parts.push(`这 ${existing.length} 项已经建过，这次没有重复建：${existing.join('、')}`)
  }
  const error = typeof result.error === 'string' && result.error.trim() ? result.error.trim() : undefined
  if (error) parts.push(parts.length ? '还有部分没建成，原因见下方' : '我这次没能建任务，原因见下方')
  if (!parts.length) parts.push('我这次没有新建任务')
  return { text: parts.join('；') + '。', detail: error }
}

export function readableDraftOutcome<T extends Message>(m: T): T {
  if (m.kind !== 'text' || m.author !== 'pm' || m.text.trim() !== LEGACY_TEXT || !m.detail) return m
  const result = parseToolResult(m.detail)
  if (!result) return m
  const { text, detail } = draftOutcomeText(result)
  return { ...m, text, detail }
}
