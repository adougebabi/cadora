export function anomalyCardText(text: string) {
  return text.replace(/^异常[：:]\s*/, '')
    .replace(/(^|[\s，。；：！？、])我把\s*/g, '$1已将 ')
    .replace(/(^|[\s，。；：！？、])我让\s*/g, '$1已安排 ')
    .replace(/(^|[\s，。；：！？、])我(?:发现\s*|确认\s*|查到\s*)?/g, '$1')
    .replace(/我(?=没|已经|已将|还没|再试|会先|正在)/g, '').trim()
}

export function anomalyConflictCount(detail: string) {
  const value = detail.match(/(?:^|[，。\n])\s*冲突文件[：:]\s*([^。\r\n]+)/)?.[1]?.trim()
  if (!value || value === '未知' || value === '无') return undefined
  if (/^\d+$/.test(value)) return Number(value) || undefined
  return value.split('、').filter(Boolean).length
}
