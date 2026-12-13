import i18n from '@/i18n'

// 任务类型标签：有中文文案就用文案，缺文案、空值或异常值一律回退到「任务」，
// 不把 taskKind.xxx 这类内部键名显示给用户。
export function taskKindLabel(kind: string | null | undefined): string {
  const fallback = i18n.t('taskKind.unknown')
  if (!kind || !/^[a-z][a-z0-9_]*$/i.test(kind)) return fallback
  const key = `taskKind.${kind}`
  if (!i18n.exists(key)) return fallback
  const label = i18n.t(key)
  return typeof label === 'string' && label && label !== key ? label : fallback
}
