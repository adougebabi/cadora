// Match the task API's case-insensitive labels and its limits on Unicode code points.
export const MAX_TASK_LABELS = 10
export const MAX_LABEL_LENGTH = 20

export function cleanLabel(label: string) {
  return label.trim().replace(/\s+/g, ' ')
}

export function labelKey(label: string) {
  return label.toLowerCase()
}

export function distinctLabels(labels: Iterable<string>): string[] {
  const byKey = new Map<string, string>()
  for (const label of labels) {
    const key = labelKey(label)
    if (!byKey.has(key)) byKey.set(key, label)
  }
  return [...byKey.values()]
}
