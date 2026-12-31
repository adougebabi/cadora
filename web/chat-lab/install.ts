import { prototypeFor, type PreviewData } from './prototypes'
import { readingDrafts } from './pm-density'
import { opts } from './options'
import { settings } from './catalog'
import { materialize } from './fixtures'

export function install(db: PreviewData, now: number) {
  const prototype = prototypeFor(opts.get('page'))
  if (prototype) {
    prototype.prepare?.(db)
    return
  }
  const config = settings(opts)
  const sample = materialize(db, config, now)
  const id = config.channel + ':cadora'
  if (sample.tasks !== db.tasks) {
    const generatedIds = new Set(sample.tasks.map((t) => t.id))
    // Leave other conversations and task-detail lookups functional.
    db.tasks = [...sample.tasks, ...db.tasks.filter((t) => t.projectId !== 'cadora' && !generatedIds.has(t.id))]
  }
  const rendered =
    config.scene === 'pm-density' && opts.get('mode') === 'rules'
      ? readingDrafts(sample.messages)
      : sample.messages
  db.messages = [...db.messages.filter((m) => m.conversationId !== id), ...rendered]
  const snapshot = structuredClone(sample)
  window.parent.postMessage({ kind: 'lab-data', snapshot }, location.origin)
}
